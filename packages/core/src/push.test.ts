import { describe, expect, it } from "vitest";
import { SELLER_DIGEST_WINDOW } from "./notifications.ts";
import { parsePushSubscription, pushContents, pushPlan } from "./push.ts";

const keys = { p256dh: `B${"a".repeat(86)}`, auth: "b".repeat(22) };
const read = (endpoint: string) => parsePushSubscription({ endpoint, keys });

const row = (id: string, type: "new_message" | "seller_new_claim") => ({
	id,
	type,
	payload: {
		saleId: "s",
		saleSlug: "s",
		saleTitle: "Sale",
		conversationId: "c",
		senderName: "Ash",
		itemTitle: "Mew",
	},
});

describe("a browser's subscription", () => {
	it.each([
		"https://fcm.googleapis.com/fcm/send/abc:DEF_1-2",
		"https://updates.push.services.mozilla.com/wpush/v2/gAAAA",
		"https://wns2-by3p.notify.windows.com/w/?token=BQYAAA%3d",
		"https://web.push.apple.com/QGuQyavXutnMH",
	])("[PUSH-endpoint] accepts %s", (endpoint) => {
		expect(read(endpoint)).toEqual({ endpoint, ...keys });
	});

	it.each([
		"http://fcm.googleapis.com/fcm/send/abc",
		"https://fcm.googleapis.com.evil.test/x",
		"https://evil.test/?https://fcm.googleapis.com/",
		"https://user@fcm.googleapis.com/x",
		"https://fcm.googleapis.com:8443/x",
		"https://evilpush.apple.com.test/x",
		"https://notpush.apple.com/x",
		"https://127.0.0.1/x",
		"https://fcm.googleapis.com/a b",
		`https://fcm.googleapis.com/${"x".repeat(1000)}`,
	])("[PUSH-endpoint] refuses %s", (endpoint) => {
		expect(read(endpoint)).toBeNull();
	});

	it("[PUSH-endpoint] refuses malformed keys", () => {
		const endpoint = "https://web.push.apple.com/x";
		for (const bad of [null, "x", {}, { endpoint }, { endpoint, keys: { ...keys, auth: "short" } }])
			expect(parsePushSubscription(bad)).toBeNull();
	});
});

describe("what is pushed", () => {
	const on = { hasDevice: true, pushOff: new Set<never>() };

	it("[PUSH-what] messages go now, seller activity waits for the window, wins wait for the invoice", () => {
		expect(pushPlan("new_message", on, 100)).toEqual({ status: "pending", dueAt: 100 });
		expect(pushPlan("seller_new_claim", on, 100)).toEqual({
			status: "batched",
			dueAt: 100 + SELLER_DIGEST_WINDOW,
		});
		expect(pushPlan("claim_won", on, 100, true)).toBeNull();
		expect(pushPlan("invoice_sent", on, 100)).toEqual({ status: "pending", dueAt: 100 });
	});

	it("[PUSH-preferences] nothing without a device or for a category turned off", () => {
		expect(pushPlan("new_message", { ...on, hasDevice: false }, 1)).toBeNull();
		expect(pushPlan("new_message", { ...on, pushOff: new Set(["messages" as const]) }, 1)).toBeNull();
		expect(pushPlan("invoice_sent", { ...on, pushOff: new Set(["messages" as const]) }, 1)).not.toBeNull();
	});

	it("[PUSH-what] groups a seller's activity and long lists", () => {
		const few = pushContents([
			row("1", "new_message"),
			row("2", "seller_new_claim"),
			row("3", "seller_new_claim"),
		]);
		expect(few.map((p) => p.tag)).toEqual(["selling", "1"]);
		expect(few[1]!.path).toBe("/me/messages/c");
		const many = pushContents(["1", "2", "3", "4"].map((id) => row(id, "new_message")));
		expect(many).toEqual([
			expect.objectContaining({ title: "4 new notifications", path: "/me/notifications" }),
		]);
		expect(pushContents([])).toEqual([]);
	});

	it("[PUSH-what] cuts long text without splitting an emoji", () => {
		const [push] = pushContents([
			{
				...row("1", "new_message"),
				payload: { ...row("1", "new_message").payload, senderName: "🎴".repeat(300) },
			},
		]);
		expect(Array.from(push!.title).length).toBeLessThanOrEqual(120);
		expect(push!.title.isWellFormed()).toBe(true);
	});
});
