import {
	isBillingInterval,
	isCurrentSubscription,
	isPaidPlan,
	ok,
	proUntil,
	reject,
	type BillingInterval,
	type Millis,
	type PaidPlan,
	type Rejection,
	type Result,
} from "@claimsale/core";
import { desc, eq, isNotNull, and, sql, type Db } from "@claimsale/db";
import { billingCustomers, billingSubscriptions } from "@claimsale/db/billing";
import Stripe from "stripe";

/**
 * Pro through Stripe Billing (PLAN §3a, D36, D73, S19). Stripe holds the products, prices, cards
 * and tax; we keep a copy of each customer's subscriptions, which `entitlements()` reads.
 *
 * What is for sale is set in Stripe: a product with the metadata `plan` = seller_pro, buyer_pro
 * or bundle, and its active monthly and yearly USD prices. So no price or ID is in our code.
 */

export interface Offer {
	readonly planId: PaidPlan;
	readonly interval: BillingInterval;
	readonly priceId: string;
	readonly amountCents: number;
}

interface Catalog {
	readonly planOf: ReadonlyMap<string, PaidPlan>;
	readonly offers: readonly Offer[];
	readonly readAt: Millis;
}

export interface Billing {
	readonly stripe: Stripe;
	readonly webhookSecret: string;
	/** Products and prices, read again after a while. */
	catalog: Catalog | null;
}

const CATALOG_TTL: Millis = 5 * 60_000;

/** @spec BILL-off */
export function makeBilling(
	secretKey: string | undefined,
	webhookSecret: string | undefined,
): Billing | undefined {
	if (!secretKey || !webhookSecret) return undefined;
	const stripe = new Stripe(secretKey, {
		httpClient: Stripe.createFetchHttpClient(),
		timeout: 10_000,
		maxNetworkRetries: 1,
		telemetry: false,
	});
	return { stripe, webhookSecret, catalog: null };
}

const idOf = (value: string | { readonly id: string }) => (typeof value === "string" ? value : value.id);

async function readCatalog(billing: Billing, now: Millis): Promise<Catalog> {
	if (billing.catalog && now - billing.catalog.readAt < CATALOG_TTL) return billing.catalog;
	const [products, prices] = await Promise.all([
		// Retired products too: someone may still be subscribed to one.
		billing.stripe.products.list({ limit: 100 }),
		billing.stripe.prices.list({ active: true, type: "recurring", currency: "usd", limit: 100 }),
	]);
	const planOf = new Map<string, PaidPlan>();
	const onSale = new Set<string>();
	for (const product of products.data) {
		const plan = product.metadata["plan"];
		if (!isPaidPlan(plan)) continue;
		planOf.set(product.id, plan);
		if (product.active) onSale.add(product.id);
	}
	// The newest price wins, so a new one can be added before the old one is archived.
	const offers = new Map<string, Offer>();
	for (const price of prices.data.toSorted((a, b) => a.created - b.created)) {
		const planId = planOf.get(idOf(price.product));
		const interval = price.recurring?.interval_count === 1 ? price.recurring.interval : null;
		if (
			!planId ||
			!onSale.has(idOf(price.product)) ||
			price.unit_amount === null ||
			!isBillingInterval(interval)
		)
			continue;
		offers.set(`${planId}:${interval}`, {
			planId,
			interval,
			priceId: price.id,
			amountCents: price.unit_amount,
		});
	}
	billing.catalog = { planOf, offers: [...offers.values()], readAt: now };
	return billing.catalog;
}

export const listOffers = async (billing: Billing, now: Millis): Promise<readonly Offer[]> =>
	(await readCatalog(billing, now)).offers;

// ---------------------------------------------------------------------------
// Our copy of the customer's subscriptions

export interface SyncResult {
	readonly userId: string;
	/** Subscriptions whose renewal is newly seen failing. */
	readonly failed: readonly string[];
}

/**
 * Reads a customer's subscriptions from Stripe and stores what they give. Reading the current
 * state, instead of trusting an event's copy, makes the order and number of events irrelevant.
 * Null for a customer that isn't ours.
 *
 * @spec BILL-webhook
 * @spec BILL-grace
 */
export async function syncCustomer(
	db: Db,
	billing: Billing,
	customerId: string,
	now: Millis,
): Promise<SyncResult | null> {
	const customer = await db
		.select({ userId: billingCustomers.userId })
		.from(billingCustomers)
		.where(eq(billingCustomers.customerId, customerId))
		.get();
	if (!customer) return null;
	const { userId } = customer;
	const [{ data }, stored] = await Promise.all([
		billing.stripe.subscriptions.list({ customer: customerId, status: "all", limit: 100 }),
		db.select().from(billingSubscriptions).where(eq(billingSubscriptions.userId, userId)).all(),
	]);
	const before = new Map(stored.map((s) => [s.id, s]));
	let catalog = await readCatalog(billing, now);
	const productsOf = data.flatMap((s) => s.items.data.slice(0, 1).map((i) => idOf(i.price.product)));
	if (productsOf.some((id) => !catalog.planOf.has(id))) {
		// A product added since the catalog was read.
		billing.catalog = null;
		catalog = await readCatalog(billing, now);
	}
	const failed: string[] = [];
	const writes = data.flatMap((s) => {
		const item = s.items.data[0];
		const planId = item && catalog.planOf.get(idOf(item.price.product));
		const interval = item?.price.recurring?.interval;
		// Not a Pro subscription (the Stripe account may sell other things later).
		if (!item || !planId || !isBillingInterval(interval)) return [];
		const since = before.get(s.id)?.pastDueSince ?? null;
		const pastDueSince = s.status === "past_due" ? (since ?? now) : null;
		if (pastDueSince !== null && since === null) failed.push(s.id);
		const facts = {
			status: s.status,
			currentPeriodEnd: item.current_period_end * 1000,
			cancelAtPeriodEnd: s.cancel_at_period_end || s.cancel_at !== null,
			pastDueSince,
		};
		const row = { planId, interval, ...facts, proUntil: proUntil(facts), updatedAt: now };
		return [
			db
				.insert(billingSubscriptions)
				.values({ id: s.id, userId, ...row })
				.onConflictDoUpdate({
					target: billingSubscriptions.id,
					set: row,
					// Two webhooks at once: what was read earlier never replaces what was read later.
					setWhere: sql`${billingSubscriptions.updatedAt} <= ${now}`,
				}),
		];
	});
	const [first, ...rest] = writes;
	if (first) await db.batch([first, ...rest]);
	return { userId, failed };
}

export interface CurrentSubscription {
	readonly planId: string;
	readonly interval: BillingInterval;
	readonly status: string;
	readonly currentPeriodEnd: Millis;
	readonly cancelAtPeriodEnd: boolean;
	readonly proUntil: Millis;
}

/** @spec BILL-one */
export async function currentSubscription(db: Db, userId: string): Promise<CurrentSubscription | null> {
	const rows = await db
		.select({
			planId: billingSubscriptions.planId,
			interval: billingSubscriptions.interval,
			status: billingSubscriptions.status,
			currentPeriodEnd: billingSubscriptions.currentPeriodEnd,
			cancelAtPeriodEnd: billingSubscriptions.cancelAtPeriodEnd,
			proUntil: billingSubscriptions.proUntil,
		})
		.from(billingSubscriptions)
		.where(eq(billingSubscriptions.userId, userId))
		.orderBy(desc(billingSubscriptions.proUntil), desc(billingSubscriptions.updatedAt))
		.all();
	return rows.find((r) => isCurrentSubscription(r.status)) ?? null;
}

/** For the banner (BILL-grace): a renewal that failed and isn't paid yet. */
export async function failedRenewal(
	db: Db,
	userId: string,
	now: Millis = Date.now(),
): Promise<{ proUntil: Millis; active: boolean } | null> {
	const row = await db
		.select({ proUntil: billingSubscriptions.proUntil })
		.from(billingSubscriptions)
		.where(and(eq(billingSubscriptions.userId, userId), isNotNull(billingSubscriptions.pastDueSince)))
		.get();
	return row ? { proUntil: row.proUntil, active: row.proUntil > now } : null;
}

// ---------------------------------------------------------------------------
// Checkout and portal: both are Stripe's own pages

type BillingRejection = Rejection<"already_subscribed" | "not_for_sale" | "no_customer">;

const customerOf = (db: Db, userId: string) =>
	db
		.select({ id: billingCustomers.customerId })
		.from(billingCustomers)
		.where(eq(billingCustomers.userId, userId))
		.get();

async function ensureCustomer(
	db: Db,
	billing: Billing,
	user: { readonly id: string; readonly email: string },
	now: Millis,
): Promise<string> {
	const existing = await customerOf(db, user.id);
	if (existing) return existing.id;
	const created = await billing.stripe.customers.create(
		{ email: user.email, metadata: { user_id: user.id } },
		// Two clicks at once get the same customer.
		{ idempotencyKey: `claimsale-customer-${user.id}` },
	);
	await db
		.insert(billingCustomers)
		.values({ userId: user.id, customerId: created.id, createdAt: now })
		.onConflictDoNothing();
	return (await customerOf(db, user.id))?.id ?? created.id;
}

/**
 * Starts Stripe Checkout for a plan and returns its address.
 *
 * @spec BILL-one
 */
export async function startCheckout(
	db: Db,
	billing: Billing,
	user: { readonly id: string; readonly email: string },
	choice: { readonly planId: string; readonly interval: string },
	origin: string,
	now: Millis,
): Promise<Result<string, BillingRejection>> {
	const offer = (await listOffers(billing, now)).find(
		(o) => o.planId === choice.planId && o.interval === choice.interval,
	);
	if (!offer) return reject("not_for_sale", "That plan isn't available right now");
	const customer = await ensureCustomer(db, billing, user, now);
	await syncCustomer(db, billing, customer, now);
	if (await currentSubscription(db, user.id))
		return reject(
			"already_subscribed",
			"You already have a subscription. Change it under Manage subscription.",
		);
	// A checkout still open in another tab could be paid too.
	const open = await billing.stripe.checkout.sessions.list({ customer, status: "open", limit: 100 });
	await Promise.all(open.data.map((s) => billing.stripe.checkout.sessions.expire(s.id)));
	const session = await billing.stripe.checkout.sessions.create({
		mode: "subscription",
		customer,
		line_items: [{ price: offer.priceId, quantity: 1 }],
		// Stripe Tax needs the address the buyer types at checkout.
		automatic_tax: { enabled: true },
		customer_update: { address: "auto", name: "auto" },
		subscription_data: { metadata: { user_id: user.id } },
		success_url: `${origin}/me/billing?done=1`,
		cancel_url: `${origin}/me/billing`,
	});
	if (!session.url) throw new Error("Stripe returned a checkout without an address");
	return ok(session.url);
}

/** Stripe's portal: card, invoices, changing plan, cancelling. */
export async function openPortal(
	db: Db,
	billing: Billing,
	userId: string,
	origin: string,
): Promise<Result<string, BillingRejection>> {
	const customer = await customerOf(db, userId);
	if (!customer) return reject("no_customer", "You have no subscription yet");
	const session = await billing.stripe.billingPortal.sessions.create({
		customer: customer.id,
		return_url: `${origin}/me/billing?done=1`,
	});
	return ok(session.url);
}

/** The user is back from Stripe: read their state now, in case the webhook is slower than they are. */
export async function syncUser(
	db: Db,
	billing: Billing,
	userId: string,
	now: Millis,
): Promise<SyncResult | null> {
	const customer = await customerOf(db, userId);
	return customer ? syncCustomer(db, billing, customer.id, now) : null;
}

// ---------------------------------------------------------------------------
// Webhooks

/**
 * Checks a webhook's signature and returns whose subscriptions to read again: null when the
 * event isn't about a customer, undefined when the signature is wrong.
 *
 * @spec BILL-webhook
 */
export async function webhookCustomer(
	billing: Billing,
	body: string,
	signature: string | null,
): Promise<string | null | undefined> {
	let event: Stripe.Event;
	try {
		event = await billing.stripe.webhooks.constructEventAsync(
			body,
			signature ?? "",
			billing.webhookSecret,
			undefined,
			Stripe.createSubtleCryptoProvider(),
		);
	} catch {
		return undefined;
	}
	const object: object = event.data.object;
	const customer: unknown = Reflect.get(object, "customer");
	if (typeof customer === "string") return customer;
	const id: unknown = typeof customer === "object" && customer !== null ? Reflect.get(customer, "id") : null;
	return typeof id === "string" ? id : null;
}

/** What may be logged about a failed Stripe call: never the message, which can quote an email address. */
export function stripeErrorFacts(error: unknown): Record<string, string | number> {
	if (!(error instanceof Stripe.errors.StripeError))
		return { error: error instanceof Error ? error.name : "unknown" };
	return {
		error: error.type,
		...(error.code && { code: error.code }),
		...(error.statusCode && { status: error.statusCode }),
		...(error.requestId && { stripe_request_id: error.requestId }),
	};
}
