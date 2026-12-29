import { MINUTE, type Millis, type UserId } from "./common.ts";
import { CONDITIONS, conditionAtLeast, type Condition } from "./games.ts";
import { formatCents } from "./money.ts";

/**
 * Notifications (PLAN §5 "Notifications", D41, D61; milestone 9, WS-K). Pure: the engine's
 * queue consumer reads what a sale's committed events refer to, asks this module who is told
 * what, and writes `notifications` rows; the web Worker shows them under the bell. The same
 * copy (`describeNotification`) is used in the bell list and in emails.
 */

/** What a user can turn email off for. In-app notifications are always on. */
export const NOTIFICATION_CATEGORIES = [
	"purchases",
	"selling",
	"followed_sellers",
	"want_list",
	"messages",
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const CATEGORY_LABELS: Readonly<Record<NotificationCategory, { label: string; hint: string }>> = {
	purchases: {
		label: "Your claims and offers",
		hint: "Invoices (listing what you won), counters, payments and shipping; also problems paying for Pro",
	},
	selling: { label: "Your sales", hint: "New claims and offers, payments; batched every few minutes" },
	followed_sellers: { label: "Sellers you follow", hint: "New sales from them" },
	want_list: { label: "Want list matches", hint: "A card on your want list is listed in a public sale" },
	messages: {
		label: "Messages",
		hint: "Messages and replies to your questions, only when still unread after 10 minutes",
	},
};

export const NOTIFICATION_TYPES = [
	// Buyer side
	"claim_won",
	"claim_promoted",
	"offer_countered",
	"offer_declined",
	"win_rescinded",
	"rescind_resolved",
	"invoice_sent",
	"invoice_overdue",
	"payment_not_received",
	"payment_confirmed",
	"invoice_shipped",
	"pro_payment_failed",
	"invoice_adjusted",
	"feedback_opened",
	// Seller side (emailed as a digest)
	"seller_new_claim",
	"seller_new_offer",
	"seller_decision_needed",
	"seller_buyer_paid",
	"seller_takeback_requested",
	"seller_rescind_contested",
	"seller_rescind_resolved",
	"seller_new_question",
	"seller_feedback_opened",
	// Discovery
	"followed_sale_scheduled",
	"followed_sale_live",
	"want_list_match",
	// Messaging
	"new_message",
	"question_answered",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

const CATEGORY: Readonly<Record<NotificationType, NotificationCategory>> = {
	claim_won: "purchases",
	claim_promoted: "purchases",
	offer_countered: "purchases",
	offer_declined: "purchases",
	win_rescinded: "purchases",
	rescind_resolved: "purchases",
	invoice_sent: "purchases",
	invoice_overdue: "purchases",
	payment_not_received: "purchases",
	payment_confirmed: "purchases",
	invoice_shipped: "purchases",
	pro_payment_failed: "purchases",
	invoice_adjusted: "purchases",
	feedback_opened: "purchases",
	seller_new_claim: "selling",
	seller_new_offer: "selling",
	seller_decision_needed: "selling",
	seller_buyer_paid: "selling",
	seller_takeback_requested: "selling",
	seller_rescind_contested: "selling",
	seller_rescind_resolved: "selling",
	seller_new_question: "selling",
	seller_feedback_opened: "selling",
	followed_sale_scheduled: "followed_sellers",
	followed_sale_live: "followed_sellers",
	want_list_match: "want_list",
	new_message: "messages",
	question_answered: "messages",
};

export function categoryOf(type: NotificationType): NotificationCategory {
	return CATEGORY[type];
}

export function isNotificationType(value: string): value is NotificationType {
	return (NOTIFICATION_TYPES as readonly string[]).includes(value);
}

/** Flat values only, so a payload is safe to store as JSON and to render anywhere. */
export type NotificationPayload = Readonly<Record<string, string | number | null>>;

/** One notification to write. `dedupeKey` makes a redelivered queue message a no-op. */
export interface NotificationDraft {
	readonly userId: UserId;
	readonly type: NotificationType;
	readonly dedupeKey: string;
	readonly payload: NotificationPayload;
	/** A buyer's win: no email of its own; the invoice lists it (NOTIF-buyer-wins-invoice). */
	readonly holdForInvoice?: boolean;
}

// ---------------------------------------------------------------------------
// Email delivery decisions

/** How long a seller's activity collects before one digest email goes out. */
export const SELLER_DIGEST_WINDOW: Millis = 5 * MINUTE;
/** A message is emailed only if it is still unread this long after it was sent (PLAN §3 Messaging). */
export const MESSAGE_EMAIL_DELAY: Millis = 10 * MINUTE;

/** `held`: a win, which isn't emailed on its own; the invoice email lists it (NOTIF-buyer-wins-invoice). */
export type EmailStatus = "pending" | "batched" | "held" | "sent" | "off" | "skipped" | "failed";

export interface Recipient {
	readonly emailVerified: boolean;
	/** Categories the user turned email off for. */
	readonly emailOff: ReadonlySet<NotificationCategory>;
}

/**
 * Whether and when a notification is emailed.
 *
 * @spec NOTIF-preferences — email only for categories the user left on, only to a verified address;
 * the in-app notification is written either way.
 * @spec NOTIF-seller-batch — seller activity waits for the digest; messages wait for the unread delay.
 * @spec NOTIF-buyer-wins-invoice — a win is held; the buyer hears by email once, from the invoice.
 */
export function emailPlan(
	type: NotificationType,
	recipient: Recipient,
	now: Millis,
	holdForInvoice = false,
): { readonly status: EmailStatus; readonly dueAt: Millis | null } {
	const category = categoryOf(type);
	if (recipient.emailOff.has(category)) return { status: "off", dueAt: null };
	if (!recipient.emailVerified) return { status: "skipped", dueAt: null };
	if (holdForInvoice) return { status: "held", dueAt: null };
	if (category === "selling") return { status: "batched", dueAt: now + SELLER_DIGEST_WINDOW };
	if (category === "messages") return { status: "pending", dueAt: now + MESSAGE_EMAIL_DELAY };
	return { status: "pending", dueAt: null };
}

/** Reads a stored payload (JSON), keeping only flat string, number and null values. */
export function parseNotificationPayload(stored: unknown): NotificationPayload {
	let value: unknown = stored;
	if (typeof stored === "string") {
		try {
			value = JSON.parse(stored);
		} catch {
			return {};
		}
	}
	if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
	return Object.fromEntries(
		Object.entries(value).filter(
			(entry): entry is [string, string | number | null] =>
				typeof entry[1] === "string" || typeof entry[1] === "number" || entry[1] === null,
		),
	);
}

/** Reads the stored preference (a JSON array of categories), ignoring anything unknown. */
export function parseEmailOff(stored: unknown): Set<NotificationCategory> {
	let value: unknown = stored;
	if (typeof stored === "string") {
		try {
			value = JSON.parse(stored);
		} catch {
			return new Set();
		}
	}
	if (!Array.isArray(value)) return new Set();
	return new Set(
		value.filter((v): v is NotificationCategory =>
			(NOTIFICATION_CATEGORIES as readonly unknown[]).includes(v),
		),
	);
}

// ---------------------------------------------------------------------------
// Sale events → notifications

/** What the consumer read from D1 about the things a batch of events refers to. */
export interface SaleEventContext {
	readonly sale: {
		readonly id: string;
		readonly slug: string;
		readonly title: string;
		readonly sellerId: UserId;
		readonly visibility: string;
		readonly liveAt: Millis | null;
		/** The sale's status now; `listings_changed` matches want lists only while it's open. */
		readonly status?: string;
	};
	readonly entries: ReadonlyMap<string, { readonly buyerId: UserId; readonly kind: "claim" | "offer" }>;
	readonly items: ReadonlyMap<string, { readonly title: string; readonly soldOut?: boolean }>;
	readonly invoices: ReadonlyMap<
		string,
		{
			readonly buyerId: UserId;
			readonly totalCents: number;
			readonly adjustmentCents?: number;
			readonly adjustmentReason?: string | null;
		}
	>;
}

/** Follow-up work a batch of events asks for, beyond direct notifications. */
export interface SaleEventFollowUps {
	/** Tell the seller's followers (SM-2-go-live-alarm, followers part). */
	readonly followers: "scheduled" | "live" | null;
	/** Match the sale's listings against want lists (TCG-want-list-notify). */
	readonly matchWantLists: boolean;
	/** Send the invite list its emails (allowlist invites, deferred from WS-A). */
	readonly sendInvites: boolean;
}

/** The IDs a batch of events refers to, so the consumer knows what to read. */
export function referencedIds(events: readonly unknown[]): {
	entryIds: string[];
	itemIds: string[];
	invoiceIds: string[];
} {
	const entryIds = new Set<string>();
	const itemIds = new Set<string>();
	const invoiceIds = new Set<string>();
	for (const event of events) {
		const e = asRecord(event);
		if (typeof e["entryId"] === "string") entryIds.add(e["entryId"]);
		if (typeof e["itemId"] === "string") itemIds.add(e["itemId"]);
		if (typeof e["invoiceId"] === "string") invoiceIds.add(e["invoiceId"]);
	}
	return { entryIds: [...entryIds], itemIds: [...itemIds], invoiceIds: [...invoiceIds] };
}

const asRecord = (value: unknown): Record<string, unknown> =>
	typeof value === "object" && value !== null ? Object.fromEntries(Object.entries(value)) : {};

const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
const num = (value: unknown): number | null =>
	typeof value === "number" && Number.isFinite(value) ? value : null;

/**
 * Who is told what about one committed batch of a sale's events. `keyPrefix` identifies the
 * batch (the queue message), so a redelivered batch maps to the same keys.
 *
 * @spec NOTIF-idempotent — every draft's key is derived from the batch and the event's position.
 * @spec SM-2-go-live-alarm — going live (and scheduling) asks for the followers to be told.
 * @spec NOTIF-buyer-wins-invoice — wins and promotions are held: nobody has won until the seller
 * sends the invoice, whose email lists everything.
 */
export function notificationsForSaleEvents(
	events: readonly unknown[],
	context: SaleEventContext,
	keyPrefix: string,
): { drafts: NotificationDraft[]; followUps: SaleEventFollowUps } {
	const { sale } = context;
	const drafts: NotificationDraft[] = [];
	const base = { saleId: sale.id, saleSlug: sale.slug, saleTitle: sale.title };
	let followers: SaleEventFollowUps["followers"] = null;
	let published = false;
	let listingsChanged = false;
	const types = new Set(events.map((e) => str(asRecord(e)["type"])));
	// A seller's rescind commits winner_removed and rescind_recorded; the buyer hears it once, from
	// rescind_recorded, which says whether they're asked to agree (SM-4.3.1-mutual).
	const recorded = new Set(
		events.flatMap((e) =>
			str(asRecord(e)["type"]) === "rescind_recorded" ? [str(asRecord(e)["entryId"])] : [],
		),
	);

	events.forEach((raw, index) => {
		const e = asRecord(raw);
		const dedupeKey = `${keyPrefix}:${index}`;
		const itemId = str(e["itemId"]);
		const item = itemId ? { itemId, itemTitle: context.items.get(itemId)?.title ?? "an item" } : {};
		const entry = str(e["entryId"]) ? context.entries.get(str(e["entryId"])!) : undefined;
		const invoiceId = str(e["invoiceId"]);
		const invoice = invoiceId ? context.invoices.get(invoiceId) : undefined;
		const push = (
			userId: UserId | undefined | null,
			type: NotificationType,
			payload: NotificationPayload,
			holdForInvoice = false,
		) => {
			if (!userId) return;
			const draft = { userId, type, dedupeKey, payload: { ...base, ...item, ...payload } };
			drafts.push(holdForInvoice ? { ...draft, holdForInvoice } : draft);
		};
		switch (e["type"]) {
			case "entry_won":
				push(
					str(e["buyerId"]),
					e["via"] === "promotion" ? "claim_promoted" : "claim_won",
					{ amountCents: num(e["amountCents"]), kind: entry?.kind ?? "claim" },
					true,
				);
				break;
			case "counter_sent":
				push(entry?.buyerId, "offer_countered", {
					amountCents: num(e["amountCents"]),
					expiresAt: num(e["expiresAt"]),
				});
				break;
			case "entry_ended":
				if (e["status"] === "declined") push(entry?.buyerId, "offer_declined", {});
				break;
			case "winner_removed":
				if (e["by"] === "seller" && !recorded.has(str(e["entryId"])))
					push(str(e["buyerId"]), "win_rescinded", { reasonCode: str(e["reasonCode"]) });
				break;
			case "rescind_recorded":
				push(str(e["buyerId"]) ?? entry?.buyerId, "win_rescinded", {
					reasonCode: str(e["reasonCode"]),
					rescindId: str(e["rescindId"]),
					phase: str(e["phase"]),
				});
				break;
			case "rescind_contested":
			case "rescind_mutual_disputed":
				push(sale.sellerId, "seller_rescind_contested", { rescindId: str(e["rescindId"]) });
				break;
			case "rescind_resolved": {
				const resolved = { rescindId: str(e["rescindId"]), fault: str(e["fault"]) };
				push(entry?.buyerId, "rescind_resolved", resolved);
				push(sale.sellerId, "seller_rescind_resolved", resolved);
				break;
			}
			case "entry_placed":
				if (entry) push(sale.sellerId, entry.kind === "offer" ? "seller_new_offer" : "seller_new_claim", {});
				break;
			case "entry_reopened":
				push(sale.sellerId, "seller_decision_needed", { reason: "counter_accepted" });
				break;
			case "seller_notified":
				// New claims and offers are told by entry_placed; this one has no entry of its own.
				if (e["reason"] === "backup_below_asking")
					push(sale.sellerId, "seller_decision_needed", { reason: "backup_below_asking" });
				break;
			case "takeback_requested":
				push(sale.sellerId, "seller_takeback_requested", {});
				break;
			case "invoice_sent":
				push(invoice?.buyerId, "invoice_sent", {
					invoiceId,
					totalCents: invoice?.totalCents ?? null,
					dueAt: num(e["dueAt"]),
					...(invoice?.adjustmentCents
						? { adjustmentCents: invoice.adjustmentCents, adjustmentReason: invoice.adjustmentReason ?? null }
						: {}),
				});
				break;
			case "invoice_adjusted":
				// A draft's adjustment is told by the invoice itself (SM-6-adjustment).
				if (e["afterSend"] === true)
					push(invoice?.buyerId, "invoice_adjusted", {
						invoiceId,
						totalCents: invoice?.totalCents ?? null,
					});
				break;
			case "feedback_opened":
				push(invoice?.buyerId, "feedback_opened", { invoiceId });
				if (invoice) push(sale.sellerId, "seller_feedback_opened", { invoiceId });
				break;
			case "invoice_overdue":
				push(invoice?.buyerId, "invoice_overdue", { invoiceId });
				break;
			case "payment_not_received":
				push(invoice?.buyerId, "payment_not_received", { invoiceId });
				break;
			case "payment_confirmed":
				push(invoice?.buyerId, "payment_confirmed", { invoiceId });
				break;
			case "invoice_shipped":
				push(invoice?.buyerId, "invoice_shipped", { invoiceId });
				break;
			case "buyer_marked_paid":
				push(sale.sellerId, "seller_buyer_paid", { invoiceId, totalCents: invoice?.totalCents ?? null });
				break;
			case "followers_notified":
				followers = types.has("sale_live") ? "live" : "scheduled";
				break;
			case "sale_scheduled":
			case "sale_live":
				published = true;
				break;
			case "listings_changed":
				listingsChanged = true;
				break;
			default:
				break;
		}
	});
	const open = sale.status === "scheduled" || sale.status === "live";
	return {
		drafts,
		followUps: {
			followers: sale.visibility === "public" ? followers : null,
			// TCG-want-list-notify: at publish, and again when items are added or repriced later.
			matchWantLists: (published || (listingsChanged && open)) && sale.visibility === "public",
			sendInvites: published && sale.visibility === "private",
		},
	};
}

/**
 * A followed seller's new sale. Followers of a public sale only: unlisted and private sales
 * are shared by their seller, never announced (D5, D56). An unlisted sale's notifications go
 * only to the people in it: its buyers and its seller (D69).
 *
 * @spec SM-2-go-live-alarm — every follower gets one notification per phase (scheduled, live).
 */
export function followerNotifications(
	sale: SaleEventContext["sale"] & { readonly sellerName: string },
	followerIds: readonly UserId[],
	phase: "scheduled" | "live",
): NotificationDraft[] {
	return followerIds
		.filter((id) => id !== sale.sellerId)
		.map((userId) => ({
			userId,
			type: phase === "live" ? "followed_sale_live" : "followed_sale_scheduled",
			dedupeKey: `follow:${sale.id}:${phase}:${userId}`,
			payload: {
				saleId: sale.id,
				saleSlug: sale.slug,
				saleTitle: sale.title,
				sellerName: sale.sellerName,
				liveAt: sale.liveAt,
			},
		}));
}

// ---------------------------------------------------------------------------
// Want lists (D61)

export interface WantListEntry {
	readonly id: string;
	readonly userId: UserId;
	readonly productId: number;
	readonly finish: string | null;
	readonly maxPriceCents: number | null;
	readonly minCondition: string | null;
	readonly language: string | null;
}

export interface Listing {
	readonly itemId: string;
	readonly title: string;
	readonly catalogProductId: string | null;
	readonly kind: string;
	readonly finish: string | null;
	readonly condition: string | null;
	readonly language: string | null;
	readonly priceCents: number;
}

const isCondition = (value: string | null): value is Condition =>
	value !== null && (CONDITIONS as readonly string[]).includes(value);

/**
 * Whether a listing satisfies a want-list entry. A blank want field matches anything; an item
 * with no language is English; sealed product has no condition, so it passes a condition minimum.
 *
 * @spec TCG-want-list-notify — product, finish, condition ≥ minimum, price ≤ maximum (and language).
 */
export function matchesWant(want: WantListEntry, listing: Listing): boolean {
	if (listing.catalogProductId !== String(want.productId)) return false;
	if (want.finish !== null && listing.finish !== want.finish) return false;
	if (want.language !== null && (listing.language ?? "en") !== want.language) return false;
	if (want.maxPriceCents !== null && listing.priceCents > want.maxPriceCents) return false;
	if (want.minCondition !== null && isCondition(want.minCondition) && listing.kind !== "sealed") {
		if (!isCondition(listing.condition) || !conditionAtLeast(listing.condition, want.minCondition))
			return false;
	}
	return true;
}

/**
 * Want-list notifications for a public sale's listings. The key is the want-list entry and the
 * item, so its owner is told once, however often the sale is re-checked.
 *
 * @spec TCG-want-list-notify — each match notifies its owner once; never the seller about their own sale.
 */
export function wantListNotifications(
	sale: SaleEventContext["sale"],
	wants: readonly WantListEntry[],
	listings: readonly Listing[],
): NotificationDraft[] {
	const drafts: NotificationDraft[] = [];
	for (const want of wants) {
		if (want.userId === sale.sellerId) continue;
		for (const listing of listings) {
			if (!matchesWant(want, listing)) continue;
			drafts.push({
				userId: want.userId,
				type: "want_list_match",
				dedupeKey: `want:${want.id}:${listing.itemId}`,
				payload: {
					saleId: sale.id,
					saleSlug: sale.slug,
					saleTitle: sale.title,
					itemId: listing.itemId,
					itemTitle: listing.title,
					priceCents: listing.priceCents,
					liveAt: sale.liveAt,
				},
			});
		}
	}
	return drafts;
}

// ---------------------------------------------------------------------------
// Copy

export interface NotificationCopy {
	/** One line: the bell list's title and the email subject. */
	readonly title: string;
	readonly body: string;
	/** A site-relative link. */
	readonly path: string;
	readonly action: string;
}

const text = (payload: NotificationPayload, key: string, fallback = ""): string => {
	const value = payload[key];
	return typeof value === "string" ? value : fallback;
};
const money = (payload: NotificationPayload, key: string): string => {
	const value = payload[key];
	return typeof value === "number" ? formatCents(value) : "";
};
const quoted = (value: string) => `“${value}”`;

/** The copy of a stored row: its type may be from newer code, its payload is JSON. */
export function describeStoredNotification(type: string, payload: unknown): NotificationCopy {
	return isNotificationType(type)
		? describeNotification(type, parseNotificationPayload(payload))
		: {
				title: "ClaimSale update",
				body: "You have a new notification.",
				path: "/me/notifications",
				action: "Open",
			};
}

const faultPhrase = (payload: NotificationPayload): string => {
	switch (payload["fault"]) {
		case "buyer":
			return "it was the buyer's fault";
		case "seller":
			return "it was the seller's fault";
		default:
			return "no one at fault";
	}
};

/** What a notification says: buyers' invoice links go to /me/invoices, rescinds to /me/rescinds. */
export function describeNotification(type: NotificationType, payload: NotificationPayload): NotificationCopy {
	const sale = quoted(text(payload, "saleTitle", "a sale"));
	const item = quoted(text(payload, "itemTitle", "an item"));
	const salePath = `/s/${text(payload, "saleSlug")}`;
	const itemPath = payload["itemId"] ? `${salePath}/i/${text(payload, "itemId")}` : salePath;
	const sellerPath = `/sell/${text(payload, "saleId")}`;
	const invoicePath = payload["invoiceId"] ? `/me/invoices/${text(payload, "invoiceId")}` : "/me/invoices";
	switch (type) {
		case "claim_won":
			return {
				title: `You claimed ${item}`,
				body: `${payload["kind"] === "offer" ? "The seller accepted your offer on" : "You're first in line for"} ${item} in ${sale}${typeof payload["amountCents"] !== "number" ? "" : ` at ${money(payload, "amountCents")}`}. It's yours once the seller finalizes the sale and sends invoices.`,
				path: itemPath,
				action: "View the item",
			};
		case "claim_promoted":
			return {
				title: `You moved up: you hold ${item}`,
				body: `A unit of ${item} in ${sale} passed to you from the backup queue${typeof payload["amountCents"] !== "number" ? "" : ` at ${money(payload, "amountCents")}`}.`,
				path: itemPath,
				action: "View the item",
			};
		case "offer_countered":
			return {
				title: `Counter offer on ${item}`,
				body: `The seller countered your offer on ${item} in ${sale} with ${money(payload, "amountCents")}. Answer within 24 hours.`,
				path: itemPath,
				action: "Answer the counter",
			};
		case "offer_declined":
			return {
				title: `Offer declined on ${item}`,
				body: `Your offer on ${item} in ${sale} was declined.`,
				path: itemPath,
				action: "View the item",
			};
		case "win_rescinded":
			return payload["phase"] === "awaiting_buyer"
				? {
						title: `The seller asks to cancel your win on ${item}`,
						body: `The seller of ${sale} asked to cancel your win on ${item} by mutual agreement. Agree or dispute it within 72 hours.`,
						path: "/me/rescinds",
						action: "Answer the seller",
					}
				: {
						title: `The seller rescinded your win on ${item}`,
						body: `The seller of ${sale} rescinded your win on ${item}. See the reason, and contest it if it's wrong.`,
						path: "/me/rescinds",
						action: "See the reason",
					};
		case "rescind_resolved":
			return {
				title: `An admin decided the rescind of ${item}`,
				body: `An admin reviewed the rescind of your win on ${item} in ${sale} and found ${faultPhrase(payload)}.`,
				path: "/me/rescinds",
				action: "See the decision",
			};
		case "invoice_sent":
			return {
				title: `Invoice from ${sale}`,
				body: `Your invoice${typeof payload["totalCents"] !== "number" ? "" : ` for ${money(payload, "totalCents")}`} is ready. Pick shipping and pay the seller before the deadline.`,
				path: invoicePath,
				action: "View the invoice",
			};
		case "pro_payment_failed":
			return {
				title: "Your Pro payment didn't go through",
				body: "Update your card within 7 days to keep Pro.",
				path: "/me/billing",
				action: "Update your card",
			};
		case "invoice_overdue":
			return {
				title: `Your invoice from ${sale} is overdue`,
				body: `The payment deadline passed. Pay now or message the seller, or the seller may rescind your wins.`,
				path: invoicePath,
				action: "View the invoice",
			};
		case "payment_not_received":
			return {
				title: `The seller hasn't received your payment for ${sale}`,
				body: `The seller marked your payment as not received. Check the payment and message the seller.`,
				path: invoicePath,
				action: "View the invoice",
			};
		case "payment_confirmed":
			return {
				title: `Payment confirmed for ${sale}`,
				body: `The seller confirmed your payment. You'll hear from us when it ships.`,
				path: invoicePath,
				action: "View the invoice",
			};
		case "invoice_shipped":
			return {
				title: `Your order from ${sale} shipped`,
				body: `The seller marked your order as shipped. Confirm when it arrives.`,
				path: invoicePath,
				action: "View the order",
			};
		case "invoice_adjusted":
			return {
				title: `Your invoice from ${sale} went down`,
				body: `The seller adjusted your invoice${typeof payload["totalCents"] !== "number" ? "" : `. The new total is ${money(payload, "totalCents")} before shipping`}.`,
				path: invoicePath,
				action: "View the invoice",
			};
		case "feedback_opened":
			return {
				title: `How did ${sale} go?`,
				body: `Your order is complete. Leave feedback for the seller; it shows on their profile.`,
				path: `${invoicePath}#feedback`,
				action: "Leave feedback",
			};
		case "seller_feedback_opened":
			return {
				title: `Order complete in ${sale}`,
				body: `An order in ${sale} is complete. Leave feedback for the buyer; it shows on their profile.`,
				path: payload["invoiceId"]
					? `${sellerPath}/invoices/${text(payload, "invoiceId")}#feedback`
					: `${sellerPath}/buyers`,
				action: "Leave feedback",
			};
		case "seller_new_claim":
			return {
				title: `New claim on ${item}`,
				body: `Someone claimed ${item} in ${sale}.`,
				path: sellerPath,
				action: "Open the sale",
			};
		case "seller_new_offer":
			return {
				title: `New offer on ${item}`,
				body: `Someone made an offer on ${item} in ${sale}.`,
				path: sellerPath,
				action: "Review offers",
			};
		case "seller_decision_needed":
			return {
				title: `Decision needed on ${item}`,
				body:
					payload["reason"] === "counter_accepted"
						? `A buyer accepted your counter on ${item} in ${sale}.`
						: `The next backup on ${item} in ${sale} is below asking. Award it or pass.`,
				path: sellerPath,
				action: "Open the sale",
			};
		case "seller_buyer_paid":
			return {
				title: `A buyer says they paid for ${sale}`,
				body: `Check your payment app and confirm the payment${typeof payload["totalCents"] !== "number" ? "" : ` of ${money(payload, "totalCents")}`}.`,
				path: `${sellerPath}/invoices`,
				action: "Open the sale",
			};
		case "seller_takeback_requested":
			return {
				title: `Take-back request on ${item}`,
				body: `A buyer asked to give back ${item} in ${sale}. Approve or deny it.`,
				path: sellerPath,
				action: "Open the sale",
			};
		case "seller_rescind_contested":
			return {
				title: `A buyer contested your rescind of ${item}`,
				body: `The buyer contested your rescind of ${item} in ${sale}. An admin will review it; you'll hear the decision.`,
				path: `${sellerPath}/manage`,
				action: "Open the control room",
			};
		case "seller_rescind_resolved":
			return {
				title: `An admin decided your rescind of ${item}`,
				body: `An admin reviewed your rescind of ${item} in ${sale} and found ${faultPhrase(payload)}.`,
				path: `${sellerPath}/manage`,
				action: "Open the control room",
			};
		case "seller_new_question":
			return {
				title: `New question about ${item}`,
				body: `Someone posted in the questions about ${item} in ${sale}.`,
				path: `${itemPath}#questions`,
				action: "Answer it",
			};
		case "question_answered":
			return {
				title: `New reply to your question about ${item}`,
				body: `${payload["fromSeller"] === 1 ? "The seller" : "Someone"} replied to your question about ${item} in ${sale}.`,
				path: `${itemPath}#questions`,
				action: "Read the reply",
			};
		case "followed_sale_scheduled":
			return {
				title: `${text(payload, "sellerName", "A seller you follow")} scheduled a new sale`,
				body: `${sale}${typeof payload["liveAt"] === "number" ? ` goes live ${new Date(payload["liveAt"]).toUTCString()}` : " goes live soon"}.`,
				path: salePath,
				action: "Preview the sale",
			};
		case "followed_sale_live":
			return {
				title: `${sale} is live`,
				body: `${text(payload, "sellerName", "A seller you follow")}'s sale is open for claims now.`,
				path: salePath,
				action: "Shop the sale",
			};
		case "want_list_match":
			return {
				title: `Want list match: ${item}`,
				body: `${item} is listed for ${money(payload, "priceCents")} in ${sale}.`,
				path: itemPath,
				action: "View the listing",
			};
		case "new_message":
			return {
				title: `New message from ${text(payload, "senderName", "someone")}`,
				body: `You have an unread message about ${sale}.`,
				path: `/me/messages/${text(payload, "conversationId")}`,
				action: "Read it",
			};
		default:
			// A type written by newer code than this (rows outlive deploys).
			return {
				title: "ClaimSale update",
				body: "You have a new notification.",
				path: "/me/notifications",
				action: "Open",
			};
	}
}

/**
 * One email for a seller's batched activity: counts per kind, newest sales first.
 *
 * @spec NOTIF-seller-batch — "12 new claims in the last 5 minutes" instead of an email per claim.
 */
export function sellerDigest(rows: ReadonlyArray<{ type: NotificationType; payload: NotificationPayload }>): {
	subject: string;
	lines: string[];
	path: string;
} {
	const bySale = new Map<string, { title: string; saleId: string; counts: Map<NotificationType, number> }>();
	for (const row of rows) {
		const saleId = text(row.payload, "saleId");
		const entry = bySale.get(saleId) ?? {
			title: text(row.payload, "saleTitle", "your sale"),
			saleId,
			counts: new Map(),
		};
		entry.counts.set(row.type, (entry.counts.get(row.type) ?? 0) + 1);
		bySale.set(saleId, entry);
	}
	const lines: string[] = [];
	for (const sale of bySale.values()) {
		const parts = [...sale.counts].map(([type, n]) => digestPhrase(type, n));
		lines.push(`${quoted(sale.title)}: ${parts.join(", ")}`);
	}
	const claims = rows.filter((r) => r.type === "seller_new_claim").length;
	const subject =
		rows.length === claims
			? `${claims} new ${claims === 1 ? "claim" : "claims"} in the last few minutes`
			: `${rows.length} updates on your ${bySale.size === 1 ? "sale" : "sales"}`;
	const only = bySale.size === 1 ? [...bySale.values()][0] : undefined;
	return { subject, lines, path: only ? `/sell/${only.saleId}` : "/sell" };
}

/** One line of a sent invoice. */
export interface InvoiceLineCopy {
	readonly description: string;
	readonly amountCents: number;
}

/**
 * The invoice email: the one email that tells a buyer what they won in a sale. Lines of the
 * same item are grouped ("2 × “Blue-Eyes”: $80.00 ($40.00 each)"), then the total.
 *
 * @spec NOTIF-buyer-wins-invoice — one email listing everything won, not one per item.
 */
export function invoiceEmailCopy(
	payload: NotificationPayload,
	lines: readonly InvoiceLineCopy[],
): { subject: string; heading: string; lines: string[] } {
	const sale = quoted(text(payload, "saleTitle", "a sale"));
	const byItem = new Map<string, number[]>();
	for (const line of lines) {
		const amounts = byItem.get(line.description) ?? [];
		amounts.push(line.amountCents);
		byItem.set(line.description, amounts);
	}
	const grouped = [...byItem].map(([description, amounts]) => {
		const sum = amounts.reduce((a, b) => a + b, 0);
		if (amounts.length === 1) return `${quoted(description)}: ${formatCents(sum)}`;
		const each = amounts.every((a) => a === amounts[0]) ? ` (${formatCents(amounts[0] ?? 0)} each)` : "";
		return `${amounts.length} × ${quoted(description)}: ${formatCents(sum)}${each}`;
	});
	const adjustment = typeof payload["adjustmentCents"] === "number" ? payload["adjustmentCents"] : 0;
	if (adjustment !== 0) {
		const reason = text(payload, "adjustmentReason");
		grouped.push(
			`${adjustment < 0 ? "Discount" : "Extra charge"}${reason ? ` (${reason})` : ""}: ${adjustment < 0 ? "−" : ""}${formatCents(Math.abs(adjustment))}`,
		);
	}
	const subtotal = Math.max(0, lines.reduce((sum, l) => sum + l.amountCents, 0) + adjustment);
	const n = lines.length;
	return {
		subject: `You won ${n} ${n === 1 ? "item" : "items"} in ${sale}`,
		heading: `The seller finalized ${sale}. Here's everything you won: ${formatCents(subtotal)} before shipping. Pick shipping and pay the seller before the deadline.`,
		lines: grouped,
	};
}

function digestPhrase(type: NotificationType, n: number): string {
	const plural = (one: string, many: string) => `${n} ${n === 1 ? one : many}`;
	switch (type) {
		case "seller_new_claim":
			return plural("new claim", "new claims");
		case "seller_new_offer":
			return plural("new offer", "new offers");
		case "seller_decision_needed":
			return plural("decision needed", "decisions needed");
		case "seller_buyer_paid":
			return plural("payment to confirm", "payments to confirm");
		case "seller_takeback_requested":
			return plural("take-back request", "take-back requests");
		case "seller_rescind_contested":
			return plural("contested rescind", "contested rescinds");
		case "seller_rescind_resolved":
			return plural("rescind decided", "rescinds decided");
		case "seller_new_question":
			return plural("new question", "new questions");
		case "seller_feedback_opened":
			return plural("completed order", "completed orders");
		default:
			return plural("update", "updates");
	}
}
