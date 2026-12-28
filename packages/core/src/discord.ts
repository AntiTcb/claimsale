import { ok, reject, type Rejection, type Result } from "./common.ts";
import type { SaleEventContext } from "./notifications.ts";

/**
 * A Pro seller's Discord webhook (PLAN §4 Phase 2, D19): which posts a sale's committed events
 * ask for, and what they say. Pure; the engine's queue consumer sends them.
 */

export const DISCORD_EVENTS = ["scheduled", "live", "closed", "item_sold"] as const;
export type DiscordEvent = (typeof DISCORD_EVENTS)[number];

export const DISCORD_EVENT_LABELS: Readonly<Record<DiscordEvent, string>> = {
	scheduled: "A sale is scheduled",
	live: "A sale goes live",
	closed: "A sale closes, with how many items sold",
	item_sold: "An item sells out (busy in a big sale)",
};

export function parseDiscordEvents(stored: unknown): DiscordEvent[] {
	return Array.isArray(stored) ? DISCORD_EVENTS.filter((e) => stored.includes(e)) : [];
}

const WEBHOOK_URL =
	/^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api(?:\/v\d{1,2})?\/webhooks\/(\d{15,22})\/([\w-]{20,200})\/?(?:\?.*)?$/;

/**
 * Reads a webhook address as Discord shows it. Only its ID and token are kept: the engine builds
 * the address itself, so a seller's text can never choose where we connect.
 *
 * @spec DISCORD-webhook-url
 */
export function parseWebhookUrl(
	text: string,
): Result<{ webhookId: string; token: string }, Rejection<"invalid_webhook">> {
	const match = WEBHOOK_URL.exec(text.trim());
	return match
		? ok({ webhookId: match[1]!, token: match[2]! })
		: reject(
				"invalid_webhook",
				"Paste the webhook URL from Discord. It starts with https://discord.com/api/webhooks/",
			);
}

/** Discord shows `<t:…:F>` in each reader's own time zone. */
const at = (ms: number) => `<t:${Math.floor(ms / 1000)}:F>`;

/** One thing to post. `key` makes it happen once, however often its event is delivered. */
export interface DiscordPost {
	readonly key: string;
	readonly event: DiscordEvent;
	readonly itemId: string | null;
}

/**
 * The posts a committed batch of a sale's events asks for.
 *
 * @spec DISCORD-events — a private sale never posts its items (they stay behind its password).
 */
export function discordPostsForSaleEvents(
	events: readonly unknown[],
	context: SaleEventContext,
): DiscordPost[] {
	const { sale } = context;
	const posts = new Map<string, DiscordPost>();
	const add = (key: string, event: DiscordEvent, itemId: string | null = null) =>
		posts.set(key, { key, event, itemId });
	for (const raw of events) {
		if (typeof raw !== "object" || raw === null) continue;
		const e: Record<string, unknown> = { ...raw };
		if (e["type"] === "sale_scheduled")
			// Scheduled again for another time is news; the same time again isn't.
			add(`scheduled:${sale.id}:${String(e["liveAt"])}`, "scheduled");
		if (e["type"] === "sale_live") add(`live:${sale.id}`, "live");
		if (e["type"] === "sale_closed") add(`closed:${sale.id}`, "closed");
		if (e["type"] === "entry_won" && typeof e["itemId"] === "string" && sale.visibility !== "private") {
			if (context.items.get(e["itemId"])?.soldOut) add(`sold:${e["itemId"]}`, "item_sold", e["itemId"]);
		}
	}
	return [...posts.values()];
}

/** Whether a post still says something true when it is finally sent (it may have been retried). */
export function discordPostStands(event: DiscordEvent, saleStatus: string): boolean {
	switch (event) {
		case "scheduled":
			return saleStatus === "scheduled";
		case "live":
			return saleStatus === "live";
		case "closed":
			return saleStatus === "closed" || saleStatus === "archived";
		case "item_sold":
			return saleStatus === "live" || saleStatus === "closed" || saleStatus === "archived";
		default:
			return false;
	}
}

/** Items named by one message; more go in the next one (Discord's 4096-character description). */
export const DISCORD_ITEMS_PER_MESSAGE = 20;

export interface DiscordMessage {
	readonly embeds: ReadonlyArray<{
		readonly title: string;
		readonly description?: string;
		readonly url?: string;
	}>;
	readonly allowed_mentions: { readonly parse: readonly [] };
}

/** Seller text as plain text: Discord's markdown is escaped, and it is cut to fit an embed. */
const plain = (text: string) =>
	(text.length > 90 ? `${text.slice(0, 89)}…` : text)
		.replaceAll(/\s+/g, " ")
		.replaceAll(/[\\*_~`|<>[\]()#@]/g, "\\$&");

/**
 * The webhook message for a sale's pending posts.
 *
 * @spec DISCORD-events — never names a buyer or an amount, never pings anyone; a private sale's
 * posts carry its title and link only.
 */
export function discordMessage(
	sale: {
		readonly title: string;
		readonly url: string;
		readonly visibility: string;
		readonly liveAt: number | null;
		readonly closesAt: number | null;
		readonly itemsSold: number;
		readonly itemCount: number;
	},
	posts: { readonly events: readonly DiscordEvent[]; readonly soldTitles: readonly string[] },
): DiscordMessage {
	const title = plain(sale.title);
	const open = sale.visibility !== "private";
	const embeds: Array<DiscordMessage["embeds"][number]> = [];
	const add = (heading: string, description: string | null) =>
		embeds.push({
			title: `${heading}: ${title}`,
			url: sale.url,
			...(open && description && { description }),
		});
	if (posts.events.includes("scheduled"))
		add("New sale", sale.liveAt === null ? null : `Claims open ${at(sale.liveAt)}. Preview the items now.`);
	if (posts.events.includes("live"))
		add("Live now", sale.closesAt === null ? null : `Claims are open until ${at(sale.closesAt)}.`);
	if (posts.events.includes("closed"))
		add(
			"Sale closed",
			`${sale.itemsSold} of ${sale.itemCount} ${sale.itemCount === 1 ? "item" : "items"} sold.`,
		);
	if (open && posts.soldTitles.length > 0) {
		// No `url` here: Discord shows only the first embed of each address.
		embeds.push({
			title: `Sold in ${title}`,
			description: [
				...posts.soldTitles.map((t) => `• ${plain(t)}`),
				"",
				`[See what's left](${sale.url})`,
			].join("\n"),
		});
	}
	return { embeds, allowed_mentions: { parse: [] } };
}
