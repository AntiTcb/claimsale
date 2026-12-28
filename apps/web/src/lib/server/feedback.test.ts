import { createDb, type Db } from "@claimsale/db";
import { beforeEach, describe, expect, it } from "vitest";
import { testD1 } from "../../../test/d1.ts";
import { addUser } from "../../../test/fixtures.ts";
import { invoiceFeedback, leaveFeedback, profileFeedback } from "./feedback.ts";

let d1: D1Database;
let db: Db;

async function invoice(id: string, status = "completed") {
	await d1
		.prepare(
			`INSERT INTO invoices (id, sale_id, buyer_id, seller_id, status, created_at, updated_at)
			VALUES (?1, 's1', 'buyer', 'seller', ?2, 1, 1)`,
		)
		.bind(id, status)
		.run();
}

const setSale = (column: "visibility" | "status", value: string) =>
	d1.prepare(`UPDATE sales SET ${column} = ?1 WHERE id = 's1'`).bind(value).run();

beforeEach(async () => {
	d1 = testD1();
	db = createDb(d1);
	for (const id of ["seller", "buyer", "other"]) await addUser(db, id);
	await d1
		.prepare(
			"INSERT INTO sales (id, seller_id, slug, title, created_at, updated_at) VALUES ('s1', 'seller', 's1', 'S', 1, 1)",
		)
		.run();
	await invoice("i1");
});

describe("leaving feedback", () => {
	it("[REP-feedback] both sides rate each other once, and the invoice shows both", async () => {
		const positive = { rating: "positive", comment: "Great" };
		expect(await leaveFeedback(db, "buyer", "i1", positive, 5)).toEqual({ ok: true, value: true });
		expect(await leaveFeedback(db, "seller", "i1", { rating: "neutral", comment: "" }, 6)).toMatchObject({
			ok: true,
		});
		expect(await leaveFeedback(db, "buyer", "i1", { rating: "negative", comment: "" }, 7)).toMatchObject({
			ok: false,
			error: { code: "already_left" },
		});
		const seen = await invoiceFeedback(db, "i1", "seller");
		expect(seen.mine).toMatchObject({ rating: "neutral", fromHandle: "seller" });
		expect(seen.theirs).toMatchObject({ rating: "positive", comment: "Great", fromRole: "buyer" });
	});

	it("[REP-feedback] not before completion, not by others, not on a missing invoice", async () => {
		await invoice("i2", "shipped");
		const input = { rating: "positive", comment: "" };
		const code = async (user: string, id: string) => {
			const result = await leaveFeedback(db, user, id, input, 5);
			return result.ok ? "ok" : result.error.code;
		};
		expect(await code("buyer", "i2")).toBe("invalid_status");
		expect(await code("other", "i1")).toBe("not_allowed");
		expect(await code("buyer", "nope")).toBe("not_found");
		expect(await invoiceFeedback(db, "i1", "buyer")).toEqual({ mine: null, theirs: null });
	});

	it("[REP-feedback] a profile counts what others said about that user, newest first", async () => {
		await invoice("i2");
		await leaveFeedback(db, "buyer", "i1", { rating: "positive", comment: "One" }, 5);
		await leaveFeedback(db, "buyer", "i2", { rating: "negative", comment: "Two" }, 6);
		await leaveFeedback(db, "seller", "i1", { rating: "positive", comment: "Paid fast" }, 7);
		const seller = await profileFeedback(db, "seller", null);
		expect(seller.counts).toEqual({ positive: 1, neutral: 0, negative: 1 });
		expect(seller.recent.map((f) => f.comment)).toEqual(["Two", "One"]);
		expect((await profileFeedback(db, "buyer", null)).recent).toHaveLength(1);
		expect((await profileFeedback(db, "other", null)).recent).toEqual([]);
	});

	it("[REP-feedback] links to a public sale for everyone, and to others only for its buyer and seller", async () => {
		await leaveFeedback(db, "buyer", "i1", { rating: "positive", comment: "" }, 5);
		const link = async (viewer: string | null) =>
			(await profileFeedback(db, "seller", viewer)).recent[0]!.sale?.slug ?? null;
		await setSale("status", "closed");
		for (const visibility of ["unlisted", "private"]) {
			await setSale("visibility", visibility);
			expect([await link(null), await link("other")]).toEqual([null, null]);
			expect([await link("buyer"), await link("seller")]).toEqual(["s1", "s1"]);
		}
		await setSale("visibility", "public");
		expect([await link(null), await link("other")]).toEqual(["s1", "s1"]);
		await setSale("status", "deleted");
		expect([await link(null), await link("seller")]).toEqual([null, null]);
	});
});
