import { createDb, eq, type Db } from "@claimsale/db";
import { discordWebhooks } from "@claimsale/db/messaging";
import { sales } from "@claimsale/db/schema";
import { Effect } from "effect";
import { beforeEach, describe, expect, it } from "vitest";
import { testD1 } from "../../../test/d1.ts";
import { addUser } from "../../../test/fixtures.ts";
import {
	discordSettings,
	removeDiscord,
	saveDiscord,
	setSalePosts,
	testDiscordPost,
	type DiscordRpc,
} from "./discord.ts";

const T = 1_800_000_000_000;
const URL = "https://discord.com/api/webhooks/123456789012345678/test-token-never-real-000";
const pro = { id: "seller", tier: "pro" } as const;
const free = { id: "seller", tier: "free" } as const;
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? "ok" : r.error!.code);
const says = (testDiscord: DiscordRpc["testDiscord"]) =>
	Effect.runPromise(testDiscordPost({ testDiscord }, "seller"));
let db: Db;

beforeEach(async () => {
	db = createDb(testD1());
	for (const id of ["seller", "rival"]) await addUser(db, id);
	for (const [id, sellerId, status] of [
		["s1", "seller", "draft"],
		["s2", "seller", "closed"],
		["s3", "rival", "draft"],
	] as const)
		await db.insert(sales).values({ id, sellerId, slug: id, title: id, status, createdAt: T, updatedAt: T });
});

describe("the webhook", () => {
	it("[DISCORD-webhook-url] is saved without its address, and pages never get the token", async () => {
		expect(code(await saveDiscord(db, pro, { url: URL, events: ["live", "bogus"] }, T))).toBe("ok");
		const settings = await discordSettings(db, "seller");
		expect(settings).toEqual({ hint: "5678", events: ["live"], brokenAt: null });
		expect(await discordSettings(db, "rival")).toBeNull();
	});

	it("[DISCORD-pro] needs Pro to save, but not to disconnect", async () => {
		expect(code(await saveDiscord(db, free, { url: URL, events: ["live"] }, T))).toBe("pro_only");
		await saveDiscord(db, pro, { url: URL, events: ["live"] }, T);
		await removeDiscord(db, "seller");
		expect(await discordSettings(db, "seller")).toBeNull();
	});

	it("keeps the saved webhook when only the events change; a new one clears the broken mark", async () => {
		expect(code(await saveDiscord(db, pro, { url: "", events: ["live"] }, T))).toBe("invalid_webhook");
		await saveDiscord(db, pro, { url: URL, events: ["live"] }, T);
		await db.update(discordWebhooks).set({ brokenAt: T });
		expect(code(await saveDiscord(db, pro, { url: " ", events: ["closed"] }, T))).toBe("ok");
		expect(await discordSettings(db, "seller")).toMatchObject({ events: ["closed"], brokenAt: T });
		expect(code(await saveDiscord(db, pro, { url: "https://evil.test/x", events: ["live"] }, T))).toBe(
			"invalid_webhook",
		);
		expect(code(await saveDiscord(db, pro, { url: URL, events: [] }, T))).toBe("no_events");
		await saveDiscord(db, pro, { url: URL, events: ["live"] }, T);
		expect(await discordSettings(db, "seller")).toMatchObject({ brokenAt: null });
	});
});

describe("posting per sale", () => {
	it("[DISCORD-per-sale] is off by default, needs a webhook and Pro, and only touches the seller's open sales", async () => {
		const posts = async (id: string) =>
			(await db.select({ on: sales.discordPosts }).from(sales).where(eq(sales.id, id)).get())!.on;
		expect(await posts("s1")).toBe(false);
		expect(code(await setSalePosts(db, pro, "s1", true))).toBe("not_found");
		await saveDiscord(db, pro, { url: URL, events: ["live"] }, T);
		expect(code(await setSalePosts(db, free, "s1", true))).toBe("pro_only");
		expect(code(await setSalePosts(db, pro, "s1", true))).toBe("ok");
		expect(await posts("s1")).toBe(true);
		expect(code(await setSalePosts(db, pro, "s2", true))).toBe("not_found");
		expect(code(await setSalePosts(db, pro, "s3", true))).toBe("not_found");
		expect(await posts("s3")).toBe(false);
		expect(code(await setSalePosts(db, free, "s1", false))).toBe("ok");
		expect(await posts("s1")).toBe(false);
	});
});

describe("the test post", () => {
	it("reports what the engine says, and an unreachable engine as failed", async () => {
		expect(await says(async () => ({ ok: true, value: "gone" }))).toBe("gone");
		expect(await says(async () => ({ ok: false, error: { name: "E", message: "" } }))).toBe("failed");
		expect(
			await says(async () => {
				throw new Error("down");
			}),
		).toBe("failed");
	});
});
