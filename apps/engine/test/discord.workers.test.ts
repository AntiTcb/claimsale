/**
 * Discord posts (D19) against real D1: a sale's events → rows → one webhook call, with
 * Discord replaced at `fetch` (success, rate limit, outage, timeout, refused webhook).
 */
import { Effect, Layer } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Mailer } from "../src/mailer.ts";
import { deliverDiscord, MAX_DISCORD_ATTEMPTS, sweepDiscord } from "../src/notifications/discord.ts";
import {
	handleSaleEvents,
	testDiscord,
	type NotifyDeps,
	type SaleEventsMessage,
} from "../src/notifications/index.ts";
import { addUser, claim, db, engine, makeSale, uid, value, type SaleSetup } from "./sale-fixtures.ts";

const WEBHOOK = "123456789012345678";
const TOKEN = "test-token-never-real-000";
const URL = `https://discord.com/api/v10/webhooks/${WEBHOOK}/${TOKEN}?wait=true`;

interface Call {
	readonly url: string;
	readonly body: { embeds: Array<{ title: string; description?: string; url?: string }> };
}
let calls: Call[] = [];
let answer: () => Response = () => Response.json({ id: "1" });
let fetchSpy: ReturnType<typeof vi.spyOn>;
const logged: string[] = [];
let quiet: ReturnType<typeof vi.spyOn>[] = [];

beforeEach(() => {
	calls = [];
	logged.length = 0;
	answer = () => Response.json({ id: "1" });
	fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const request = new Request(input, init);
		calls.push({ url: request.url, body: await request.json() });
		return answer();
	});
	quiet = (["log", "warn"] as const).map((level) =>
		vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
			logged.push(args.map(String).join(" "));
		}),
	);
});
afterEach(() => {
	fetchSpy.mockRestore();
	for (const spy of quiet) spy.mockRestore();
});

const NoMail = Layer.succeed(Mailer, { send: () => Effect.succeed({ messageId: "m" }) });

const run = <A, E>(program: Effect.Effect<A, E, Mailer>) =>
	Effect.runPromise(program.pipe(Effect.provide(NoMail)));
const won = (s: SaleSetup) => [{ type: "entry_won", itemId: s.itemIds[0], buyerId: "b", amountCents: 1 }];

function setup() {
	const queued: Array<{ body: unknown; delaySeconds: number | undefined }> = [];
	const queue = {
		send: async (body: unknown, options?: QueueSendOptions) => {
			queued.push({ body, delaySeconds: options?.delaySeconds });
		},
		sendBatch: async () => undefined,
	} as unknown as NotifyDeps["queue"];
	const deps: NotifyDeps = { db, queue, siteUrl: "https://claimsale.test" };
	return { deps, queued };
}

async function connectedSale(
	options: { pro?: boolean; on?: boolean; events?: string[]; visibility?: string; items?: string[] } = {},
): Promise<SaleSetup> {
	const sale = await makeSale({
		sellerPro: options.pro ?? true,
		items: (options.items ?? ["Mew", "Pikachu"]).map((title) => ({ title })),
	});
	await db
		.prepare(
			"INSERT INTO discord_webhooks (seller_id, webhook_id, token, events, updated_at) VALUES (?1, ?2, ?3, ?4, 1)",
		)
		.bind(
			sale.sellerId,
			WEBHOOK,
			TOKEN,
			JSON.stringify(options.events ?? ["scheduled", "live", "closed", "item_sold"]),
		)
		.run();
	await db
		.prepare("UPDATE sales SET discord_posts = ?2, visibility = ?3 WHERE id = ?1")
		.bind(sale.saleId, options.on === false ? 0 : 1, options.visibility ?? "public")
		.run();
	return sale;
}

const events = (sale: SaleSetup, list: unknown[]): SaleEventsMessage => ({
	kind: "sale_events",
	sale_id: sale.saleId,
	events: list,
});
const LIVE = [{ type: "sale_live" }];

async function postsOf(sale: SaleSetup) {
	const { results } = await db
		.prepare("SELECT event, status, attempts, due_at FROM discord_posts WHERE sale_id = ?1 ORDER BY key")
		.bind(sale.saleId)
		.all<{ event: string; status: string; attempts: number; due_at: number }>();
	return results;
}
const makeDue = (sale: SaleSetup) =>
	db.prepare("UPDATE discord_posts SET due_at = 0 WHERE sale_id = ?1").bind(sale.saleId).run();

describe("Discord posts", () => {
	it("[DISCORD-delivery] a redelivered go-live posts once, to the seller's webhook", async () => {
		const { deps, queued } = setup();
		const sale = await connectedSale();
		await run(handleSaleEvents(deps, "m1", events(sale, LIVE)));
		await run(handleSaleEvents(deps, "m1", events(sale, LIVE)));
		expect(queued.map((q) => q.body)).toContainEqual({ kind: "discord_deliver", sale_id: sale.saleId });
		await run(deliverDiscord(deps, sale.saleId));
		await run(deliverDiscord(deps, sale.saleId));
		expect(calls).toHaveLength(1);
		expect(calls[0]!.url).toBe(URL);
		expect(calls[0]!.body.embeds[0]).toMatchObject({
			title: "Live now: Test sale",
			url: `https://claimsale.test/s/${sale.saleId}`,
		});
		expect(await postsOf(sale)).toEqual([expect.objectContaining({ event: "live", status: "sent" })]);
		expect(logged.join("\n")).not.toContain(TOKEN);
	});

	it.each([
		["[DISCORD-pro] a seller without Pro", { pro: false }],
		["[DISCORD-per-sale] a sale that isn't turned on", { on: false }],
		["[DISCORD-events] an event the seller didn't pick", { events: ["closed"] }],
	])("%s posts nothing", async (_name, options) => {
		const { deps } = setup();
		const sale = await connectedSale(options);
		await run(handleSaleEvents(deps, "m1", events(sale, LIVE)));
		await run(deliverDiscord(deps, sale.saleId));
		expect(await postsOf(sale)).toEqual([]);
		expect(calls).toEqual([]);
	});

	it("[DISCORD-pro] [DISCORD-events] checks again when sending: Pro lost, or the sale closed meanwhile", async () => {
		const { deps } = setup();
		const lapsed = await connectedSale();
		await run(handleSaleEvents(deps, "m1", events(lapsed, LIVE)));
		await db.prepare("DELETE FROM subscriptions WHERE user_id = ?1").bind(lapsed.sellerId).run();
		await run(deliverDiscord(deps, lapsed.saleId));
		const closed = await connectedSale();
		await run(handleSaleEvents(deps, "m2", events(closed, LIVE)));
		await db.prepare("UPDATE sales SET status = 'closed' WHERE id = ?1").bind(closed.saleId).run();
		await run(deliverDiscord(deps, closed.saleId));
		expect((await postsOf(lapsed)).map((p) => p.status)).toEqual(["skipped"]);
		expect((await postsOf(closed)).map((p) => p.status)).toEqual(["skipped"]);
		expect(calls).toEqual([]);
	});

	it("[DISCORD-events] an item is posted when its last unit goes, with the close, and never for a private sale", async () => {
		const { deps } = setup();
		const sale = await connectedSale();
		await run(handleSaleEvents(deps, "m1", events(sale, won(sale))));
		expect(await postsOf(sale)).toEqual([]);
		const sell = "UPDATE items SET units_won = quantity WHERE id = ?1";
		await db.prepare(sell).bind(sale.itemIds[0]).run();
		await db.prepare("UPDATE sales SET status = 'closed' WHERE id = ?1").bind(sale.saleId).run();
		await run(handleSaleEvents(deps, "m2", events(sale, [...won(sale), { type: "sale_closed" }])));
		await run(deliverDiscord(deps, sale.saleId));
		expect(calls).toHaveLength(1);
		expect(calls[0]!.body.embeds.map((e) => [e.title, e.description])).toEqual([
			["Sale closed: Test sale", "1 of 2 items sold."],
			["Sold in Test sale", expect.stringContaining("• Mew")],
		]);

		const hidden = await connectedSale({ visibility: "private" });
		await db.prepare(sell).bind(hidden.itemIds[0]).run();
		await run(handleSaleEvents(deps, "m3", events(hidden, [...won(hidden), ...LIVE])));
		await run(deliverDiscord(deps, hidden.saleId));
		expect(calls[1]!.body.embeds).toEqual([
			{ title: "Live now: Test sale", url: `https://claimsale.test/s/${hidden.saleId}` },
		]);
	});

	it("[DISCORD-delivery] more sold items than fit go in the next message", async () => {
		const { deps, queued } = setup();
		const sale = await connectedSale({ items: Array.from({ length: 25 }, (_, i) => `Card ${i}`) });
		await db.prepare("UPDATE items SET units_won = quantity WHERE sale_id = ?1").bind(sale.saleId).run();
		await run(
			handleSaleEvents(
				deps,
				"m1",
				events(
					sale,
					sale.itemIds.map((itemId) => ({ type: "entry_won", itemId })),
				),
			),
		);
		queued.length = 0;
		await run(deliverDiscord(deps, sale.saleId));
		expect(queued).toEqual([{ body: { kind: "discord_deliver", sale_id: sale.saleId }, delaySeconds: 2 }]);
		await run(deliverDiscord(deps, sale.saleId));
		const lines = calls.flatMap((c) => c.body.embeds[0]!.description!.match(/• /g)!);
		expect([calls.length, lines.length]).toEqual([2, 25]);
	});

	it("[DISCORD-delivery] waits as long as a rate limit asks, then posts", async () => {
		const { deps, queued } = setup();
		const sale = await connectedSale();
		await run(handleSaleEvents(deps, "m1", events(sale, LIVE)));
		answer = () => Response.json({ retry_after: 300 }, { status: 429, headers: { "Retry-After": "300" } });
		const before = Date.now();
		await run(deliverDiscord(deps, sale.saleId));
		const [post] = await postsOf(sale);
		expect(post).toMatchObject({ status: "pending", attempts: 1 });
		expect(post!.due_at).toBeGreaterThanOrEqual(before + 300_000);
		expect(queued.at(-1)).toEqual({
			body: { kind: "discord_deliver", sale_id: sale.saleId },
			delaySeconds: 300,
		});
		// Early: nothing is sent.
		await run(deliverDiscord(deps, sale.saleId));
		expect(calls).toHaveLength(1);
		answer = () => Response.json({ id: "1" });
		await makeDue(sale);
		await run(sweepDiscord(deps));
		expect(calls).toHaveLength(2);
		expect((await postsOf(sale))[0]).toMatchObject({ status: "sent", attempts: 2 });
	});

	it.each([
		["an outage", () => new Response("bad gateway", { status: 502 })],
		[
			"a timeout",
			() => {
				throw new DOMException(`timed out: ${URL}`, "TimeoutError");
			},
		],
	])(
		"[DISCORD-delivery] gives up on %s after a few tries, without logging the token",
		async (_name, fail) => {
			const { deps } = setup();
			const sale = await connectedSale();
			await run(handleSaleEvents(deps, "m1", events(sale, LIVE)));
			answer = fail;
			for (let i = 0; i < MAX_DISCORD_ATTEMPTS + 2; i++) {
				await makeDue(sale);
				await run(deliverDiscord(deps, sale.saleId));
			}
			expect(calls).toHaveLength(MAX_DISCORD_ATTEMPTS);
			expect((await postsOf(sale))[0]).toMatchObject({ status: "failed", attempts: MAX_DISCORD_ATTEMPTS });
			expect(logged.join("\n")).not.toContain(TOKEN);
		},
	);

	it("[DISCORD-delivery] a deleted webhook is marked broken and left alone until a test works", async () => {
		const { deps } = setup();
		const sale = await connectedSale();
		await run(handleSaleEvents(deps, "m1", events(sale, LIVE)));
		answer = () => Response.json({ message: "Unknown Webhook", code: 10015 }, { status: 404 });
		await run(deliverDiscord(deps, sale.saleId));
		const broken = () =>
			db
				.prepare("SELECT broken_at FROM discord_webhooks WHERE seller_id = ?1")
				.bind(sale.sellerId)
				.first<{ broken_at: number | null }>();
		expect((await broken())!.broken_at).toEqual(expect.any(Number));
		expect((await postsOf(sale))[0]!.status).toBe("failed");
		await run(handleSaleEvents(deps, "m2", events(sale, [{ type: "sale_scheduled", liveAt: 9 }])));
		expect(await postsOf(sale)).toHaveLength(1);

		expect(await run(testDiscord(deps, { sellerId: sale.sellerId }))).toBe("gone");
		answer = () => new Response(null, { status: 503 });
		expect(await run(testDiscord(deps, { sellerId: sale.sellerId }))).toBe("failed");
		answer = () => Response.json({ id: "1" });
		expect(await run(testDiscord(deps, { sellerId: sale.sellerId }))).toBe("sent");
		expect((await broken())!.broken_at).toBeNull();
		expect(await run(testDiscord(deps, { sellerId: uid("nobody") }))).toBe("not_set");
	});

	it("[DISCORD-events] end to end: a buyer's claim through the SaleEngine is posted as sold", async () => {
		const sale = await connectedSale({ items: ["End-to-end card"] });
		value(await claim(sale, await addUser()));
		await vi.waitFor(
			() =>
				expect(calls.map((c) => c.body.embeds[0]!.description)).toEqual([
					expect.stringContaining("End-to-end"),
				]),
			{ timeout: 20_000, interval: 250 },
		);
		value(await engine.closeSale({ saleId: sale.saleId, sellerId: sale.sellerId }));
		await vi.waitFor(() => expect(calls[1]?.body.embeds[0]?.description).toBe("1 of 1 item sold."), {
			timeout: 20_000,
			interval: 250,
		});
	}, 45_000);
});
