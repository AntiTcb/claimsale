import { describe, expect, it } from "vitest";
import {
	DISCORD_ITEMS_PER_MESSAGE,
	discordMessage,
	discordPostsForSaleEvents,
	discordPostStands,
	parseDiscordEvents,
	parseWebhookUrl,
} from "./discord.ts";

const ID = "123456789012345678";
const TOKEN = "abcDEF-_1234567890abcDEF";
const context = (visibility = "public") => ({
	sale: { id: "s1", slug: "s", title: "Sale", sellerId: "u", visibility, liveAt: 5 },
	entries: new Map(),
	items: new Map([
		["gone", { title: "Mew", soldOut: true }],
		["left", { title: "Pikachu", soldOut: false }],
	]),
	invoices: new Map(),
});
const sale = {
	title: "Weekend **dump**",
	url: "https://claimsale.test/s/x",
	visibility: "unlisted",
	liveAt: 1_800_000_000_000,
	closesAt: 1_800_100_000_000,
	itemsSold: 3,
	itemCount: 5,
};

describe("the webhook address", () => {
	it.each([
		`https://discord.com/api/webhooks/${ID}/${TOKEN}`,
		` https://discordapp.com/api/v10/webhooks/${ID}/${TOKEN}/ `,
		`https://ptb.discord.com/api/webhooks/${ID}/${TOKEN}?wait=true`,
	])("[DISCORD-webhook-url] reads %s", (url) => {
		expect(parseWebhookUrl(url)).toEqual({ ok: true, value: { webhookId: ID, token: TOKEN } });
	});

	it.each([
		"",
		"not a url",
		`http://discord.com/api/webhooks/${ID}/${TOKEN}`,
		`https://discord.com.evil.test/api/webhooks/${ID}/${TOKEN}`,
		`https://evil.test/api/webhooks/${ID}/${TOKEN}`,
		`https://discord.com@evil.test/api/webhooks/${ID}/${TOKEN}`,
		`https://user@discord.com/api/webhooks/${ID}/${TOKEN}`,
		`https://discord.com:8443/api/webhooks/${ID}/${TOKEN}`,
		`https://discord.com/api/webhooks/${ID}/../../users/@me`,
		`https://discord.com/api/webhooks/${ID}`,
		"http://169.254.169.254/latest/meta-data",
	])("[DISCORD-webhook-url] refuses %s", (url) => {
		expect(parseWebhookUrl(url).ok).toBe(false);
	});
});

describe("what is posted", () => {
	it("[DISCORD-events] maps publishing, go-live, close and sold-out items, once each", () => {
		const posts = discordPostsForSaleEvents(
			[
				{ type: "sale_scheduled", liveAt: 5 },
				{ type: "sale_live" },
				{ type: "sale_closed" },
				{ type: "entry_won", itemId: "gone", buyerId: "secret" },
				{ type: "entry_won", itemId: "gone", buyerId: "secret" },
				{ type: "entry_won", itemId: "left" },
				{ type: "entry_placed", itemId: "gone" },
				null,
			],
			context(),
		);
		expect(posts.map((p) => p.key)).toEqual(["scheduled:s1:5", "live:s1", "closed:s1", "sold:gone"]);
	});

	it("[DISCORD-events] a private sale's items are never posted", () => {
		expect(
			discordPostsForSaleEvents(
				[{ type: "sale_live" }, { type: "entry_won", itemId: "gone" }],
				context("private"),
			),
		).toEqual([{ key: "live:s1", event: "live", itemId: null }]);
	});

	it("[DISCORD-events] drops news that is no longer true", () => {
		expect(discordPostStands("scheduled", "draft")).toBe(false);
		expect(discordPostStands("scheduled", "live")).toBe(false);
		expect(discordPostStands("live", "live")).toBe(true);
		expect(discordPostStands("live", "closed")).toBe(false);
		expect(discordPostStands("closed", "closed")).toBe(true);
		expect(discordPostStands("item_sold", "closed")).toBe(true);
	});

	it("reads stored choices, ignoring unknown ones", () => {
		expect(parseDiscordEvents(["item_sold", "live", "nope"])).toEqual(["live", "item_sold"]);
		expect(parseDiscordEvents("live")).toEqual([]);
	});
});

describe("the message", () => {
	it("[DISCORD-events] escapes seller text, pings nobody and links the sale", () => {
		const message = discordMessage(sale, {
			events: ["live"],
			soldTitles: ["@everyone [x](http://evil.test)"],
		});
		expect(message.allowed_mentions).toEqual({ parse: [] });
		expect(message.embeds[0]).toEqual({
			title: "Live now: Weekend \\*\\*dump\\*\\*",
			url: sale.url,
			description: "Claims are open until <t:1800100000:F>.",
		});
		expect(message.embeds[1]!.description).toContain("• \\@everyone \\[x\\]\\(http://evil.test\\)");
	});

	it("[DISCORD-events] a private sale shows its title and link only", () => {
		expect(
			discordMessage({ ...sale, visibility: "private" }, { events: ["closed"], soldTitles: ["Mew"] }).embeds,
		).toEqual([{ title: "Sale closed: Weekend \\*\\*dump\\*\\*", url: sale.url }]);
	});

	it("stays within Discord's embed limits", () => {
		const nasty = "*".repeat(400);
		const { embeds } = discordMessage(
			{ ...sale, title: nasty },
			{ events: ["live"], soldTitles: Array.from({ length: DISCORD_ITEMS_PER_MESSAGE }, () => nasty) },
		);
		for (const e of embeds) {
			expect(e.title.length).toBeLessThanOrEqual(256);
			expect((e.description ?? "").length).toBeLessThanOrEqual(4096);
		}
		const total = embeds.reduce((n, e) => n + e.title.length + (e.description ?? "").length, 0);
		expect(total).toBeLessThanOrEqual(6000);
	});
});
