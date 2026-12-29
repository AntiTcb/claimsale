import { type Millis, type SaleVisibility } from "@claimsale/core";
import { and, eq, gt, inList, ne, sql, type Db } from "@claimsale/db";
import { itemImages, sales, subscriptions, users } from "@claimsale/db/schema";
import { uuidv7 } from "uuidv7";
import type { Engine } from "./engine.ts";
import type { ImageStore } from "./images.ts";
import { addItem } from "./items.ts";
import { createDraft, deleteDraft } from "./sales.ts";
import type { StagingOwner } from "./staging-owner.ts";
import { artUrl, LIVE_CARDS, SCHEDULED_CARDS, UNLISTED_CARDS, type SeedCard } from "./staging-seed-cards.ts";

/**
 * Staging's seed sales (TECH_STACK S45). Staging always has a few sales to look at and
 * claim in: a live public sale, a scheduled one and a live unlisted one, listed by a
 * dedicated test seller. `POST /api/staging/seed` runs this after each staging deploy and
 * once a day, so a sale that closed or is about to close is replaced (and the one it
 * replaces is closed), a rewound database
 * gets its seller and sales back, and sales that are still fine are left alone.
 *
 * The seed's photos are the cards' artwork, written as `approved` (no photo checks and no
 * hashes, so nobody else's uploads are compared against them), plus an approved timestamp
 * photo, so the engine publishes the sale with its usual rules.
 */

/** The test seller. A `.invalid` address (RFC 2606), so staging's real mail never reaches anyone. */
export const SEED_SELLER = {
	email: "claude-seed@claimsale.invalid",
	handle: "claude_seed",
	displayName: "Claude (test seller)",
} as const;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** A seed sale closing sooner than this is replaced (the seed runs at least daily). */
export const MIN_REMAINING = 2 * DAY;

export interface SeedSlot {
	/** Its sales' slugs start with `seed-<slot>-`. */
	readonly slot: string;
	readonly title: string;
	readonly description: string;
	readonly visibility: SaleVisibility;
	/** The status the slot keeps a sale in. */
	readonly wants: "live" | "scheduled";
	/** Null publishes now; otherwise it goes live this long after seeding. */
	readonly liveIn: number | null;
	/** How long it stays live. */
	readonly runs: number;
	readonly cards: readonly SeedCard[];
}

export const SEED_SLOTS: readonly SeedSlot[] = [
	{
		slot: "live",
		title: "[Seed] Yu-Gi-Oh! singles: live now",
		description: "Test sale seeded on staging. Claims here are for testing only; nothing ships.",
		visibility: "public",
		wants: "live",
		liveIn: null,
		runs: 13 * DAY,
		cards: LIVE_CARDS,
	},
	{
		slot: "scheduled",
		title: "[Seed] Yu-Gi-Oh! singles: coming soon",
		description: "Test sale seeded on staging, scheduled to go live in a few days.",
		visibility: "public",
		wants: "scheduled",
		liveIn: 3 * DAY,
		runs: 7 * DAY,
		cards: SCHEDULED_CARDS,
	},
	{
		slot: "unlisted",
		title: "[Seed] Yu-Gi-Oh! bulk: unlisted",
		description: "Unlisted test sale seeded on staging: reachable by its link, absent from browse.",
		visibility: "unlisted",
		wants: "live",
		liveIn: null,
		runs: 13 * DAY,
		cards: UNLISTED_CARDS,
	},
];

/** One card's artwork, fetched from the card server. */
export type ArtFetcher = (url: string) => Promise<Uint8Array>;

export interface SeedDeps {
	readonly db: Db;
	readonly store: ImageStore;
	readonly engine: Engine;
	readonly fetchArt: ArtFetcher;
	readonly now: () => Millis;
	readonly random?: () => string;
}

export type SlotReport =
	| {
			readonly slot: string;
			readonly action: "kept" | "created";
			readonly slug: string;
			readonly status: string;
	  }
	| { readonly slot: string; readonly action: "failed"; readonly message: string };

export interface SeedReport {
	readonly sellerId: string;
	readonly slots: readonly SlotReport[];
}

// ---------------------------------------------------------------------------
// Who may run it

/**
 * Whether a request may seed: on staging only (not its Worker Previews, so one place
 * seeds staging's data), with the owner's staging sign-in (S44) as HTTP Basic credentials.
 * Nothing new to keep secret, and off wherever the owner sign-in is.
 *
 * @spec STAGING-seed-sales
 */
export function seedAuthorized(
	appEnv: string,
	owner: StagingOwner | undefined,
	authorization: string | null,
): boolean {
	if (appEnv !== "staging" || !owner || !authorization) return false;
	const match = /^Basic\s+([A-Za-z0-9+/=]+)$/.exec(authorization.trim());
	if (!match) return false;
	let decoded: string;
	try {
		decoded = new TextDecoder().decode(Uint8Array.from(atob(match[1]!), (c) => c.charCodeAt(0)));
	} catch {
		return false;
	}
	const colon = decoded.indexOf(":");
	if (colon < 0) return false;
	const email = decoded.slice(0, colon).trim().toLowerCase();
	const password = decoded.slice(colon + 1);
	// Both compared in full, so the time taken says nothing about which part was wrong.
	const emailOk = sameText(email, owner.email);
	const passwordOk = sameText(password, owner.password);
	return emailOk && passwordOk;
}

/** Constant-time for equal lengths; lengths aren't secret. */
function sameText(a: string, b: string): boolean {
	const x = new TextEncoder().encode(a);
	const y = new TextEncoder().encode(b);
	if (x.length !== y.length) return false;
	let diff = 0;
	for (let i = 0; i < x.length; i++) diff |= x[i]! ^ y[i]!;
	return diff === 0;
}

// ---------------------------------------------------------------------------
// Seeding

/**
 * Puts the test seller back (verified, 18+, not banned, Seller Pro) and makes sure every
 * slot has one sale in the status it wants that stays open for at least `MIN_REMAINING`.
 *
 * @spec STAGING-seed-sales
 */
export async function seedStagingSales(deps: SeedDeps): Promise<SeedReport> {
	const sellerId = await ensureSeedSeller(deps.db, deps.now());
	const slots: SlotReport[] = [];
	for (const slot of SEED_SLOTS) {
		const report = await seedSlot(deps, sellerId, slot);
		slots.push(report);
		// Only once the slot has its sale, so staging never loses one without a replacement.
		if (report.action !== "failed") await closeSuperseded(deps, sellerId, slot, report.slug);
	}
	return { sellerId, slots };
}

/** @spec STAGING-seed-sales */
export async function ensureSeedSeller(db: Db, now: Millis): Promise<string> {
	const at = new Date(now);
	let user = await db.select().from(users).where(eq(users.email, SEED_SELLER.email)).get();
	if (!user) {
		const id = uuidv7();
		const handleTaken = await db
			.select({ id: users.id })
			.from(users)
			.where(eq(users.handle, SEED_SELLER.handle))
			.get();
		await db.insert(users).values({
			id,
			email: SEED_SELLER.email,
			emailVerified: true,
			displayName: SEED_SELLER.displayName,
			handle: handleTaken ? `${SEED_SELLER.handle}_${id.slice(-4)}` : SEED_SELLER.handle,
			ageAttested: "18+",
			ageAttestedAt: at,
			createdAt: at,
			updatedAt: at,
		});
		user = await db.select().from(users).where(eq(users.id, id)).get();
		if (!user) throw new Error("seed seller was not created");
	} else if (!user.emailVerified || user.ageAttested !== "18+" || user.bannedAt !== null) {
		await db
			.update(users)
			.set({
				emailVerified: true,
				ageAttested: "18+",
				ageAttestedAt: user.ageAttested === "18+" ? user.ageAttestedAt : at,
				bannedAt: null,
				bannedReason: null,
				bannedBy: null,
				updatedAt: at,
			})
			.where(eq(users.id, user.id));
	}
	// Seller Pro: no free caps on items or sales scheduled at once.
	await db
		.insert(subscriptions)
		.values({
			userId: user.id,
			planId: "seller_pro",
			status: "granted",
			currentPeriodEnd: null,
			createdAt: now,
			updatedAt: now,
		})
		.onConflictDoUpdate({
			target: [subscriptions.userId, subscriptions.planId],
			set: { status: "granted", currentPeriodEnd: null, updatedAt: now },
		});
	return user.id;
}

const randomSuffix = () => uuidv7().slice(-6);

async function seedSlot(deps: SeedDeps, sellerId: string, slot: SeedSlot): Promise<SlotReport> {
	const { db } = deps;
	const now = deps.now();
	const prefix = `seed-${slot.slot}-`;
	const current = await db
		.select({ slug: sales.slug, status: sales.status })
		.from(sales)
		.where(
			and(
				eq(sales.sellerId, sellerId),
				sql`${sales.slug} LIKE ${`${prefix}%`}`,
				eq(sales.status, slot.wants),
				gt(sales.closesAt, now + MIN_REMAINING),
			),
		)
		.get();
	if (current) return { slot: slot.slot, action: "kept", slug: current.slug, status: current.status };

	// Drafts left by an earlier run that failed part-way.
	const leftovers = await db
		.select({ id: sales.id })
		.from(sales)
		.where(
			and(eq(sales.sellerId, sellerId), sql`${sales.slug} LIKE ${`${prefix}%`}`, eq(sales.status, "draft")),
		)
		.all();
	for (const draft of leftovers) await deleteDraft(db, sellerId, draft.id, now);

	// Artwork first: without every photo the engine would refuse to publish.
	let art: Map<string, Png>;
	try {
		art = new Map(
			await Promise.all(
				slot.cards.map(async (card) => [card.key, readPng(await deps.fetchArt(artUrl(card.key)))] as const),
			),
		);
	} catch (error) {
		return { slot: slot.slot, action: "failed", message: `artwork: ${messageOf(error)}` };
	}

	const seller = { id: sellerId, tier: "pro" as const };
	const slug = `${prefix}${(deps.random ?? randomSuffix)()}`;
	const draft = await createDraft(
		db,
		seller,
		{ title: slot.title, descriptionMd: slot.description, visibility: slot.visibility },
		now,
		slug,
	);
	if (!draft.ok) return { slot: slot.slot, action: "failed", message: draft.error.message };
	const saleId = draft.value.id;
	const written: string[] = [];
	try {
		for (const card of slot.cards) {
			const item = await addItem(
				db,
				seller,
				saleId,
				{
					title: card.name,
					priceCents: card.priceCents,
					quantity: card.quantity,
					// Every copy is claimable by one buyer, so staging shows "claim all" (D12).
					perBuyerLimit: card.quantity,
					gameId: "yugioh",
					kind: "single",
					condition: card.condition,
					attributes: { language: "en", cardType: card.typeLine },
				},
				now,
			);
			if (!item.ok) throw new Error(item.error.message);
			written.push(await putApprovedPhoto(deps, sellerId, saleId, item.value.id, art.get(card.key)!, now));
		}
		const timestampId = uuidv7();
		written.push(
			await putApprovedPhoto(deps, sellerId, saleId, null, art.get(slot.cards[0]!.key)!, now, timestampId),
		);
		await db.update(sales).set({ timestampImageId: timestampId, updatedAt: now }).where(eq(sales.id, saleId));

		const liveAt = slot.liveIn === null ? null : now + slot.liveIn;
		const published = await deps.engine.publish({
			saleId,
			sellerId,
			liveAt,
			closesAt: (liveAt ?? now) + slot.runs,
		});
		if (!published.ok) throw new Error(published.error.message);
		return { slot: slot.slot, action: "created", slug, status: published.value.status };
	} catch (error) {
		// Leave nothing half-made: the draft is deleted and its photos removed.
		await deleteDraft(db, sellerId, saleId, now);
		if (written.length > 0) await deps.store.delete(written);
		return { slot: slot.slot, action: "failed", message: messageOf(error) };
	}
}

/**
 * Closes a slot's other open sales, so staging lists one sale per slot: a scheduled sale goes
 * live after 3 days and would otherwise stay up for a week beside its replacement. One that
 * can't be closed is left for the next run.
 *
 * @spec STAGING-seed-sales
 */
async function closeSuperseded(deps: SeedDeps, sellerId: string, slot: SeedSlot, keep: string) {
	const others = await deps.db
		.select({ id: sales.id, status: sales.status })
		.from(sales)
		.where(
			and(
				eq(sales.sellerId, sellerId),
				sql`${sales.slug} LIKE ${`seed-${slot.slot}-%`}`,
				ne(sales.slug, keep),
				inList(sales.status, ["live", "scheduled"]),
			),
		)
		.all();
	for (const sale of others) {
		if (sale.status === "live") {
			await deps.engine.close({ saleId: sale.id, sellerId });
			continue;
		}
		// Back to a draft, which can be deleted.
		const unpublished = await deps.engine.unpublish({ saleId: sale.id, sellerId });
		if (unpublished.ok) await deleteDraft(deps.db, sellerId, sale.id, deps.now());
	}
}

/** Writes the artwork to R2 and records it as an approved photo. Returns the R2 key. */
async function putApprovedPhoto(
	deps: SeedDeps,
	sellerId: string,
	saleId: string,
	itemId: string | null,
	png: Png,
	now: Millis,
	id: string = uuidv7(),
): Promise<string> {
	const r2Key = itemId ? `sales/${saleId}/items/${itemId}/${id}.png` : `sales/${saleId}/timestamp/${id}.png`;
	await deps.store.put(r2Key, png.bytes, { httpMetadata: { contentType: "image/png" } });
	await deps.db.insert(itemImages).values({
		id,
		saleId,
		itemId,
		sellerId,
		r2Key,
		contentType: "image/png",
		bytes: png.bytes.byteLength,
		width: png.width,
		height: png.height,
		status: "approved",
		verifiedAt: now,
		createdAt: now,
	});
	return r2Key;
}

interface Png {
	readonly bytes: Uint8Array;
	readonly width: number;
	readonly height: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** The same limit as seller uploads. */
const MAX_ART_BYTES = 5 * 1024 * 1024;

/** Checks the bytes are a PNG of a sane size and reads its dimensions from the IHDR chunk. */
export function readPng(bytes: Uint8Array): Png {
	if (bytes.byteLength > MAX_ART_BYTES) throw new Error("artwork is larger than 5 MB");
	if (bytes.byteLength < 24 || PNG_SIGNATURE.some((b, i) => bytes[i] !== b))
		throw new Error("artwork is not a PNG");
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") throw new Error("artwork is not a PNG");
	const width = view.getUint32(16);
	const height = view.getUint32(20);
	if (width === 0 || height === 0 || width > 4000 || height > 4000)
		throw new Error("artwork has odd dimensions");
	return { bytes, width, height };
}

/** Fetches artwork over HTTPS from the card server only. */
export function httpArtFetcher(fetcher: typeof fetch = fetch): ArtFetcher {
	return async (url) => {
		if (!url.startsWith("https://ygo.alexgravely.dev/art/")) throw new Error("unexpected artwork URL");
		const response = await fetcher(url, {
			headers: { accept: "image/png" },
			signal: AbortSignal.timeout(10_000),
		});
		if (!response.ok) throw new Error(`artwork answered ${response.status}`);
		return new Uint8Array(await response.arrayBuffer());
	};
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
