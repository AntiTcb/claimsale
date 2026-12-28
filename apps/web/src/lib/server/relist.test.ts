import { createDb, eq, type Db } from "@claimsale/db";
import {
	entries,
	itemAttributes,
	itemImages,
	items,
	saleAccess,
	saleAllowlist,
	sales,
} from "@claimsale/db/schema";
import { beforeEach, describe, expect, it } from "vitest";
import { testD1 } from "../../../test/d1.ts";
import { addUser } from "../../../test/fixtures.ts";
import { copySale, countUnsold } from "./relist.ts";
import { findSellerSale, type Seller } from "./sales.ts";

let db: Db;
const pro: Seller = { id: "seller", tier: "pro" };
const free: Seller = { id: "seller", tier: "free" };
const T = 1_800_000_000_000;

const item = (id: string, over: Partial<typeof items.$inferInsert> = {}): typeof items.$inferInsert => ({
	id,
	saleId: "s1",
	sortOrder: 0,
	gameId: "pokemon",
	title: id,
	priceCents: 500,
	createdAt: 1,
	updatedAt: 1,
	...over,
});
const entry = (id: string, itemId: string, status: "open" | "won" | "lost") => ({
	id,
	itemId,
	userId: "ash",
	kind: "claim" as const,
	amountCents: 500,
	status,
	createdAt: 1,
});
const image = (id: string, itemId: string, over: Partial<typeof itemImages.$inferInsert> = {}) => ({
	id,
	saleId: "s1",
	itemId,
	sellerId: "seller",
	r2Key: `sales/s1/items/${itemId}/${id}.webp`,
	contentType: "image/webp",
	bytes: 10,
	width: 5,
	height: 6,
	status: "approved" as const,
	createdAt: 1,
	...over,
});

beforeEach(async () => {
	db = createDb(testD1());
	for (const id of ["seller", "other", "ash"]) await addUser(db, id);
	await db.insert(sales).values({
		id: "s1",
		sellerId: "seller",
		slug: "s1",
		title: "Fall sale",
		descriptionMd: "Nice cards",
		visibility: "public",
		status: "closed",
		shipping: [{ id: "a", label: "Envelope", priceCents: 100, tracked: false }],
		terms: { paymentDeadlineHours: 24, decisionWindowHours: 100, autoSendAtClose: true },
		termsMd: "No refunds",
		liveAt: 5,
		closesAt: 6,
		publishedAt: 4,
		createdAt: 1,
		updatedAt: 1,
	});
	await db.insert(items).values(
		item("unsold", {
			state: "unsold",
			sku: "A-1",
			condition: "NM",
			attributes: { set: "Base" },
			offersMode: "on_min",
			minOfferCents: 300,
			version: 4,
		}),
	);
	await db
		.insert(items)
		.values(item("partly", { sortOrder: 1, quantity: 4, unitsWon: 1, perBuyerLimit: 4, state: "available" }));
	await db.insert(items).values(item("sold", { sortOrder: 2, unitsWon: 1, state: "sold_out" }));
	await db.insert(items).values(item("withdrawn", { sortOrder: 3, state: "withdrawn", withdrawnAt: 2 }));
	await db.insert(items).values(item("waiting", { sortOrder: 4, state: "deciding" }));
	await db
		.insert(entries)
		.values([
			entry("e1", "partly", "won"),
			entry("e2", "sold", "won"),
			entry("e3", "waiting", "open"),
			entry("e4", "unsold", "lost"),
		]);
	await db.insert(itemAttributes).values({ itemId: "unsold", key: "set", valueText: "Base" });
	await db.insert(itemImages).values(image("p1", "unsold"));
	await db.insert(itemImages).values(image("p2", "unsold", { status: "rejected", sortOrder: 1 }));
	await db.insert(itemImages).values(image("p3", "sold"));
});

const itemsOf = (saleId: string) =>
	db.select().from(items).where(eq(items.saleId, saleId)).orderBy(items.sortOrder).all();

async function copied(seller: Seller, scope: "all" | "unsold") {
	const result = await copySale(db, seller, "s1", scope, T);
	if (!result.ok) throw new Error(result.error.message);
	return result.value;
}

describe("selling again", () => {
	it("[SM-4.5-relist] relists the unwon units nothing is waiting on, as a new draft", async () => {
		const before = await itemsOf("s1");
		expect(await countUnsold(db, { id: "s1", status: "closed" })).toBe(2);
		const copy = await copied(pro, "unsold");
		expect(copy).toMatchObject({ items: 2, photos: 1 });
		const [unsold, partly] = await itemsOf(copy.saleId);
		expect(unsold).toMatchObject({
			title: "unsold",
			sku: "A-1",
			condition: "NM",
			attributes: { set: "Base" },
			offersMode: "on_min",
			minOfferCents: 300,
			state: "available",
			unitsWon: 0,
			version: 0,
			createdAt: T,
		});
		expect(partly).toMatchObject({ title: "partly", quantity: 3, perBuyerLimit: 3, unitsWon: 0 });
		expect(
			await db.select().from(itemAttributes).where(eq(itemAttributes.itemId, unsold!.id)).all(),
		).toMatchObject([{ key: "set", valueText: "Base" }]);
		// The first sale is as it was.
		expect(await itemsOf("s1")).toEqual(before);
	});

	it("[SM-4.5-relist] carries the sale's details and terms, but not its dates or slug", async () => {
		const copy = await copied(pro, "all");
		const sale = await findSellerSale(db, "seller", copy.saleId);
		expect(sale).toMatchObject({
			title: "Fall sale",
			descriptionMd: "Nice cards",
			visibility: "public",
			status: "draft",
			shipping: [{ id: "a", label: "Envelope", priceCents: 100, tracked: false }],
			terms: { paymentDeadlineHours: 24, decisionWindowHours: 100, autoSendAtClose: true },
			termsMd: "No refunds",
			liveAt: null,
			closesAt: null,
			publishedAt: null,
			timestampImageId: null,
		});
		expect(sale!.slug).not.toBe("s1");
	});

	it("[SM-4.5-relist] duplicating takes every item but withdrawn ones, at full quantity, from any status", async () => {
		await db.update(sales).set({ status: "live" }).where(eq(sales.id, "s1"));
		const copy = await copied(pro, "all");
		expect((await itemsOf(copy.saleId)).map((i) => [i.title, i.quantity])).toEqual([
			["unsold", 1],
			["partly", 4],
			["sold", 1],
			["waiting", 1],
		]);
		expect(await countUnsold(db, { id: "s1", status: "live" })).toBe(0);
		expect(await copySale(db, pro, "s1", "unsold", T)).toMatchObject({ error: { code: "not_closed" } });
	});

	it("[IMG-own-reuse] records each approved photo for its own item's copy, to be copied by the engine", async () => {
		const copy = await copied(pro, "unsold");
		const [unsold] = await itemsOf(copy.saleId);
		const photos = await db.select().from(itemImages).where(eq(itemImages.saleId, copy.saleId)).all();
		expect(photos).toHaveLength(1);
		expect(photos[0]).toMatchObject({
			itemId: unsold!.id,
			sellerId: "seller",
			status: "pending",
			copiedFromImageId: "p1",
			contentType: "image/webp",
			width: 5,
			r2Key: `sales/${copy.saleId}/items/${unsold!.id}/${photos[0]!.id}.webp`,
		});
	});

	it("[SM-4.5-relist] applies the free limits to a seller who left Pro", async () => {
		await db.update(sales).set({ visibility: "private" }).where(eq(sales.id, "s1"));
		await db.insert(saleAccess).values({ saleId: "s1", passwordHash: "hash", updatedAt: 1 });
		for (let i = 0; i < 6; i++)
			// oxlint-disable-next-line no-await-in-loop -- one at a time keeps the order readable
			await db.insert(itemImages).values(image(`more${i}`, "unsold", { sortOrder: 2 + i }));
		const copy = await copied(free, "unsold");
		expect(copy.photos).toBe(4);
		expect(await findSellerSale(db, "seller", copy.saleId)).toMatchObject({
			visibility: "unlisted",
			terms: { paymentDeadlineHours: 48, decisionWindowHours: null },
		});
		expect((await itemsOf(copy.saleId))[0]).toMatchObject({ offersMode: "on", minOfferCents: null });
		expect(await db.select().from(saleAccess).where(eq(saleAccess.saleId, copy.saleId)).all()).toEqual([]);

		for (let i = 0; i < 9; i++)
			// oxlint-disable-next-line no-await-in-loop -- one at a time keeps the order readable
			await db.insert(items).values(item(`x${i}`, { sortOrder: 10 + i, state: "unsold" }));
		expect(await copySale(db, free, "s1", "unsold", T)).toMatchObject({
			error: { code: "item_cap_reached" },
		});
	});

	it("[SM-4.5-relist] a Pro seller's private copy keeps its password and invite list, with nobody invited yet", async () => {
		await db.update(sales).set({ visibility: "private" }).where(eq(sales.id, "s1"));
		await db
			.insert(saleAccess)
			.values({ saleId: "s1", passwordHash: "hash", allowlistEnabled: true, updatedAt: 1 });
		await db
			.insert(saleAllowlist)
			.values({ saleId: "s1", email: "friend@example.test", invitedAt: 3, createdAt: 1 });
		const copy = await copied(pro, "all");
		expect(await db.select().from(saleAccess).where(eq(saleAccess.saleId, copy.saleId)).get()).toMatchObject({
			passwordHash: "hash",
			allowlistEnabled: true,
		});
		expect(
			await db.select().from(saleAllowlist).where(eq(saleAllowlist.saleId, copy.saleId)).all(),
		).toMatchObject([{ email: "friend@example.test", invitedAt: null }]);
	});

	it("[SM-4.5-relist] caps the decision window at what the seller may set now (D68)", async () => {
		await db
			.update(sales)
			.set({ terms: { decisionWindowHours: 700 } })
			.where(eq(sales.id, "s1"));
		const copy = await copied(pro, "all");
		expect((await findSellerSale(db, "seller", copy.saleId))!.terms["decisionWindowHours"]).toBe(168);
	});

	it("[SM-4.5-relist] is only for the sale's seller, and needs something to copy", async () => {
		expect(await copySale(db, { id: "other", tier: "pro" }, "s1", "all", T)).toMatchObject({
			error: { code: "not_found" },
		});
		await db.update(items).set({ state: "withdrawn" });
		expect(await copySale(db, pro, "s1", "all", T)).toMatchObject({ error: { code: "nothing_to_copy" } });
	});
});
