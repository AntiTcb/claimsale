import { createDb, type Db } from "@claimsale/db";
import { entries, invoices, items, rescinds, sales, takebackRequests } from "@claimsale/db/schema";
import { beforeEach, describe, expect, it } from "vitest";
import { testD1 } from "../../../test/d1.ts";
import { addUser } from "../../../test/fixtures.ts";
import { BLOCK_NOTE_MAX, blockByHandle, blockedAmong, blockUser, listBlocks, unblockUser } from "./blocks.ts";
import { sellerBuyerHistory } from "./buyer-history.ts";
import { blockBuyer, isBlocked, loadConversation, openConversation } from "./messaging.ts";

const T = 1_800_000_000_000;
let db: Db;

beforeEach(async () => {
	db = createDb(testD1());
	for (const id of ["seller", "rival", "ash", "misty"]) await addUser(db, id);
});

/** One sale with one item per seller; returns a maker of Ash's entries on it. */
async function saleOf(sellerId: string) {
	const id = `s-${sellerId}`;
	await db
		.insert(sales)
		.values({ id, sellerId, slug: id, title: `Sale of ${sellerId}`, createdAt: T, updatedAt: T });
	await db.insert(items).values({
		id: `i-${sellerId}`,
		saleId: id,
		sortOrder: 0,
		gameId: "pokemon",
		title: "Charizard",
		priceCents: 100,
		quantity: 9,
		createdAt: T,
		updatedAt: T,
	});
	const entry = async (entryId: string, over: Partial<typeof entries.$inferInsert> = {}) => {
		await db.insert(entries).values({
			id: entryId,
			itemId: `i-${sellerId}`,
			userId: "ash",
			kind: "claim",
			amountCents: 100,
			status: "rescinded",
			createdAt: T,
			...over,
		});
		return entryId;
	};
	return { id, entry };
}
const rescind = (entryId: string, sellerId: string, over: Partial<typeof rescinds.$inferInsert> = {}) =>
	db.insert(rescinds).values({
		id: `r-${entryId}`,
		entryId,
		sellerId,
		buyerId: "ash",
		reasonCode: "buyer_nonpayment",
		explanation: "Did not pay in time at all",
		fault: "buyer",
		phase: "final",
		createdAt: T,
		...over,
	});

describe("the block list", () => {
	it("[BLOCK-seller-list] blocks by handle with a private note, newest first, and unblocks", async () => {
		expect(await blockByHandle(db, "seller", " @Ash ", " Never paid ", T)).toEqual({
			ok: true,
			value: { userId: "ash" },
		});
		await blockByHandle(db, "seller", "misty", "", T + 1);
		expect(await listBlocks(db, "seller")).toMatchObject([
			{ userId: "misty", note: null, fromMessages: false },
			{ userId: "ash", handle: "ash", note: "Never paid", blockedAt: T, history: null },
		]);
		// The same row messages and the engine read.
		expect(await isBlocked(db, "seller", "ash")).toBe(true);
		await unblockUser(db, "seller", "ash");
		expect(await isBlocked(db, "seller", "ash")).toBe(false);
	});

	it("[BLOCK-seller-list] is each seller's own", async () => {
		await blockUser(db, "seller", "ash", "Never paid", T);
		expect(await listBlocks(db, "rival")).toEqual([]);
		await unblockUser(db, "rival", "ash");
		expect(await blockedAmong(db, "seller", ["ash", "misty"])).toEqual(new Set(["ash"]));
		expect(await blockedAmong(db, "rival", ["ash", "misty"])).toEqual(new Set());
	});

	it("[BLOCK-seller-list] rejects oneself, an unknown handle and a long note", async () => {
		const code = async (handle: string, note = "") => {
			const result = await blockByHandle(db, "seller", handle, note, T);
			return result.ok ? "ok" : result.error.code;
		};
		expect(await code("seller")).toBe("self");
		expect(await code("nobody")).toBe("not_found");
		expect(await code("")).toBe("not_found");
		expect(await code("ash", "x".repeat(BLOCK_NOTE_MAX + 1))).toBe("invalid_note");
		expect(await listBlocks(db, "seller")).toEqual([]);
	});

	it("[BLOCK-seller-list] blocking again keeps the note unless there is a new one", async () => {
		await blockUser(db, "seller", "ash", "Never paid", T);
		await blockUser(db, "seller", "ash", "", T + 1);
		expect(await listBlocks(db, "seller")).toMatchObject([{ note: "Never paid", blockedAt: T }]);
		await blockUser(db, "seller", "ash", "Twice now", T + 2);
		expect(await listBlocks(db, "seller")).toMatchObject([{ note: "Twice now" }]);
	});

	it("[BLOCK-seller-list] marks a block made from messages", async () => {
		const { id: saleId } = await saleOf("seller");
		const opened = await openConversation(db, { id: saleId, sellerId: "seller" }, "ash", T);
		if (!opened.ok) throw new Error(opened.error.message);
		const conversation = await loadConversation(db, opened.value.id, "seller");
		await blockBuyer(db, conversation!, "seller", T);
		expect(await listBlocks(db, "seller")).toMatchObject([{ fromMessages: true, note: null }]);
	});
});

describe("the seller's history with a buyer", () => {
	it("[REP-seller-history] lists only this seller's dealings, newest first", async () => {
		const mine = (await saleOf("seller")).entry;
		const theirs = (await saleOf("rival")).entry;
		await rescind(await mine("e1"), "seller");
		await rescind(await theirs("e2"), "rival");
		await mine("e3", { endedReason: "buyer_rescind", endedAt: T + 20 });
		await db.insert(takebackRequests).values([
			{
				id: "t1",
				entryId: await mine("e4"),
				buyerId: "ash",
				status: "approved",
				createdAt: T,
				decidedAt: T + 10,
			},
			{ id: "t2", entryId: await mine("e5"), buyerId: "ash", status: "denied", createdAt: T },
		]);
		const invoice = {
			saleId: "s-seller",
			sellerId: "seller",
			buyerId: "ash",
			status: "completed" as const,
			createdAt: T,
			updatedAt: T,
		};
		await db.insert(invoices).values({ id: "inv1", ...invoice });
		const history = await sellerBuyerHistory(db, "seller", ["ash", "misty"]);
		expect(history).toEqual({
			ash: {
				completed: 1,
				events: [
					{ kind: "pro_rescind", itemTitle: "Charizard", saleTitle: "Sale of seller", at: T + 20 },
					{ kind: "takeback", itemTitle: "Charizard", saleTitle: "Sale of seller", at: T + 10 },
					{ kind: "non_pay", itemTitle: "Charizard", saleTitle: "Sale of seller", at: T },
				],
			},
		});
		expect((await sellerBuyerHistory(db, "rival", ["ash"]))["ash"]).toMatchObject({
			completed: 0,
			events: [{ saleTitle: "Sale of rival" }],
		});
	});

	it("[REP-seller-history] leaves out rescinds that aren't final or weren't the buyer's fault", async () => {
		const mine = (await saleOf("seller")).entry;
		await rescind(await mine("e1"), "seller", { phase: "contested", contestedAt: T + 1 });
		await rescind(await mine("e2"), "seller", { reasonCode: "seller_listing_error", fault: "seller" });
		expect(await sellerBuyerHistory(db, "seller", ["ash"])).toEqual({});
	});
});
