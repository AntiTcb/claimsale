import { createDb, eq, type Db } from "@claimsale/db";
import { comments } from "@claimsale/db/messaging";
import { blocks, items, sales } from "@claimsale/db/schema";
import { beforeEach, describe, expect, it } from "vitest";
import { testD1 } from "../../../test/d1.ts";
import { addUser } from "../../../test/fixtures.ts";
import { openReports } from "./moderation.ts";
import { COMMENT_LIMIT, itemQuestions, postComment, removeComment, reportComment } from "./questions.ts";

const T = 1_800_000_000_000;
const item = { id: "i1", sellerId: "seller" };
const ash = { id: "ash", emailVerified: true };
const seller = { id: "seller", emailVerified: true };
const nobody = { id: null, isSeller: false, isAdmin: false };
let db: Db;

beforeEach(async () => {
	db = createDb(testD1());
	for (const id of ["seller", "ash", "misty", "admin"]) await addUser(db, id);
	await db
		.insert(sales)
		.values({ id: "s1", sellerId: "seller", slug: "s1", title: "Sale", createdAt: T, updatedAt: T });
	for (const id of ["i1", "i2"]) {
		await db.insert(items).values({
			id,
			saleId: "s1",
			sortOrder: 0,
			gameId: "pokemon",
			title: "Charizard",
			priceCents: 100,
			quantity: 1,
			createdAt: T,
			updatedAt: T,
		});
	}
});

async function post(
	who: { id: string; emailVerified: boolean },
	body: string,
	questionId: string | null = null,
	now = T,
	saleStatus = "live",
) {
	return postComment(db, { item, saleStatus, questionId }, who, body, now);
}
async function posted(...args: Parameters<typeof post>): Promise<string> {
	const result = await post(...args);
	if (!result.ok) throw new Error(result.error.message);
	return result.value.id;
}
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? "ok" : r.error!.code);

describe("asking and answering", () => {
	it("[QA-threads] shows the thread with the seller's answer marked, and no account IDs", async () => {
		const q = await posted(ash, " Any creases? ");
		await posted(seller, "None", q, T + 1);
		const threads = await itemQuestions(db, item, nobody);
		expect(threads).toEqual([
			{
				question: {
					id: q,
					body: "Any creases?",
					author: { handle: "ash", displayName: "User ash" },
					fromSeller: false,
					mine: false,
					canRemove: false,
					paymentWarning: false,
					media: [],
					createdAt: T,
				},
				answers: [expect.objectContaining({ body: "None", fromSeller: true })],
			},
		]);
		expect(JSON.stringify(threads)).not.toContain("userId");
		expect(await itemQuestions(db, { id: "i2", sellerId: "seller" }, nobody)).toEqual([]);
	});

	it("[QA-threads] an answer needs a standing question on the same item, not an answer", async () => {
		const q = await posted(ash, "Any creases?");
		const a = await posted(seller, "None", q, T + 1);
		expect(code(await post(ash, "Thanks", a))).toBe("not_found");
		expect(code(await post(ash, "Thanks", "nope"))).toBe("not_found");
		const other = await postComment(
			db,
			{ item: { id: "i2", sellerId: "seller" }, saleStatus: "live", questionId: q },
			ash,
			"Hi",
			T,
		);
		expect(code(other)).toBe("not_found");
		await removeComment(db, q, { ...ash, isSeller: false, isAdmin: false }, T + 2);
		expect(code(await post(seller, "Still none", q))).toBe("not_found");
	});

	it("[QA-post] refuses blocked, unverified, late and empty questions", async () => {
		await db.insert(blocks).values({ sellerId: "seller", blockedUserId: "misty", createdAt: T });
		expect(code(await post({ id: "misty", emailVerified: true }, "Hi"))).toBe("blocked");
		expect(code(await post({ id: "ash", emailVerified: false }, "Hi"))).toBe("unverified");
		expect(code(await post(ash, "Hi", null, T, "closed"))).toBe("closed");
		expect(code(await post(ash, "  "))).toBe("empty");
		expect(await db.select().from(comments).all()).toEqual([]);
	});

	it("[QA-post] limits how much one account posts in an hour", async () => {
		for (let i = 0; i < COMMENT_LIMIT.max; i++) await posted(ash, `Question ${i}`);
		expect(code(await post(ash, "One more"))).toBe("rate_limited");
		expect(code(await post(ash, "Later", null, T + COMMENT_LIMIT.windowMs))).toBe("ok");
	});

	it("[MSG-payment-warning] marks a comment that asks to pay outside the invoice", async () => {
		await posted(ash, "Can I pay with venmo?");
		expect((await itemQuestions(db, item, nobody))[0]!.question.paymentWarning).toBe(true);
	});
});

describe("removing", () => {
	it("[QA-delete] only the author, the seller and an admin can remove a comment", async () => {
		const q = await posted(ash, "Any creases?");
		const can = async (viewer: Parameters<typeof itemQuestions>[2]) =>
			(await itemQuestions(db, item, viewer))[0]!.question.canRemove;
		expect(await can({ id: "ash", isSeller: false, isAdmin: false })).toBe(true);
		expect(await can({ id: "seller", isSeller: true, isAdmin: false })).toBe(true);
		expect(await can({ id: "admin", isSeller: false, isAdmin: true })).toBe(true);
		expect(await can({ id: "misty", isSeller: false, isAdmin: false })).toBe(false);
		expect(code(await removeComment(db, q, { id: "misty", isSeller: false, isAdmin: false }, T))).toBe(
			"not_found",
		);
		// A seller of another sale names the comment from their own item's page.
		const foreign = { id: "misty", isSeller: true, isAdmin: false, itemId: "i2" };
		expect(code(await removeComment(db, q, foreign, T))).toBe("not_found");
		expect(
			code(await removeComment(db, q, { id: "seller", isSeller: true, isAdmin: false, itemId: "i1" }, T)),
		).toBe("ok");
		expect(await itemQuestions(db, item, nobody)).toEqual([]);
	});

	it("[QA-delete] a removed question with answers leaves a placeholder without its text or author", async () => {
		const q = await posted(ash, "my secret text");
		await posted(seller, "None", q, T + 1);
		await removeComment(db, q, { id: "ash", isSeller: false, isAdmin: false }, T + 2);
		const threads = await itemQuestions(db, item, { id: "ash", isSeller: false, isAdmin: false });
		expect(threads[0]!.question).toMatchObject({ body: null, author: null, canRemove: false, mine: false });
		expect(threads[0]!.answers).toHaveLength(1);
		expect(JSON.stringify(threads)).not.toContain("secret");
		const row = await db.select().from(comments).where(eq(comments.id, q)).get();
		expect(row).toMatchObject({ body: "my secret text", deletedAt: T + 2 });
	});
});

describe("reporting", () => {
	it("[QA-report] files one report per person, shown to the admin with the text", async () => {
		const q = await posted(ash, "Buy from me instead");
		const input = { commentId: q, reason: "spam", details: "" };
		expect(code(await reportComment(db, "i1", "ash", input, T))).toBe("not_found");
		expect(code(await reportComment(db, "i2", "misty", input, T))).toBe("not_found");
		expect(code(await reportComment(db, "i1", "misty", input, T))).toBe("ok");
		expect(code(await reportComment(db, "i1", "misty", input, T))).toBe("already_reported");
		const [report] = await openReports(db);
		expect(report).toMatchObject({
			targetKind: "comment",
			messageBody: "Buy from me instead",
			messageSenderId: "ash",
			removableComment: true,
		});
		await removeComment(db, q, { id: "admin", isSeller: false, isAdmin: true }, T);
		expect((await openReports(db))[0]).toMatchObject({
			messageBody: "Buy from me instead",
			removableComment: false,
		});
	});
});
