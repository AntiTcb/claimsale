import { createDb, eq, type Db } from "@claimsale/db";
import { conversations } from "@claimsale/db/messaging";
import { blocks, saleAccess, sales } from "@claimsale/db/schema";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { testD1 } from "../../../test/d1.ts";
import { addUser, memoryStore } from "../../../test/fixtures.ts";
import { parseSaleConversation } from "../messaging/thread.ts";

// The route reads bindings through context.ts; here it gets a real schema on node:sqlite.
let database: Db;
vi.mock("#lib/server/context.ts", () => ({ db: () => database, cookieSecret: () => "secret" }));

const { openConversation, postMessage } = await import("./messaging.ts");
const { GET } = await import("../../routes/api/sales/[saleId]/conversation/+server.ts");

async function get(userId: string | null, saleId = "sale") {
	const response = await GET({
		params: { saleId },
		locals: { user: userId && { id: userId, email: `${userId}@example.test`, emailVerified: true } },
		cookies: { get: () => undefined },
	} as never);
	return { status: response.status, body: await response.json() };
}

beforeEach(async () => {
	database = createDb(testD1());
	for (const id of ["misty", "ash", "brock"]) await addUser(database, id);
	await database.insert(sales).values({
		id: "sale",
		sellerId: "misty",
		slug: "sale",
		title: "Sale",
		visibility: "public",
		status: "live",
		createdAt: 1,
		updatedAt: 1,
	});
});

describe("GET /api/sales/[saleId]/conversation", () => {
	it("[MSG-one-conversation] gives a buyer only their own conversation, and marks it read", async () => {
		expect(await get("ash")).toEqual({ status: 200, body: { blocked: false, conversation: null } });
		const opened = await openConversation(database, { id: "sale", sellerId: "misty" }, "ash", 1);
		if (!opened.ok) throw new Error("setup");
		await postMessage(database, memoryStore(), opened.value, "ash", { body: "Hi", images: [] }, 2);

		const { body } = await get("ash");
		expect(parseSaleConversation(body)?.conversation).toMatchObject({
			id: opened.value.id,
			messages: [{ body: "Hi", mine: true }],
		});
		const row = await database
			.select()
			.from(conversations)
			.where(eq(conversations.id, opened.value.id))
			.get();
		expect(row?.buyerReadAt).toBeGreaterThan(2);
		expect((await get("brock")).body).toEqual({ blocked: false, conversation: null });
	});

	it("[MSG-block] says when the seller blocked the buyer", async () => {
		await database.insert(blocks).values({ sellerId: "misty", blockedUserId: "ash", createdAt: 1 });
		expect((await get("ash")).body).toEqual({ blocked: true, conversation: null });
	});

	it("[SM-2-visibility] refuses visitors, the seller, and sales the viewer can't open", async () => {
		expect((await get(null)).status).toBe(401);
		expect((await get("misty")).status).toBe(404);
		expect((await get("ash", "nope")).status).toBe(404);
		await database.update(sales).set({ visibility: "private" });
		await database.insert(saleAccess).values({ saleId: "sale", allowlistEnabled: true, updatedAt: 1 });
		expect((await get("ash")).status).toBe(404);
	});
});

describe("parseSaleConversation", () => {
	it("rejects anything that isn't the endpoint's answer", () => {
		for (const raw of [
			null,
			{},
			{ blocked: false },
			{ blocked: false, conversation: { id: 1, messages: [] } },
		])
			expect(parseSaleConversation(raw)).toBeNull();
	});
});
