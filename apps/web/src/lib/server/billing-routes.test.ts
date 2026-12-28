import { createDb, type Db } from "@claimsale/db";
import { billingCustomers } from "@claimsale/db/billing";
import { Effect } from "effect";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { testD1 } from "../../../test/d1.ts";
import { addUser } from "../../../test/fixtures.ts";
import { makeBilling, type Billing } from "./billing.ts";
import { entitlements } from "./entitlements.ts";

/** The webhook route with the real signature check and database; Stripe is replaced by MSW. */

let database: Db;
let stripe: Billing | undefined;
const buyerChanged = vi.fn<(input: unknown) => Promise<unknown>>(async () => ({ ok: true, value: 1 }));
const proPaymentFailed = vi.fn<(input: unknown) => Promise<unknown>>(async () => ({ ok: true, value: true }));
vi.mock("#lib/server/context.ts", () => ({
	db: () => database,
	billing: () => stripe,
	notifyRpc: () => ({ buyerChanged, proPaymentFailed }),
}));
vi.mock("#lib/server/runtime.ts", () => ({
	runExit: (_name: string, effect: Effect.Effect<unknown>) => Effect.runPromiseExit(effect),
}));
const { POST } = await import("../../routes/api/stripe/webhook/+server.ts");

let status = "active";
const list = (data: unknown[]) => HttpResponse.json({ object: "list", data, has_more: false });
const API = "https://api.stripe.com/v1";
const server = setupServer(
	http.get(`${API}/products`, () => list([{ id: "prod_1", active: true, metadata: { plan: "bundle" } }])),
	http.get(`${API}/prices`, () => list([])),
	http.get(`${API}/subscriptions`, () =>
		list([
			{
				id: "sub_1",
				status,
				cancel_at_period_end: false,
				cancel_at: null,
				items: {
					data: [
						{
							price: { product: "prod_1", recurring: { interval: "month" } },
							current_period_end: Math.floor(Date.now() / 1000) + 86_400,
						},
					],
				},
			},
		]),
	),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

beforeEach(async () => {
	database = createDb(testD1());
	stripe = makeBilling("sk_test_unit", "whsec_unit_test");
	status = "active";
	vi.clearAllMocks();
	await addUser(database, "ash");
	await database.insert(billingCustomers).values({ userId: "ash", customerId: "cus_1", createdAt: 0 });
});

/** The HTTP status Stripe would see. */
async function deliver(object: unknown, secret = "whsec_unit_test"): Promise<number> {
	const payload = JSON.stringify({ id: "evt_1", object: "event", data: { object } });
	const signature = await makeBilling("sk_test_unit", secret)!.stripe.webhooks.generateTestHeaderStringAsync({
		payload,
		secret,
	});
	const request = new Request("https://claimsale.test/api/stripe/webhook", {
		method: "POST",
		body: payload,
		headers: { "stripe-signature": signature },
	});
	try {
		return (await POST({ request } as Parameters<typeof POST>[0])).status;
	} catch (thrown) {
		return (thrown as { status: number }).status;
	}
}

it("[BILL-webhook] a signed event turns Pro on and tells the engine", async () => {
	expect(await deliver({ customer: "cus_1" })).toBe(200);
	expect(await entitlements(database, "ash", Date.now())).toEqual({ seller: "pro", buyer: "pro" });
	expect(buyerChanged).toHaveBeenCalledWith({ userId: "ash" });
	expect(proPaymentFailed).not.toHaveBeenCalled();
});

it("[BILL-grace] a failed renewal is announced once, however often Stripe reports it", async () => {
	status = "past_due";
	await deliver({ customer: "cus_1" });
	await deliver({ customer: "cus_1" });
	expect(proPaymentFailed.mock.calls).toEqual([[{ subscriptionId: "sub_1" }]]);
});

it("[BILL-webhook] a bad signature is refused, and a failed read asks Stripe to send it again", async () => {
	expect(await deliver({ customer: "cus_1" }, "whsec_other")).toBe(400);
	expect(await deliver({ id: "prod_1" })).toBe(200);
	expect(buyerChanged).not.toHaveBeenCalled();
	server.use(http.get(`${API}/subscriptions`, () => HttpResponse.json({ error: {} }, { status: 500 })));
	expect(await deliver({ customer: "cus_1" })).toBe(500);
	expect(await entitlements(database, "ash", Date.now())).toEqual({ seller: "free", buyer: "free" });
});

it("[BILL-off] without keys there is no webhook", async () => {
	stripe = undefined;
	expect(await deliver({ customer: "cus_1" })).toBe(404);
});
