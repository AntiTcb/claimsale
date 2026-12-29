/**
 * Web push (S14) against real D1 with real encryption. The push services are replaced at
 * `fetch`; the browser's side of RFC 8291 is done here, so what is sent is really readable.
 */
import { env } from "cloudflare:workers";
import { Effect, Layer } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Engine from "../src/index.ts";
import { Mailer } from "../src/mailer.ts";
import {
	handleSaleEvents,
	messagePosted,
	writeNotifications,
	type NotifyDeps,
} from "../src/notifications/index.ts";
import { deliverPushes, sweepPushes } from "../src/notifications/push.ts";
import { addUser, db, makeSale, uid } from "./sale-fixtures.ts";

const b64 = (bytes: ArrayBuffer | Uint8Array) =>
	btoa(String.fromCharCode(...new Uint8Array(bytes)))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replaceAll("=", "");

interface Browser {
	readonly endpoint: string;
	readonly keys: CryptoKeyPair;
	readonly publicBytes: Uint8Array<ArrayBuffer>;
	readonly auth: Uint8Array<ArrayBuffer>;
}
let vapid: NonNullable<NotifyDeps["push"]>;
let calls: Array<{ url: string; headers: Headers; body: Uint8Array<ArrayBuffer> }> = [];
let answer: (url: string) => Response = () => new Response(null, { status: 201 });
const logged: string[] = [];
let spies: Array<{ mockRestore(): void }> = [];

beforeEach(async () => {
	// A key pair for this run only.
	const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
		"sign",
		"verify",
	])) as CryptoKeyPair;
	const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
	const raw = (await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer;
	vapid = { subject: "mailto:push@claimsale.test", publicKey: b64(raw), privateKey: jwk.d! };
	calls = [];
	logged.length = 0;
	answer = () => new Response(null, { status: 201 });
	const capture = (...args: unknown[]) => void logged.push(args.map(String).join(" "));
	spies = [
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const request = new Request(input, init);
			calls.push({
				url: request.url,
				headers: request.headers,
				body: new Uint8Array(await request.arrayBuffer()),
			});
			return answer(request.url);
		}),
		vi.spyOn(console, "log").mockImplementation(capture),
		vi.spyOn(console, "warn").mockImplementation(capture),
	];
});
afterEach(() => {
	for (const spy of spies) spy.mockRestore();
});

const NoMail = Layer.succeed(Mailer, { send: () => Effect.succeed({ messageId: "m" }) });
const run = <A, E>(program: Effect.Effect<A, E, Mailer>) =>
	Effect.runPromise(program.pipe(Effect.provide(NoMail)));

function setup(push: NotifyDeps["push"] = vapid) {
	const queued: Array<{ body: unknown; delaySeconds?: number }> = [];
	const queue = {
		send: async () => undefined,
		sendBatch: async (messages: Array<{ body: unknown; delaySeconds?: number }>) => {
			queued.push(...messages.map(({ body, delaySeconds }) => ({ body, delaySeconds: delaySeconds ?? 0 })));
		},
	} as unknown as NotifyDeps["queue"];
	const deps: NotifyDeps = { db, queue, siteUrl: "https://claimsale.test", push };
	return { deps, pushes: () => queued.filter((q) => (q.body as { kind: string }).kind === "push_deliver") };
}

/** A browser of the user, signed in, with push turned on. */
async function addBrowser(userId: string, options: { expired?: boolean } = {}): Promise<Browser> {
	const keys = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
		"deriveBits",
	])) as CryptoKeyPair;
	const publicBytes = new Uint8Array((await crypto.subtle.exportKey("raw", keys.publicKey)) as ArrayBuffer);
	const auth = crypto.getRandomValues(new Uint8Array(16));
	const id = uid("push");
	const endpoint = `https://fcm.googleapis.com/fcm/send/${id}`;
	await db
		.prepare(
			"INSERT INTO sessions (id, user_id, token, expires_at, created_at, updated_at) VALUES (?1, ?2, ?1, ?3, 1, 1)",
		)
		.bind(id, userId, options.expired ? 1 : Date.now() + 3_600_000)
		.run();
	await db
		.prepare(
			"INSERT INTO push_subscriptions (id, user_id, session_id, endpoint, p256dh, auth, created_at) VALUES (?1, ?2, ?1, ?3, ?4, ?5, 1)",
		)
		.bind(id, userId, endpoint, b64(publicBytes), b64(auth))
		.run();
	return { endpoint, keys, publicBytes, auth };
}

const hkdf = async (
	salt: Uint8Array<ArrayBuffer>,
	ikm: ArrayBuffer,
	info: Uint8Array<ArrayBuffer>,
	bytes: number,
) => {
	const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
	return crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8);
};
const text = (s: string) => new Uint8Array(new TextEncoder().encode(s));

/** What the browser reads: RFC 8291 decryption of an aes128gcm body. */
async function decrypt(browser: Browser, body: Uint8Array<ArrayBuffer>): Promise<Record<string, string>> {
	const salt = body.slice(0, 16);
	const serverKey = body.slice(21, 21 + body[20]!);
	const imported = await crypto.subtle.importKey(
		"raw",
		serverKey,
		{ name: "ECDH", namedCurve: "P-256" },
		false,
		[],
	);
	const shared = await crypto.subtle.deriveBits(
		// workers-types names the field `$public`; the runtime takes the standard `public`.
		{ name: "ECDH", public: imported } as unknown as SubtleCryptoDeriveKeyAlgorithm,
		browser.keys.privateKey,
		256,
	);
	const info = new Uint8Array([...text("WebPush: info\0"), ...browser.publicBytes, ...serverKey]);
	const ikm = await hkdf(browser.auth, shared, info, 32);
	const key = await crypto.subtle.importKey(
		"raw",
		await hkdf(salt, ikm, text("Content-Encoding: aes128gcm\0"), 16),
		"AES-GCM",
		false,
		["decrypt"],
	);
	const iv = await hkdf(salt, ikm, text("Content-Encoding: nonce\0"), 12);
	const plain = new Uint8Array(
		await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, body.slice(21 + body[20]!)),
	);
	// The text ends at the 0x02 delimiter; zero padding follows.
	return JSON.parse(new TextDecoder().decode(plain.slice(0, plain.lastIndexOf(2))));
}

const invoice = (userId: string, key = uid("k")) => ({
	userId,
	type: "invoice_sent" as const,
	dedupeKey: key,
	payload: { saleId: "s", saleSlug: "s", saleTitle: "Friday sale", invoiceId: "inv1", totalCents: 1200 },
});
const statuses = async (userId: string) => {
	const { results } = await db
		.prepare("SELECT push_status FROM notifications WHERE user_id = ?1 ORDER BY created_at, id")
		.bind(userId)
		.all<{ push_status: string | null }>();
	return results.map((r) => r.push_status);
};
const devices = async (userId: string) =>
	(await db.prepare("SELECT id FROM push_subscriptions WHERE user_id = ?1").bind(userId).all()).results
		.length;
const makeDue = (userId: string) =>
	db
		.prepare("UPDATE notifications SET push_due_at = 0 WHERE user_id = ?1 AND push_due_at IS NOT NULL")
		.bind(userId)
		.run();

const keyOf = (over: object) => new Engine({} as ExecutionContext, { ...env, ...over }).pushPublicKey();

describe("web push", () => {
	it("[PUSH-delivery] encrypts a notification to each device, once", async () => {
		const { deps, pushes } = setup();
		const user = await addUser();
		const [phone, laptop] = [await addBrowser(user), await addBrowser(user)];
		await run(writeNotifications(deps, [invoice(user, "same")]));
		await run(writeNotifications(deps, [invoice(user, "same")]));
		expect(pushes()).toEqual([{ body: { kind: "push_deliver", user_ids: [user] }, delaySeconds: 0 }]);
		await run(deliverPushes(deps, [user]));
		await run(deliverPushes(deps, [user]));
		expect(calls.map((c) => c.url).toSorted()).toEqual([phone.endpoint, laptop.endpoint].toSorted());
		for (const browser of [phone, laptop]) {
			const call = calls.find((c) => c.url === browser.endpoint)!;
			expect(call.headers.get("content-encoding")).toBe("aes128gcm");
			expect(call.headers.get("authorization")).toContain(`k=${vapid.publicKey}`);
			expect(await decrypt(browser, call.body)).toMatchObject({
				title: expect.stringContaining("Friday sale"),
				path: "/me/invoices/inv1",
			});
		}
		expect(await statuses(user)).toEqual(["sent"]);
		expect(logged.join("\n")).not.toContain("fcm.googleapis.com");
	});

	it("[PUSH-what] a new message is pushed at once, without its text", async () => {
		const { deps, pushes } = setup();
		const sale = await makeSale({ items: [{ title: "Mew" }] });
		const buyer = await addUser();
		const browser = await addBrowser(sale.sellerId);
		const [conversation, message] = [uid("c"), uid("m")];
		await db.batch([
			db
				.prepare(
					"INSERT INTO conversations (id, sale_id, buyer_id, seller_id, created_at) VALUES (?1, ?2, ?3, ?4, 1)",
				)
				.bind(conversation, sale.saleId, buyer, sale.sellerId),
			db
				.prepare(
					"INSERT INTO messages (id, conversation_id, sender_id, body, created_at) VALUES (?1, ?2, ?3, 'very private words', 1)",
				)
				.bind(message, conversation, buyer),
		]);
		await run(messagePosted(deps, { messageId: message }));
		expect(pushes()).toHaveLength(1);
		await run(deliverPushes(deps, [sale.sellerId]));
		const shown = await decrypt(browser, calls[0]!.body);
		expect(shown["path"]).toBe(`/me/messages/${conversation}`);
		expect(JSON.stringify(shown)).not.toContain("private words");
	});

	it("[PUSH-what] a seller's activity in one window is one push; a win waits for the invoice", async () => {
		const { deps, pushes } = setup();
		const sale = await makeSale({ items: [{ title: "Mew" }, { title: "Pikachu" }] });
		const buyer = await addUser();
		const sellerBrowser = await addBrowser(sale.sellerId);
		await addBrowser(buyer);
		const batch = (n: number) => {
			const entryId = `e-${sale.saleId}-${n}`;
			return db
				.prepare(
					"INSERT INTO entries (id, item_id, user_id, kind, amount_cents, status, created_at) VALUES (?1, ?2, ?3, 'claim', 4000, 'won', 1)",
				)
				.bind(entryId, sale.itemIds[n], buyer)
				.run()
				.then(() =>
					run(
						handleSaleEvents(deps, `m${n}`, {
							kind: "sale_events",
							sale_id: sale.saleId,
							events: [
								{ type: "entry_placed", entryId, itemId: sale.itemIds[n], status: "won" },
								{ type: "entry_won", entryId, itemId: sale.itemIds[n], buyerId: buyer, amountCents: 4000 },
							],
						}),
					),
				);
		};
		await batch(0);
		await batch(1);
		const waiting = (await statuses(sale.sellerId)).filter((s) => s === "batched").length;
		expect(waiting).toBeGreaterThanOrEqual(2);
		expect(await statuses(buyer)).toEqual([null, null]);
		// One delayed message for the window, however many batches join it.
		expect(pushes()).toEqual([
			{ body: { kind: "push_deliver", user_ids: [sale.sellerId] }, delaySeconds: 300 },
		]);
		await run(deliverPushes(deps, [sale.sellerId]));
		expect(calls).toHaveLength(0);
		await db
			.prepare(
				"UPDATE notifications SET push_due_at = 0 WHERE id = (SELECT id FROM notifications WHERE user_id = ?1 AND push_status = 'batched' ORDER BY id LIMIT 1)",
			)
			.bind(sale.sellerId)
			.run();
		await run(deliverPushes(deps, [sale.sellerId]));
		expect(calls).toHaveLength(1);
		expect(await decrypt(sellerBrowser, calls[0]!.body)).toMatchObject({ tag: "selling" });
	});

	it("[PUSH-preferences] nothing is planned without a device or for a category turned off", async () => {
		const { deps, pushes } = setup();
		const [none, off] = [await addUser(), await addUser()];
		await addBrowser(off);
		await db
			.prepare("INSERT INTO notification_preferences (user_id, push_off, updated_at) VALUES (?1, ?2, 1)")
			.bind(off, JSON.stringify(["purchases"]))
			.run();
		await run(writeNotifications(deps, [invoice(none), invoice(off)]));
		expect([await statuses(none), await statuses(off), pushes()]).toEqual([[null], [null], []]);
	});

	it("[PUSH-off] without the VAPID keys nothing is planned, sent or offered", async () => {
		const { deps, pushes } = setup(undefined);
		const off: NotifyDeps = { db: deps.db, queue: deps.queue, siteUrl: deps.siteUrl };
		const user = await addUser();
		await addBrowser(user);
		await run(writeNotifications(off, [invoice(user)]));
		await run(deliverPushes(off, [user]));
		expect([await statuses(user), pushes(), calls]).toEqual([[null], [], []]);
		expect(await keyOf({})).toBeNull();
		expect(await keyOf({ VAPID_PUBLIC_KEY: "p", VAPID_PRIVATE_KEY: "k" })).toBeNull();
		expect(await keyOf({ VAPID_PUBLIC_KEY: "p", VAPID_PRIVATE_KEY: "k", VAPID_SUBJECT: "mailto:a" })).toBe(
			"p",
		);
	});

	it("[PUSH-session] a signed-out or expired session's browser gets nothing", async () => {
		const { deps } = setup();
		const user = await addUser();
		await addBrowser(user, { expired: true });
		const browser = await addBrowser(user);
		await run(writeNotifications(deps, [invoice(user)]));
		const session = browser.endpoint.split("/").at(-1);
		await db.prepare("DELETE FROM sessions WHERE id = ?1").bind(session).run();
		expect(await devices(user)).toBe(1);
		await run(deliverPushes(deps, [user]));
		expect(calls).toEqual([]);
		expect(await statuses(user)).toEqual(["skipped"]);
	});

	it("[PUSH-delivery] forgets a device that unsubscribed, and skips what was read meanwhile", async () => {
		const { deps } = setup();
		const user = await addUser();
		const gone = await addBrowser(user);
		await addBrowser(user);
		answer = (url) => new Response(null, { status: url === gone.endpoint ? 410 : 201 });
		await run(writeNotifications(deps, [invoice(user)]));
		await run(deliverPushes(deps, [user]));
		expect([await devices(user), await statuses(user)]).toEqual([1, ["sent"]]);

		await run(writeNotifications(deps, [invoice(user)]));
		await db.prepare("UPDATE notifications SET read_at = 1 WHERE user_id = ?1").bind(user).run();
		calls = [];
		await run(deliverPushes(deps, [user]));
		expect(calls).toEqual([]);
	});

	it.each([
		["an outage", () => new Response(null, { status: 503 })],
		["a rate limit", () => new Response(null, { status: 429 })],
		[
			"a timeout",
			() => {
				throw new DOMException("timed out: https://fcm.googleapis.com/x", "TimeoutError");
			},
		],
	])("[PUSH-delivery] tries again after %s, then gives up", async (_name, fail) => {
		const { deps } = setup();
		const user = await addUser();
		await addBrowser(user);
		await run(writeNotifications(deps, [invoice(user)]));
		answer = fail;
		await run(deliverPushes(deps, [user]));
		expect(await statuses(user)).toEqual(["pending"]);
		await makeDue(user);
		await run(sweepPushes(deps));
		expect(calls).toHaveLength(2);
		await db
			.prepare("UPDATE notifications SET created_at = 1, push_due_at = 0 WHERE user_id = ?1")
			.bind(user)
			.run();
		await run(sweepPushes(deps));
		expect(await statuses(user)).toEqual(["failed"]);
		expect(logged.join("\n")).not.toContain("fcm.googleapis.com");
	});

	it("[PUSH-delivery] a push the service refuses isn't repeated", async () => {
		const { deps } = setup();
		const user = await addUser();
		await addBrowser(user);
		answer = () => new Response(null, { status: 403 });
		await run(writeNotifications(deps, [invoice(user)]));
		await run(deliverPushes(deps, [user]));
		expect([await statuses(user), await devices(user)]).toEqual([["failed"], 1]);
	});
});
