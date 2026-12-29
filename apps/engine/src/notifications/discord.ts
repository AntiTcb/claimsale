import {
	DISCORD_ITEMS_PER_MESSAGE,
	discordMessage,
	discordPostsForSaleEvents,
	discordPostStands,
	parseDiscordEvents,
	type DiscordEvent,
	type DiscordMessage,
	type SaleEventContext,
} from "@claimsale/core";
import { Clock, Effect, Schema } from "effect";
import { PRO_SQL } from "../sale/store.ts";
import type { NotifyDeps } from "./index.ts";
import { d1 } from "./store.ts";

/**
 * Posts a sale's news to its Pro seller's Discord webhook (D19). The queue consumer records one
 * row per post, then a `discord_deliver` message sends what is due, so a Discord outage never
 * holds up notifications or email. Webhook tokens are never logged.
 */

/** Fixed: a seller's input only ever fills in the ID and the token (DISCORD-webhook-url). */
const DISCORD_API = "https://discord.com/api/v10";
const TIMEOUT = 10_000;
export const MAX_DISCORD_ATTEMPTS = 5;
const RETRY_BASE = 60_000;
/** A queue message can be delayed by at most 12 hours. */
const MAX_DELAY = 12 * 3_600_000;

interface Webhook {
	readonly seller_id: string;
	readonly webhook_id: string;
	readonly token: string;
	readonly events: string;
}

/**
 * The webhook a sale posts to: its seller has Pro now, the webhook works, and the sale opted in.
 *
 * @spec DISCORD-pro
 * @spec DISCORD-per-sale
 */
const webhookFor = (db: D1Database, saleId: string, now: number) =>
	d1("discord webhook", () =>
		db
			.prepare(
				`SELECT w.seller_id, w.webhook_id, w.token, w.events
				FROM sales s JOIN discord_webhooks w ON w.seller_id = s.seller_id
				WHERE s.id = ?1 AND s.discord_posts = 1 AND w.broken_at IS NULL
				AND ${PRO_SQL("s.seller_id", "seller", "?2")}`,
			)
			.bind(saleId, now)
			.first<Webhook>(),
	);

const choicesOf = (webhook: Webhook) => {
	try {
		return parseDiscordEvents(JSON.parse(webhook.events));
	} catch {
		return [];
	}
};

const queueDelivery = (deps: NotifyDeps, saleId: string, delay = 0) =>
	Effect.tryPromise(() =>
		deps.queue.send(
			{ kind: "discord_deliver", sale_id: saleId },
			{ contentType: "json", delaySeconds: Math.ceil(Math.min(delay, MAX_DELAY) / 1000) },
		),
	);

/**
 * Records the posts a batch of sale events asks for and queues their delivery.
 *
 * @spec DISCORD-delivery — one row per event, so a redelivered batch posts nothing twice.
 */
export const queueDiscordPosts = (deps: NotifyDeps, events: readonly unknown[], context: SaleEventContext) =>
	Effect.gen(function* () {
		const posts = discordPostsForSaleEvents(events, context);
		if (posts.length === 0) return;
		const now = yield* Clock.currentTimeMillis;
		const webhook = yield* webhookFor(deps.db, context.sale.id, now);
		if (!webhook) return;
		const wanted = new Set(choicesOf(webhook));
		const rows = posts.filter((p) => wanted.has(p.event));
		if (rows.length === 0) return;
		yield* d1("record discord posts", () =>
			deps.db
				.prepare(
					`INSERT OR IGNORE INTO discord_posts (key, sale_id, item_id, event, status, attempts, due_at, created_at)
					SELECT value->>'key', ?1, value->>'itemId', value->>'event', 'pending', 0, ?2, ?2 FROM json_each(?3)`,
				)
				.bind(context.sale.id, now, JSON.stringify(rows))
				.run(),
		);
		yield* queueDelivery(deps, context.sale.id);
	});

type Answer =
	| { readonly kind: "sent" }
	/** Discord no longer knows the webhook, or refuses its token. */
	| { readonly kind: "gone" }
	/** Discord won't take this message; the same one again won't either. */
	| { readonly kind: "refused"; readonly status: number }
	| { readonly kind: "later"; readonly after: number; readonly status: number | null };

const post = (webhook: Pick<Webhook, "webhook_id" | "token">, message: DiscordMessage) =>
	Effect.promise(async (): Promise<Answer> => {
		let response: Response;
		try {
			response = await fetch(`${DISCORD_API}/webhooks/${webhook.webhook_id}/${webhook.token}?wait=true`, {
				method: "POST",
				headers: { "content-type": "application/json", "user-agent": "ClaimSale (https://claimsale.net, 1)" },
				body: JSON.stringify(message),
				redirect: "manual",
				signal: AbortSignal.timeout(TIMEOUT),
			});
		} catch {
			// The error can quote the address, which holds the token, so it isn't kept.
			return { kind: "later", after: 0, status: null };
		}
		await response.body?.cancel();
		const { status } = response;
		if (response.ok) return { kind: "sent" };
		if (status === 401 || status === 403 || status === 404) return { kind: "gone" };
		if (status === 429 || status >= 500) {
			const seconds = Number(response.headers.get("retry-after"));
			return { kind: "later", after: Number.isFinite(seconds) ? seconds * 1000 : 0, status };
		}
		return { kind: "refused", status };
	});

const markBroken = (db: D1Database, webhook: Webhook, now: number) =>
	d1("mark webhook broken", () =>
		db
			// Only the webhook that failed: the seller may have saved another meanwhile.
			.prepare(
				"UPDATE discord_webhooks SET broken_at = ?3 WHERE seller_id = ?1 AND webhook_id = ?2 AND token = ?4",
			)
			.bind(webhook.seller_id, webhook.webhook_id, now, webhook.token)
			.run(),
	);

interface ClaimedPost {
	readonly key: string;
	readonly event: DiscordEvent;
	readonly item_id: string | null;
	readonly attempts: number;
}

const loadSale = (db: D1Database, saleId: string, itemIds: readonly string[]) =>
	d1("discord sale", async () => {
		const [sale, items] = await Promise.all([
			db
				.prepare(
					`SELECT s.title, s.slug, s.visibility, s.status, s.live_at AS liveAt, s.closes_at AS closesAt,
						(SELECT count(*) FROM items i WHERE i.sale_id = s.id AND i.withdrawn_at IS NULL) AS itemCount,
						(SELECT count(*) FROM items i WHERE i.sale_id = s.id AND i.withdrawn_at IS NULL AND i.units_won > 0) AS itemsSold
					FROM sales s WHERE s.id = ?1`,
				)
				.bind(saleId)
				.first<{
					title: string;
					slug: string;
					visibility: string;
					status: string;
					liveAt: number | null;
					closesAt: number | null;
					itemCount: number;
					itemsSold: number;
				}>(),
			db
				.prepare(
					"SELECT title FROM items WHERE id IN (SELECT value FROM json_each(?1)) ORDER BY sort_order, id",
				)
				.bind(JSON.stringify(itemIds))
				.all<{ title: string }>(),
		]);
		return sale ? { ...sale, soldTitles: items.results.map((i) => i.title) } : null;
	});

const settle = (
	db: D1Database,
	keys: readonly string[],
	status: "skipped" | "failed" | "pending",
	dueAt = 0,
) =>
	d1("settle discord posts", async () => {
		if (keys.length === 0) return;
		await db
			.prepare(
				`UPDATE discord_posts SET status = ?2, due_at = ?3 WHERE key IN (SELECT value FROM json_each(?1))`,
			)
			.bind(JSON.stringify(keys), status, dueAt)
			.run();
	});

/**
 * Sends a sale's due posts as one message. Rows are claimed first, so the queue and the cron
 * never both send one; a failure puts them back with a later due time, a few times at most.
 *
 * @spec DISCORD-delivery
 */
export const deliverDiscord = (deps: NotifyDeps, saleId: string) =>
	Effect.gen(function* () {
		const now = yield* Clock.currentTimeMillis;
		const claimed = yield* d1("claim discord posts", async () => {
			const { results } = await deps.db
				.prepare(
					`UPDATE discord_posts SET status = 'sent', attempts = attempts + 1 WHERE key IN (
						SELECT key FROM discord_posts WHERE sale_id = ?1 AND status = 'pending' AND due_at <= ?2
						ORDER BY created_at, key LIMIT ?3
					) RETURNING key, event, item_id, attempts`,
				)
				.bind(saleId, now, DISCORD_ITEMS_PER_MESSAGE)
				.all<ClaimedPost>();
			return results;
		});
		if (claimed.length === 0) return;
		const webhook = yield* webhookFor(deps.db, saleId, now);
		const itemIds = claimed.flatMap((p) => (p.item_id === null ? [] : [p.item_id]));
		const sale = yield* loadSale(deps.db, saleId, itemIds);
		const standing = claimed.filter((p) => webhook && sale && discordPostStands(p.event, sale.status));
		const keys = standing.map((p) => p.key);
		yield* settle(
			deps.db,
			claimed.map((p) => p.key).filter((k) => !keys.includes(k)),
			"skipped",
		);
		if (!webhook || !sale || standing.length === 0) return;
		const message = discordMessage(
			{ ...sale, url: `${deps.siteUrl}/s/${sale.slug}` },
			{
				events: standing.map((p) => p.event),
				soldTitles: standing.some((p) => p.event === "item_sold") ? sale.soldTitles : [],
			},
		);
		// A sale made private since: its items aren't posted, so there may be nothing to say.
		const answer: Answer = message.embeds.length === 0 ? { kind: "sent" } : yield* post(webhook, message);
		switch (answer.kind) {
			case "sent":
				// A full message: there may be more.
				if (claimed.length === DISCORD_ITEMS_PER_MESSAGE) yield* queueDelivery(deps, saleId, 2000);
				break;
			case "gone":
				yield* markBroken(deps.db, webhook, now);
				yield* settle(deps.db, keys, "failed");
				break;
			case "refused":
				yield* settle(deps.db, keys, "failed");
				break;
			case "later": {
				const attempts = Math.max(...standing.map((p) => p.attempts));
				if (attempts >= MAX_DISCORD_ATTEMPTS) {
					yield* settle(deps.db, keys, "failed");
					break;
				}
				const delay = Math.min(Math.max(answer.after, RETRY_BASE * 2 ** (attempts - 1)), MAX_DELAY);
				yield* settle(deps.db, keys, "pending", now + delay);
				yield* queueDelivery(deps, saleId, delay);
				break;
			}
			default:
				break;
		}
		const log = answer.kind === "sent" ? Effect.logInfo : Effect.logWarning;
		yield* log("discord delivery").pipe(
			Effect.annotateLogs({
				sale_id: saleId,
				outcome: answer.kind,
				posts: keys.length,
				...("status" in answer && { status: answer.status }),
			}),
		);
	});

/** Cron backstop: sales with overdue posts whose queue message was lost. */
export const sweepDiscord = (deps: NotifyDeps) =>
	Effect.gen(function* () {
		const now = yield* Clock.currentTimeMillis;
		const due = yield* d1("due discord posts", async () => {
			const { results } = await deps.db
				.prepare(
					"SELECT DISTINCT sale_id FROM discord_posts WHERE status = 'pending' AND due_at <= ?1 LIMIT 20",
				)
				.bind(now)
				.all<{ sale_id: string }>();
			return results.map((r) => r.sale_id);
		});
		for (const saleId of due) yield* deliverDiscord(deps, saleId);
	});

export const DiscordTestInput = Schema.Struct({
	sellerId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
});
export type DiscordTestInput = typeof DiscordTestInput.Type;
/** `gone`: Discord doesn't know the webhook. `failed`: Discord didn't answer; try again. */
export type DiscordTestResult = "sent" | "gone" | "failed" | "not_set";

/** The seller asks for a test post; it also mends a webhook marked broken, if it works again. */
export const testDiscord = (deps: NotifyDeps, input: unknown) =>
	Effect.gen(function* () {
		const { sellerId } = yield* Schema.decodeUnknownEffect(DiscordTestInput)(input);
		const now = yield* Clock.currentTimeMillis;
		const webhook = yield* d1("discord webhook", () =>
			deps.db
				.prepare(
					`SELECT seller_id, webhook_id, token, events FROM discord_webhooks
					WHERE seller_id = ?1 AND ${PRO_SQL("?1", "seller", "?2")}`,
				)
				.bind(sellerId, now)
				.first<Webhook>(),
		);
		if (!webhook) return "not_set" satisfies DiscordTestResult;
		const answer = yield* post(webhook, {
			embeds: [
				{
					title: "ClaimSale is connected",
					description: "News about the sales you choose will show up here.",
				},
			],
			allowed_mentions: { parse: [] },
		});
		if (answer.kind === "gone") yield* markBroken(deps.db, webhook, now);
		if (answer.kind === "sent")
			yield* d1("mend webhook", () =>
				deps.db
					.prepare("UPDATE discord_webhooks SET broken_at = NULL WHERE seller_id = ?1")
					.bind(sellerId)
					.run(),
			);
		return (
			answer.kind === "sent" ? "sent" : answer.kind === "gone" ? "gone" : "failed"
		) satisfies DiscordTestResult;
	});
