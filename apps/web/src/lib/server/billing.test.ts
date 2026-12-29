import { DAY, PAST_DUE_GRACE, RENEWAL_SLACK } from "@claimsale/core";
import { eq, createDb, type Db } from "@claimsale/db";
import { billingCustomers, billingSubscriptions } from "@claimsale/db/billing";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import Stripe from "stripe";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testD1 } from "../../../test/d1.ts";
import { addUser, grantSellerPro } from "../../../test/fixtures.ts";
import {
	currentSubscription,
	failedRenewal,
	listOffers,
	makeBilling,
	openPortal,
	startCheckout,
	stripeErrorFacts,
	syncCustomer,
	syncUser,
	webhookCustomer,
	type Billing,
} from "./billing.ts";
import { entitlements } from "./entitlements.ts";
import { revokePro, userDetail } from "./moderation.ts";

/** Stripe's API replaced at the network (MSW), with the real client and signature code. */

const T = 1_800_000_000_000;
const API = "https://api.stripe.com/v1";
const WEBHOOK_SECRET = "whsec_unit_test";
const ASH = { id: "ash", email: "ash@example.test" };
const ORIGIN = "https://claimsale.test";

const list = (data: unknown[]) => HttpResponse.json({ object: "list", data, has_more: false });
const product = (id: string, plan: string | null, active = true) => ({
	id,
	object: "product",
	active,
	metadata: plan ? { plan } : {},
});
const price = (id: string, productId: string, interval: string, amount: number, created = 1) => ({
	id,
	object: "price",
	product: productId,
	created,
	unit_amount: amount,
	recurring: { interval, interval_count: 1 },
});
const subscription = (over: Record<string, unknown> = {}, productId = "prod_seller") => ({
	id: "sub_1",
	object: "subscription",
	status: "active",
	cancel_at_period_end: false,
	cancel_at: null,
	items: {
		data: [{ price: price("price_sm", productId, "month", 800), current_period_end: (T + 30 * DAY) / 1000 }],
	},
	...over,
});

let products: unknown[];
let prices: unknown[];
let subs: unknown[];
let openSessions: string[];
/** Every write to Stripe: path and form fields. */
let posts: Array<{ path: string; form: Record<string, string>; key: string | null }>;

const server = setupServer(
	http.get(`${API}/products`, () => list(products)),
	http.get(`${API}/prices`, () => list(prices)),
	http.get(`${API}/subscriptions`, () => list(subs)),
	http.get(`${API}/checkout/sessions`, () => list(openSessions.map((id) => ({ id })))),
	http.post(`${API}/*`, async ({ request }) => {
		const path = new URL(request.url).pathname.replace("/v1/", "");
		const form = Object.fromEntries(new URLSearchParams(await request.text()));
		posts.push({ path, form, key: request.headers.get("idempotency-key") });
		if (path === "customers") return HttpResponse.json({ id: "cus_1", object: "customer" });
		if (path === "billing_portal/sessions")
			return HttpResponse.json({ url: "https://billing.stripe.com/p/1" });
		return HttpResponse.json({ id: "cs_1", url: "https://checkout.stripe.com/c/1" });
	}),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

let db: Db;
let billing: Billing;

beforeEach(async () => {
	products = [
		product("prod_seller", "seller_pro"),
		product("prod_bundle", "bundle"),
		product("prod_old", "buyer_pro", false),
		product("prod_mug", null),
	];
	prices = [
		price("price_sm", "prod_seller", "month", 800),
		price("price_sy", "prod_seller", "year", 7680),
		price("price_old", "prod_old", "month", 400),
		price("price_mug", "prod_mug", "month", 100),
	];
	subs = [];
	openSessions = [];
	posts = [];
	db = createDb(testD1());
	billing = makeBilling("sk_test_unit", WEBHOOK_SECRET)!;
	await addUser(db, "ash");
	await addUser(db, "admin");
});

const linkCustomer = () =>
	db.insert(billingCustomers).values({ userId: "ash", customerId: "cus_1", createdAt: T });

const buy = (planId = "seller_pro", interval = "month") =>
	startCheckout(db, billing, ASH, { planId, interval }, ORIGIN, T);

const signed = async (object: unknown, secret = WEBHOOK_SECRET, timestamp?: number) => {
	const payload = JSON.stringify({ id: "evt_1", object: "event", type: "x", data: { object } });
	const signature = await billing.stripe.webhooks.generateTestHeaderStringAsync({
		payload,
		secret,
		...(timestamp && { timestamp }),
	});
	return [payload, signature] as const;
};

describe("what is for sale", () => {
	it("[BILL-off] needs both keys", () => {
		expect(makeBilling(undefined, WEBHOOK_SECRET)).toBeUndefined();
		expect(makeBilling("sk_test_unit", undefined)).toBeUndefined();
	});

	it("offers only active products marked with a plan, at the newest price", async () => {
		prices.unshift(price("price_new", "prod_seller", "month", 900, 5));
		expect(await listOffers(billing, T)).toEqual([
			{ planId: "seller_pro", interval: "month", priceId: "price_new", amountCents: 900 },
			{ planId: "seller_pro", interval: "year", priceId: "price_sy", amountCents: 7680 },
		]);
	});

	it("reads the prices again after 5 minutes", async () => {
		await listOffers(billing, T);
		prices = [];
		expect(await listOffers(billing, T + 60_000)).toHaveLength(2);
		expect(await listOffers(billing, T + 5 * 60_000)).toHaveLength(0);
	});
});

describe("syncCustomer", () => {
	beforeEach(linkCustomer);

	it("[BILL-pro-until] a paid subscription gives its side, and ends when Stripe says so", async () => {
		subs = [subscription()];
		expect(await syncCustomer(db, billing, "cus_1", T)).toEqual({ userId: "ash", failed: [] });
		expect(await entitlements(db, "ash", T)).toEqual({ seller: "pro", buyer: "free" });
		expect(await entitlements(db, "ash", T + 30 * DAY + RENEWAL_SLACK - 1)).toMatchObject({ seller: "pro" });
		expect(await entitlements(db, "ash", T + 30 * DAY + RENEWAL_SLACK)).toMatchObject({ seller: "free" });

		subs = [subscription({ cancel_at_period_end: true })];
		await syncCustomer(db, billing, "cus_1", T + 1);
		expect(await entitlements(db, "ash", T + 30 * DAY)).toMatchObject({ seller: "free" });
		subs = [subscription({ status: "canceled" })];
		await syncCustomer(db, billing, "cus_1", T + 2);
		expect(await entitlements(db, "ash", T + 2)).toEqual({ seller: "free", buyer: "free" });
	});

	it("[BILL-grace] a failed renewal keeps Pro for 7 days, is announced once, and ends when paid", async () => {
		subs = [subscription({ status: "past_due" })];
		expect(await syncCustomer(db, billing, "cus_1", T)).toEqual({ userId: "ash", failed: ["sub_1"] });
		// Stripe retries the card and tells us each time: the 7 days don't start over.
		expect(await syncCustomer(db, billing, "cus_1", T + 3 * DAY)).toMatchObject({ failed: [] });
		expect(await failedRenewal(db, "ash", T)).toEqual({ proUntil: T + PAST_DUE_GRACE, active: true });
		expect(await entitlements(db, "ash", T + PAST_DUE_GRACE - 1)).toMatchObject({ seller: "pro" });
		expect(await entitlements(db, "ash", T + PAST_DUE_GRACE)).toMatchObject({ seller: "free" });
		expect(await failedRenewal(db, "ash", T + PAST_DUE_GRACE)).toMatchObject({ active: false });

		subs = [subscription()];
		await syncCustomer(db, billing, "cus_1", T + 8 * DAY);
		expect(await failedRenewal(db, "ash", T + 8 * DAY)).toBeNull();
		expect(await entitlements(db, "ash", T + 8 * DAY)).toMatchObject({ seller: "pro" });
	});

	it("[BILL-webhook] repeated syncs change nothing, and an older read never replaces a newer one", async () => {
		subs = [subscription({ status: "canceled" })];
		await syncCustomer(db, billing, "cus_1", T + 10);
		await syncCustomer(db, billing, "cus_1", T + 10);
		subs = [subscription()];
		await syncCustomer(db, billing, "cus_1", T);
		expect(await db.select().from(billingSubscriptions).all()).toMatchObject([
			{ id: "sub_1", status: "canceled" },
		]);
	});

	it("[BILL-grants] an admin's grant survives a lapse, and revoking it leaves what is paid", async () => {
		await grantSellerPro(db, "ash");
		subs = [subscription({ status: "canceled" })];
		await syncCustomer(db, billing, "cus_1", T);
		expect(await entitlements(db, "ash", T)).toMatchObject({ seller: "pro" });
		subs = [subscription()];
		await syncCustomer(db, billing, "cus_1", T + 1);
		await revokePro(db, { userId: "ash", adminId: "admin", planId: "seller_pro" }, T + 2);
		expect(await entitlements(db, "ash", T + 3)).toMatchObject({ seller: "pro" });
		expect((await userDetail(db, "ash"))?.paid).toMatchObject([{ planId: "seller_pro", status: "active" }]);
	});

	it("follows a change of plan, also to a product added since the prices were read", async () => {
		await listOffers(billing, T);
		products.push(product("prod_bundle2", "bundle"));
		subs = [subscription({}, "prod_bundle2")];
		await syncCustomer(db, billing, "cus_1", T);
		expect(await entitlements(db, "ash", T)).toEqual({ seller: "pro", buyer: "pro" });
	});

	it("ignores other products and customers that aren't ours", async () => {
		subs = [subscription({}, "prod_mug")];
		expect(await syncCustomer(db, billing, "cus_1", T)).toEqual({ userId: "ash", failed: [] });
		expect(await db.select().from(billingSubscriptions).all()).toEqual([]);
		expect(await syncCustomer(db, billing, "cus_other", T)).toBeNull();
	});

	it("changes nothing when Stripe answers with an error", async () => {
		subs = [subscription()];
		await syncCustomer(db, billing, "cus_1", T);
		server.use(http.get(`${API}/subscriptions`, () => HttpResponse.json({ error: {} }, { status: 500 })));
		await expect(syncCustomer(db, billing, "cus_1", T + 1)).rejects.toBeInstanceOf(Stripe.errors.StripeError);
		expect(await entitlements(db, "ash", T + 1)).toMatchObject({ seller: "pro" });
	});
});

describe("startCheckout", () => {
	it("sends the user to Stripe with the right price, tax and one customer", async () => {
		expect(await buy()).toEqual({ ok: true, value: "https://checkout.stripe.com/c/1" });
		expect(posts.map((p) => p.path)).toEqual(["customers", "checkout/sessions"]);
		expect(posts[0]).toMatchObject({ form: { "metadata[user_id]": "ash" }, key: "claimsale-customer-ash" });
		expect(posts[1]!.form).toMatchObject({
			mode: "subscription",
			customer: "cus_1",
			"line_items[0][price]": "price_sm",
			"automatic_tax[enabled]": "true",
			success_url: `${ORIGIN}/me/billing?done=1`,
		});
		await buy("seller_pro", "year");
		expect(posts.filter((p) => p.path === "customers")).toHaveLength(1);
	});

	it("[BILL-one] refuses a second subscription and closes a checkout left open", async () => {
		openSessions = ["cs_old"];
		await buy();
		expect(posts.map((p) => p.path)).toContain("checkout/sessions/cs_old/expire");
		// Paid in another tab, and the webhook hasn't arrived.
		subs = [subscription({ status: "past_due" })];
		expect(await buy()).toMatchObject({ ok: false, error: { code: "already_subscribed" } });
		expect(await currentSubscription(db, "ash")).toMatchObject({ planId: "seller_pro", interval: "month" });
		subs = [subscription({ status: "canceled" })];
		billing.catalog = null;
		expect(
			await startCheckout(db, billing, ASH, { planId: "seller_pro", interval: "month" }, ORIGIN, T + 1),
		).toMatchObject({
			ok: true,
		});
	});

	it("refuses a plan that isn't for sale", async () => {
		expect(await buy("buyer_pro")).toMatchObject({ ok: false, error: { code: "not_for_sale" } });
		expect(await buy("free")).toMatchObject({ ok: false, error: { code: "not_for_sale" } });
		expect(posts).toEqual([]);
	});

	it("fails when Stripe can't be reached, and says so without anything private", async () => {
		server.use(http.post(`${API}/customers`, () => HttpResponse.error()));
		const error: unknown = await buy().then(
			() => null,
			(cause: unknown) => cause,
		);
		expect(stripeErrorFacts(error)).toEqual({ error: "StripeConnectionError" });
		server.use(
			http.post(`${API}/customers`, () =>
				HttpResponse.json(
					{ error: { type: "invalid_request_error", code: "email_invalid", message: `Bad: ${ASH.email}` } },
					{ status: 400 },
				),
			),
		);
		const refused: unknown = await buy().then(
			() => null,
			(cause: unknown) => cause,
		);
		expect(stripeErrorFacts(refused)).toMatchObject({ code: "email_invalid", status: 400 });
		expect(JSON.stringify(stripeErrorFacts(refused))).not.toContain(ASH.email);
		expect(await db.select().from(billingCustomers).all()).toEqual([]);
	});

	it("gives up on a Stripe that never answers", async () => {
		billing = {
			...billing,
			stripe: new Stripe("sk_test_unit", {
				httpClient: Stripe.createFetchHttpClient(),
				timeout: 50,
				maxNetworkRetries: 0,
			}),
		};
		server.use(http.get(`${API}/products`, () => new Promise<never>(() => undefined)));
		await expect(buy()).rejects.toBeInstanceOf(Stripe.errors.StripeConnectionError);
	});
});

describe("portal and return", () => {
	it("opens Stripe's portal only for a customer", async () => {
		expect(await openPortal(db, billing, "ash", ORIGIN)).toMatchObject({
			ok: false,
			error: { code: "no_customer" },
		});
		expect(await syncUser(db, billing, "ash", T)).toBeNull();
		await linkCustomer();
		expect(await openPortal(db, billing, "ash", ORIGIN)).toEqual({
			ok: true,
			value: "https://billing.stripe.com/p/1",
		});
		expect(posts[0]!.form).toMatchObject({ customer: "cus_1", return_url: `${ORIGIN}/me/billing?done=1` });
		subs = [subscription()];
		expect(await syncUser(db, billing, "ash", T)).toEqual({ userId: "ash", failed: [] });
	});

	it("deleting an account removes its billing rows", async () => {
		await linkCustomer();
		subs = [subscription()];
		await syncCustomer(db, billing, "cus_1", T);
		const { users } = await import("@claimsale/db/schema");
		await db.delete(users).where(eq(users.id, "ash"));
		expect(await db.select().from(billingSubscriptions).all()).toEqual([]);
	});
});

describe("webhookCustomer", () => {
	it("[BILL-webhook] reads whose event it is from a signed body", async () => {
		expect(await webhookCustomer(billing, ...(await signed({ customer: "cus_1" })))).toBe("cus_1");
		expect(await webhookCustomer(billing, ...(await signed({ customer: { id: "cus_1" } })))).toBe("cus_1");
		expect(await webhookCustomer(billing, ...(await signed({ id: "prod_1" })))).toBeNull();
	});

	it("[BILL-webhook] refuses a missing, wrong, altered or old signature", async () => {
		const [payload, signature] = await signed({ customer: "cus_1" });
		expect(await webhookCustomer(billing, payload, null)).toBeUndefined();
		expect(await webhookCustomer(billing, payload.replace("cus_1", "cus_2"), signature)).toBeUndefined();
		expect(
			await webhookCustomer(billing, ...(await signed({ customer: "cus_1" }, "whsec_other"))),
		).toBeUndefined();
		const old = Math.floor(Date.now() / 1000) - 3600;
		expect(
			await webhookCustomer(billing, ...(await signed({ customer: "cus_1" }, WEBHOOK_SECRET, old))),
		).toBeUndefined();
	});
});
