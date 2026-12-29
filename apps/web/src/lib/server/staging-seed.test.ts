import { ok, reject } from "@claimsale/core";
import { and, createDb, eq, isNull, type Db } from "@claimsale/db";
import { itemImages, items, sales, subscriptions, users } from "@claimsale/db/schema";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { testD1 } from "../../../test/d1.ts";
import { addUser, memoryStore } from "../../../test/fixtures.ts";
import type { Engine, PublishRequest } from "./engine.ts";
import { entitlements } from "./entitlements.ts";
import { artUrl } from "./staging-seed-cards.ts";
import {
	httpArtFetcher,
	MIN_REMAINING,
	readPng,
	SEED_SELLER,
	SEED_SLOTS,
	seedAuthorized,
	seedStagingSales,
	type SeedDeps,
} from "./staging-seed.ts";

const OWNER = { email: "owner@example.test", password: "owner-password" };
const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse("2026-12-08T12:00:00Z");

/** The first 24 bytes of a PNG (signature + IHDR), which is all `readPng` reads. */
function pngBytes(width: number, height: number): Uint8Array<ArrayBuffer> {
	const out = new Uint8Array(33);
	out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13], 0);
	out.set(new TextEncoder().encode("IHDR"), 12);
	const view = new DataView(out.buffer);
	view.setUint32(16, width);
	view.setUint32(20, height);
	return out;
}

const basic = (email: string, password: string) => `Basic ${btoa(`${email}:${password}`)}`;

let db: Db;
let store: ReturnType<typeof memoryStore>;
let now: number;
let published: PublishRequest[];
let engine: Engine;
let fetchArt: ReturnType<typeof vi.fn<SeedDeps["fetchArt"]>>;
let counter: number;

/** Moves a sale between statuses like the engine: only from the status the command expects. */
async function settle(saleId: string, from: "live" | "scheduled", to: "closed" | "draft") {
	const moved = await db
		.update(sales)
		.set({ status: to })
		.where(and(eq(sales.id, saleId), eq(sales.status, from)))
		.returning()
		.get();
	return moved
		? ok({ status: to, liveAt: moved.liveAt, closesAt: moved.closesAt })
		: reject("invalid_status", `The sale isn't ${from}`);
}

/** Does what the SaleEngine does to D1 on publish, without the photo or timing checks. */
function fakeEngine(): Engine {
	return {
		publish: async (request) => {
			published.push(request);
			const status = request.liveAt === null ? "live" : "scheduled";
			const liveAt = request.liveAt ?? now;
			await db
				.update(sales)
				.set({ status, liveAt, closesAt: request.closesAt, publishedAt: now })
				.where(eq(sales.id, request.saleId));
			return ok({ status, liveAt, closesAt: request.closesAt });
		},
		unpublish: ({ saleId }) => settle(saleId, "scheduled", "draft"),
		close: ({ saleId }) => settle(saleId, "live", "closed"),
	};
}

const deps = (): SeedDeps => ({
	db,
	store,
	engine,
	fetchArt,
	now: () => now,
	random: () => `r${++counter}`,
});

const seller = () => db.select().from(users).where(eq(users.email, SEED_SELLER.email)).get();
const openSales = (sellerId: string) => db.select().from(sales).where(eq(sales.sellerId, sellerId)).all();

beforeEach(() => {
	db = createDb(testD1());
	store = memoryStore();
	now = T0;
	published = [];
	counter = 0;
	engine = fakeEngine();
	fetchArt = vi.fn<SeedDeps["fetchArt"]>(async () => pngBytes(421, 614));
});

describe("seedAuthorized", () => {
	it("[STAGING-seed-sales] only on staging, only with the owner's address and password", () => {
		const good = basic("Owner@Example.test", OWNER.password);
		expect(seedAuthorized("staging", OWNER, good)).toBe(true);
		// Never on staging's Worker Previews, production or locally.
		expect(seedAuthorized("preview", OWNER, good)).toBe(false);
		expect(seedAuthorized("production", OWNER, good)).toBe(false);
		expect(seedAuthorized("local", OWNER, good)).toBe(false);
		// Not without the owner sign-in configured, or without matching credentials.
		expect(seedAuthorized("staging", undefined, good)).toBe(false);
		expect(seedAuthorized("staging", OWNER, null)).toBe(false);
		expect(seedAuthorized("staging", OWNER, basic(OWNER.email, "wrong-password"))).toBe(false);
		expect(seedAuthorized("staging", OWNER, basic("someone@example.test", OWNER.password))).toBe(false);
		expect(seedAuthorized("staging", OWNER, `Bearer ${OWNER.password}`)).toBe(false);
		expect(seedAuthorized("staging", OWNER, "Basic !!!")).toBe(false);
		expect(seedAuthorized("staging", OWNER, `Basic ${btoa("no-colon")}`)).toBe(false);
	});

	it("[STAGING-seed-sales] accepts a password that contains a colon", () => {
		const owner = { email: OWNER.email, password: "pass:word:123" };
		expect(seedAuthorized("staging", owner, basic(owner.email, owner.password))).toBe(true);
	});
});

describe("seedStagingSales", () => {
	it("[STAGING-seed-sales] creates the test seller and one published sale per slot with approved photos", async () => {
		const report = await seedStagingSales(deps());

		const user = await seller();
		expect(user).toMatchObject({
			emailVerified: true,
			ageAttested: "18+",
			role: "user",
			handle: SEED_SELLER.handle,
			bannedAt: null,
		});
		expect((await entitlements(db, user!.id, now)).seller).toBe("pro");
		expect(report.slots.map((s) => [s.slot, s.action])).toEqual(SEED_SLOTS.map((s) => [s.slot, "created"]));

		const rows = await openSales(user!.id);
		expect(rows).toHaveLength(SEED_SLOTS.length);
		for (const slot of SEED_SLOTS) {
			const sale = rows.find((row) => row.slug.startsWith(`seed-${slot.slot}-`))!;
			expect(sale).toMatchObject({ status: slot.wants, visibility: slot.visibility, title: slot.title });
			expect(sale.liveAt).toBe(now + (slot.liveIn ?? 0));
			expect(sale.closesAt! - sale.liveAt!).toBe(slot.runs);
			// Inside the engine's limits: at most 7 days ahead, at most 14 days live.
			expect(sale.liveAt! - now).toBeLessThanOrEqual(7 * DAY);
			expect(slot.runs).toBeLessThanOrEqual(14 * DAY);

			const saleItems = await db.select().from(items).where(eq(items.saleId, sale.id)).all();
			expect(saleItems.map((item) => item.title)).toEqual(slot.cards.map((card) => card.name));
			expect(saleItems.map((item) => item.condition)).toEqual(slot.cards.map((card) => card.condition));
			expect(saleItems.every((item) => item.gameId === "yugioh" && item.kind === "single")).toBe(true);

			const photos = await db.select().from(itemImages).where(eq(itemImages.saleId, sale.id)).all();
			// One per item, plus the timestamp photo.
			expect(photos).toHaveLength(slot.cards.length + 1);
			expect(photos.every((photo) => photo.status === "approved")).toBe(true);
			expect(photos.every((photo) => photo.width === 421 && photo.height === 614)).toBe(true);
			const timestamp = photos.find((photo) => photo.itemId === null)!;
			expect(sale.timestampImageId).toBe(timestamp.id);
			for (const photo of photos) expect(store.objects.get(photo.r2Key)?.contentType).toBe("image/png");
		}
		// The variety the seed is for: every condition on the scale appears.
		const conditions = new Set(SEED_SLOTS.flatMap((slot) => slot.cards.map((card) => card.condition)));
		expect([...conditions].toSorted()).toEqual(["DMG", "HP", "LP", "MP", "NM"]);
		expect(fetchArt).toHaveBeenCalledWith(artUrl(SEED_SLOTS[0]!.cards[0]!.key));
	});

	it("[STAGING-seed-sales] leaves sales that are still fine alone", async () => {
		await seedStagingSales(deps());
		const first = published.length;
		now += DAY;

		const report = await seedStagingSales(deps());

		expect(report.slots.every((slot) => slot.action === "kept")).toBe(true);
		expect(published).toHaveLength(first);
		expect(await openSales(report.sellerId)).toHaveLength(SEED_SLOTS.length);
	});

	it("[STAGING-seed-sales] replaces a sale that closes soon, closed, or went live from scheduled", async () => {
		const { sellerId } = await seedStagingSales(deps());
		// Ten days on: the live sales close in 3 days (kept), the scheduled one went live.
		now += 10 * DAY;
		await db
			.update(sales)
			.set({ status: "live" })
			.where(and(eq(sales.sellerId, sellerId), eq(sales.status, "scheduled")));
		let report = await seedStagingSales(deps());
		expect(Object.fromEntries(report.slots.map((s) => [s.slot, s.action]))).toEqual({
			live: "kept",
			scheduled: "created",
			unlisted: "kept",
		});

		// Twelve days on: the first live sales close within MIN_REMAINING.
		now = T0 + 13 * DAY - MIN_REMAINING + 1;
		report = await seedStagingSales(deps());
		expect(Object.fromEntries(report.slots.map((s) => [s.slot, s.action]))).toEqual({
			live: "created",
			scheduled: "kept",
			unlisted: "created",
		});
	});

	it("[STAGING-seed-sales] leaves one open sale per slot: a replaced one is closed (regression)", async () => {
		const { sellerId } = await seedStagingSales(deps());
		const open = async () =>
			(await openSales(sellerId)).filter((s) => s.status === "live" || s.status === "scheduled");
		// Three days on the scheduled sale went live; its slot gets a new scheduled one.
		now += 3 * DAY + 1;
		await db.update(sales).set({ status: "live" }).where(eq(sales.status, "scheduled"));
		await seedStagingSales(deps());
		expect((await open()).map((s) => s.title).toSorted()).toEqual(SEED_SLOTS.map((s) => s.title).toSorted());

		// Extra sales an older seed left behind go on the next run, even when every slot is kept.
		const kept = (await open()).find((s) => s.status === "scheduled")!;
		for (const [n, status] of (["live", "scheduled"] as const).entries())
			await db.insert(sales).values({
				...kept,
				id: `extra${n}`,
				slug: `seed-scheduled-extra${n}`,
				status,
				timestampImageId: null,
				closesAt: kept.closesAt! - 1,
			});
		const report = await seedStagingSales(deps());
		expect(report.slots.every((s) => s.action === "kept")).toBe(true);
		expect(await open()).toHaveLength(SEED_SLOTS.length);
	});

	it("[STAGING-seed-sales] keeps the old sale open when its replacement fails", async () => {
		const { sellerId } = await seedStagingSales(deps());
		await db.update(sales).set({ status: "live" }).where(eq(sales.status, "scheduled"));
		fetchArt.mockRejectedValue(new Error("artwork answered 503"));
		const report = await seedStagingSales(deps());
		expect(report.slots.find((s) => s.slot === "scheduled")).toMatchObject({ action: "failed" });
		expect((await openSales(sellerId)).filter((s) => s.status === "live")).toHaveLength(SEED_SLOTS.length);
	});

	it("[STAGING-seed-sales] puts back a seller that was banned or unverified, and its Pro grant", async () => {
		const { sellerId } = await seedStagingSales(deps());
		await db
			.update(users)
			.set({ emailVerified: false, bannedAt: new Date(now), bannedReason: "test" })
			.where(eq(users.id, sellerId));
		await db.update(subscriptions).set({ status: "canceled" }).where(eq(subscriptions.userId, sellerId));

		const report = await seedStagingSales(deps());

		expect(report.sellerId).toBe(sellerId);
		expect(await seller()).toMatchObject({ emailVerified: true, bannedAt: null, bannedReason: null });
		expect((await entitlements(db, sellerId, now)).seller).toBe("pro");
	});

	it("[STAGING-seed-sales] picks another handle when someone else has the seed handle", async () => {
		await addUser(db, "someone", { handle: SEED_SELLER.handle });
		await seedStagingSales(deps());
		expect((await seller())!.handle).toMatch(/^claude_seed_[0-9a-f]{4}$/);
	});

	it("[STAGING-seed-sales] creates nothing for a slot whose artwork can't be fetched", async () => {
		fetchArt.mockRejectedValue(new Error("artwork answered 503"));

		const report = await seedStagingSales(deps());

		expect(report.slots.every((slot) => slot.action === "failed")).toBe(true);
		expect(await openSales(report.sellerId)).toHaveLength(0);
		expect(store.objects.size).toBe(0);
	});

	it("[STAGING-seed-sales] deletes the draft and its photos when the engine refuses to publish", async () => {
		engine.publish = async () => reject("too_long", "A sale can run live for at most 14 days");

		const report = await seedStagingSales(deps());
		expect(report.slots[0]).toEqual({
			slot: "live",
			action: "failed",
			message: "A sale can run live for at most 14 days",
		});
		const rows = await openSales(report.sellerId);
		expect(rows.every((row) => row.status === "deleted")).toBe(true);
		expect(store.objects.size).toBe(0);

		// The next run starts clean and only counts live sales, not the deleted drafts.
		engine = fakeEngine();
		const next = await seedStagingSales(deps());
		expect(next.slots.every((slot) => slot.action === "created")).toBe(true);
		const timestampless = await db
			.select()
			.from(sales)
			.where(and(eq(sales.sellerId, report.sellerId), isNull(sales.timestampImageId)))
			.all();
		expect(timestampless).toHaveLength(0);
	});
});

describe("readPng", () => {
	it("[STAGING-seed-sales] reads the dimensions and refuses anything else", () => {
		expect(readPng(pngBytes(421, 614))).toMatchObject({ width: 421, height: 614 });
		expect(() => readPng(new TextEncoder().encode("<html>not an image</html>"))).toThrow("not a PNG");
		expect(() => readPng(pngBytes(0, 10))).toThrow("odd dimensions");
		expect(() => readPng(new Uint8Array(5 * 1024 * 1024 + 1))).toThrow("larger than 5 MB");
	});
});

describe("httpArtFetcher", () => {
	it("[STAGING-seed-sales] fetches only from the card server, and fails on an error status", async () => {
		const fetcher = vi.fn<typeof fetch>(async () => new Response(pngBytes(1, 1)));
		const fetchArtwork = httpArtFetcher(fetcher);
		expect(await fetchArtwork(artUrl("yugioh:4103"))).toEqual(pngBytes(1, 1));
		await expect(fetchArtwork("https://example.test/art.png")).rejects.toThrow("unexpected artwork URL");

		fetcher.mockResolvedValue(new Response("gone", { status: 404 }));
		await expect(fetchArtwork(artUrl("yugioh:4103"))).rejects.toThrow("answered 404");
	});
});
