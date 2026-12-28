import {
	DISCORD_EVENTS,
	ok,
	parseDiscordEvents,
	parseWebhookUrl,
	reject,
	type DiscordEvent,
	type Millis,
	type Rejection,
	type Result,
} from "@claimsale/core";
import { and, eq, inArray, type Db } from "@claimsale/db";
import { discordWebhooks } from "@claimsale/db/messaging";
import { sales } from "@claimsale/db/schema";
import type { DiscordTestResult } from "@claimsale/engine";
import { Effect } from "effect";
import type { Seller } from "./sales.ts";

/**
 * A Pro seller's Discord webhook and which of their sales post to it (D19). The engine sends
 * the posts. The token is write-only here: pages learn only that one is set.
 */

export interface DiscordSettings {
	/** The last digits of the webhook's ID, to tell one from another. */
	readonly hint: string;
	readonly events: readonly DiscordEvent[];
	/** Discord refused it at this time; nothing is posted until it's replaced or a test works. */
	readonly brokenAt: Millis | null;
}

/** @spec DISCORD-webhook-url — the token never leaves the server. */
export async function discordSettings(db: Db, sellerId: string): Promise<DiscordSettings | null> {
	const row = await db
		.select({
			webhookId: discordWebhooks.webhookId,
			events: discordWebhooks.events,
			brokenAt: discordWebhooks.brokenAt,
		})
		.from(discordWebhooks)
		.where(eq(discordWebhooks.sellerId, sellerId))
		.get();
	if (!row) return null;
	return { hint: row.webhookId.slice(-4), events: parseDiscordEvents(row.events), brokenAt: row.brokenAt };
}

type DiscordRejection = Rejection<"pro_only" | "invalid_webhook" | "no_events" | "not_found">;

/**
 * Saves the webhook and which events post. An empty `url` keeps the webhook already saved.
 *
 * @spec DISCORD-pro
 */
export async function saveDiscord(
	db: Db,
	seller: Seller,
	input: { url: string; events: readonly string[] },
	now: Millis,
): Promise<Result<true, DiscordRejection>> {
	if (seller.tier !== "pro") return reject("pro_only", "Discord posts are part of Seller Pro");
	const events = DISCORD_EVENTS.filter((e) => input.events.includes(e));
	if (events.length === 0) return reject("no_events", "Pick at least one thing to post");
	const parsed = parseWebhookUrl(input.url);
	if (!parsed.ok) {
		if (input.url.trim() !== "") return parsed;
		const updated = await db
			.update(discordWebhooks)
			.set({ events, updatedAt: now })
			.where(eq(discordWebhooks.sellerId, seller.id))
			.returning({ id: discordWebhooks.sellerId })
			.all();
		return updated.length > 0 ? ok(true) : parsed;
	}
	const values = { ...parsed.value, events, brokenAt: null, updatedAt: now };
	await db
		.insert(discordWebhooks)
		.values({ sellerId: seller.id, ...values })
		.onConflictDoUpdate({ target: discordWebhooks.sellerId, set: values });
	return ok(true);
}

export async function removeDiscord(db: Db, sellerId: string): Promise<void> {
	await db.delete(discordWebhooks).where(eq(discordWebhooks.sellerId, sellerId));
}

/**
 * Turns posting on or off for one sale. Off is always allowed.
 *
 * @spec DISCORD-per-sale
 */
export async function setSalePosts(
	db: Db,
	seller: Seller,
	saleId: string,
	on: boolean,
): Promise<Result<true, DiscordRejection>> {
	if (on && seller.tier !== "pro") return reject("pro_only", "Discord posts are part of Seller Pro");
	if (on && !(await discordSettings(db, seller.id)))
		return reject("not_found", "Connect your Discord channel first");
	const updated = await db
		.update(sales)
		.set({ discordPosts: on })
		.where(
			and(
				eq(sales.id, saleId),
				eq(sales.sellerId, seller.id),
				inArray(sales.status, ["draft", "scheduled", "live"]),
			),
		)
		.returning({ id: sales.id })
		.all();
	return updated.length > 0 ? ok(true) : reject("not_found", "This sale has closed");
}

export interface DiscordRpc {
	testDiscord(input: {
		sellerId: string;
	}): Promise<
		| { readonly ok: true; readonly value: DiscordTestResult }
		| { readonly ok: false; readonly error: { readonly name: string; readonly message: string } }
	>;
}

/** Asks the engine for a test post; an engine that can't be reached counts as "failed". */
export const testDiscordPost = (engine: DiscordRpc, sellerId: string) =>
	Effect.promise(async (): Promise<DiscordTestResult> => {
		try {
			const result = await engine.testDiscord({ sellerId });
			return result.ok ? result.value : "failed";
		} catch {
			return "failed";
		}
	});
