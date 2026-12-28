import type { ItemKind } from "./attributes.ts";
import {
	assertCents,
	ok,
	reject,
	type Actor,
	type Millis,
	type Rejection,
	type Result,
	type Tier,
	type UserId,
} from "./common.ts";
import type { Cents } from "./money.ts";
import { AUTOCOMPLETE_AFTER, TRACKING_THRESHOLD } from "./plans.ts";
import type { SaleStatus } from "./sale.ts";

/** Invoices (STATE_MACHINES §6): one buyer's wins in one sale. */

export type InvoiceStatus =
	| "draft"
	| "sent"
	| "overdue"
	| "buyer_paid"
	| "paid"
	| "shipped"
	| "completed"
	| "cancelled";

export interface InvoiceLine {
	readonly entryId: string;
	readonly description: string;
	readonly amountCents: Cents;
	readonly refundOwed: boolean;
}

export interface ShippingOption {
	readonly id: string;
	readonly label: string;
	readonly priceCents: Cents;
	readonly tracked: boolean;
	/** Free once the invoice's subtotal reaches this; absent when it's never free (SM-6-free-shipping). */
	readonly freeOverCents?: Cents;
}

export interface Invoice {
	readonly id: string;
	readonly buyerId: UserId;
	readonly sellerId: UserId;
	readonly sellerTier: Tier;
	readonly status: InvoiceStatus;
	readonly lines: readonly InvoiceLine[];
	readonly shippingCents: Cents;
	/** Seller adjustments (discounts are negative); the total never goes below zero. */
	readonly adjustmentCents: number;
	/** What the adjustment is for, shown to the buyer; null without one. */
	readonly adjustmentReason: string | null;
	readonly shippingOptionId: string | null;
	readonly paymentRef: string | null;
	readonly tracking: { readonly carrier: string; readonly number: string } | null;
	readonly sentAt: Millis | null;
	readonly dueAt: Millis | null;
	readonly paidAt: Millis | null;
	readonly shippedAt: Millis | null;
	readonly completedAt: Millis | null;
	/** Recorded when the invoice becomes `paid` (feeds the fee ledger). */
	readonly gmvCents: Cents | null;
}

export type InvoiceEvent =
	| { readonly type: "invoice_created"; readonly invoiceId: string }
	| { readonly type: "line_added"; readonly invoiceId: string; readonly entryId: string }
	| { readonly type: "invoice_sent"; readonly dueAt: Millis }
	| {
			readonly type: "invoice_adjusted";
			readonly fromCents: number;
			readonly toCents: number;
			/** The buyer already has this invoice, so they're told. */
			readonly afterSend: boolean;
	  }
	| { readonly type: "invoice_overdue" }
	| { readonly type: "auto_rescind_requested"; readonly entryIds: readonly string[] }
	| { readonly type: "buyer_marked_paid" }
	| { readonly type: "payment_confirmed"; readonly gmvCents: Cents }
	| { readonly type: "payment_not_received" }
	| { readonly type: "invoice_shipped" }
	| { readonly type: "tracking_replaced"; readonly previous: string }
	| { readonly type: "invoice_completed"; readonly by: "buyer" | "auto" }
	| { readonly type: "feedback_opened" }
	| { readonly type: "line_removed"; readonly entryId: string }
	| { readonly type: "line_refund_owed"; readonly entryId: string }
	| { readonly type: "invoice_cancelled" };

export type InvoiceRejection = Rejection<
	| "not_allowed"
	| "invalid_status"
	| "sale_not_closed"
	| "unknown_shipping_option"
	| "tracking_required"
	| "not_due"
	| "line_not_found"
	| "duplicate_line"
	| "invalid_adjustment"
>;

export interface InvoiceTransition {
	readonly invoice: Invoice;
	readonly events: readonly InvoiceEvent[];
}

type InvoiceResult = Result<InvoiceTransition, InvoiceRejection>;

const done = (invoice: Invoice, events: InvoiceEvent[]): InvoiceResult => ok({ invoice, events });

/**
 * The invoice number buyers, exports and shipping tools see: `CS-` and the seller's
 * running number (`invoices.invoice_number`). The tracking re-import matches it back.
 */
export const invoiceNumberLabel = (number: number | null, invoiceId: string): string =>
	number === null ? invoiceId : `CS-${number}`;

/** Lines that still count toward the total (refund-owed lines were taken back after payment). */
export function subtotal(invoice: Invoice): Cents {
	return invoice.lines.reduce((sum, line) => (line.refundOwed ? sum : sum + line.amountCents), 0);
}

/** Subtotal + shipping + adjustments, never below zero. */
export function total(invoice: Invoice): Cents {
	return Math.max(0, subtotal(invoice) + invoice.shippingCents + invoice.adjustmentCents);
}

/**
 * What an option costs on an invoice with this subtotal.
 *
 * @spec SM-6-free-shipping — free once the subtotal of the items (before discounts) reaches
 * the option's threshold.
 */
export function priceShipping(option: ShippingOption, subtotalCents: Cents): ShippingOption {
	const free = option.freeOverCents !== undefined && subtotalCents >= option.freeOverCents;
	return free ? { ...option, priceCents: 0 } : option;
}

/**
 * The shipping options a buyer can pick, at the price they'd pay.
 *
 * @spec SM-6-shipping-threshold — untracked options are hidden above $20 (free sellers) or $40 (Pro).
 * @spec SM-6-free-shipping
 */
export function availableShipping(
	menu: readonly ShippingOption[],
	subtotalCents: Cents,
	sellerTier: Tier,
): ShippingOption[] {
	return menu
		.filter((option) => option.tracked || subtotalCents <= TRACKING_THRESHOLD[sellerTier])
		.map((option) => priceShipping(option, subtotalCents));
}

/** Whether shipping this invoice needs a tracking number (D15). */
export function trackingRequired(invoice: Invoice): boolean {
	return subtotal(invoice) > TRACKING_THRESHOLD[invoice.sellerTier];
}

/** @spec TCG-tracked-graded-sealed */
export const requiresTrackedShipping = (kind: ItemKind): boolean => kind === "graded" || kind === "sealed";

/**
 * The shipping options a buyer can pick for an invoice, given the kinds of its items.
 *
 * @spec TCG-tracked-graded-sealed
 *
 * Graded singles and sealed product always ship tracked, whatever the seller's
 * threshold; otherwise the usual threshold applies (SM-6-shipping-threshold).
 */
export function shippingOptionsFor(
	menu: readonly ShippingOption[],
	subtotalCents: Cents,
	sellerTier: Tier,
	kinds: readonly ItemKind[],
): ShippingOption[] {
	if (kinds.some(requiresTrackedShipping))
		return menu.filter((option) => option.tracked).map((option) => priceShipping(option, subtotalCents));
	return availableShipping(menu, subtotalCents, sellerTier);
}

/**
 * Whether shipping the invoice needs a tracking number.
 *
 * @spec TCG-tracked-graded-sealed
 */
export function trackingRequiredFor(invoice: Invoice, kinds: readonly ItemKind[]): boolean {
	return kinds.some(requiresTrackedShipping) || trackingRequired(invoice);
}

export function newInvoice(id: string, buyerId: UserId, sellerId: UserId, sellerTier: Tier): Invoice {
	return {
		id,
		buyerId,
		sellerId,
		sellerTier,
		status: "draft",
		lines: [],
		shippingCents: 0,
		adjustmentCents: 0,
		adjustmentReason: null,
		shippingOptionId: null,
		paymentRef: null,
		tracking: null,
		sentAt: null,
		dueAt: null,
		paidAt: null,
		shippedAt: null,
		completedAt: null,
		gmvCents: null,
	};
}

/**
 * Adds a won entry to the buyer's draft invoice for the sale, creating a new draft
 * if there is none (for example after the first one was sent).
 *
 * @spec SM-6-late-wins-new-invoice
 */
export function addWin(
	invoices: readonly Invoice[],
	buyerId: UserId,
	sellerId: UserId,
	sellerTier: Tier,
	line: Omit<InvoiceLine, "refundOwed">,
	newInvoiceId: string,
): Result<{ readonly invoice: Invoice; readonly events: readonly InvoiceEvent[] }, InvoiceRejection> {
	assertCents(line.amountCents, "amountCents");
	if (invoices.some((inv) => inv.lines.some((l) => l.entryId === line.entryId))) {
		return reject("duplicate_line", "This win is already on an invoice");
	}
	const draft = invoices.find((inv) => inv.buyerId === buyerId && inv.status === "draft");
	const events: InvoiceEvent[] = [];
	const base = draft ?? newInvoice(newInvoiceId, buyerId, sellerId, sellerTier);
	if (!draft) events.push({ type: "invoice_created", invoiceId: base.id });
	events.push({ type: "line_added", invoiceId: base.id, entryId: line.entryId });
	return ok({ invoice: { ...base, lines: [...base.lines, { ...line, refundOwed: false }] }, events });
}

const isSeller = (invoice: Invoice, actor: Actor) => actor.kind === "seller" && actor.id === invoice.sellerId;
const isBuyer = (invoice: Invoice, actor: Actor) => actor.kind === "buyer" && actor.id === invoice.buyerId;

/**
 * Sends a draft (the seller, or auto-send at close).
 *
 * @spec SM-6-send-after-close — never before the sale closes (D49).
 * @spec SM-6-payment-deadline — due after the seller's payment deadline.
 */
export function send(
	invoice: Invoice,
	actor: Actor,
	saleStatus: SaleStatus,
	paymentDeadlineMs: Millis,
	now: Millis,
): InvoiceResult {
	if (!isSeller(invoice, actor) && actor.kind !== "system")
		return reject("not_allowed", "Only the seller sends invoices");
	if (invoice.status !== "draft" || invoice.lines.length === 0)
		return reject("invalid_status", "Only a draft with lines can be sent");
	if (saleStatus !== "closed" && saleStatus !== "archived") {
		return reject("sale_not_closed", "Invoices go out after the sale closes");
	}
	const dueAt = now + paymentDeadlineMs;
	return done({ ...invoice, status: "sent", sentAt: now, dueAt }, [{ type: "invoice_sent", dueAt }]);
}

export const ADJUSTMENT_REASON_MAX = 100;
/** An extra charge can be at most $100, like a shipping price: more is almost certainly a typo. */
export const SURCHARGE_MAX: Cents = 10_000;

/** Statuses whose adjustment can still change: the buyer hasn't said they paid. */
export const isAdjustable = (status: InvoiceStatus): boolean =>
	status === "draft" || status === "sent" || status === "overdue";

/**
 * The seller sets the invoice's one adjustment: a discount (negative) or an extra charge.
 * Zero removes it.
 *
 * @spec SM-6-adjustment — until the buyer marks the invoice paid; a reason is required; a discount
 * is at most the items' subtotal; once the invoice was sent, the total can only go down.
 */
export function adjust(
	invoice: Invoice,
	actor: Actor,
	adjustmentCents: number,
	reason: string,
): InvoiceResult {
	if (!isSeller(invoice, actor)) return reject("not_allowed", "Only the seller adjusts invoices");
	if (!isAdjustable(invoice.status))
		return reject("invalid_status", "This invoice can no longer be adjusted");
	if (!Number.isSafeInteger(adjustmentCents)) return reject("invalid_adjustment", "Enter an amount in cents");
	if (adjustmentCents < -subtotal(invoice))
		return reject("invalid_adjustment", "A discount can't be more than the items' subtotal");
	if (adjustmentCents > SURCHARGE_MAX)
		return reject("invalid_adjustment", "An extra charge can be at most $100.00");
	const afterSend = invoice.status !== "draft";
	if (afterSend && adjustmentCents > invoice.adjustmentCents)
		return reject("invalid_adjustment", "This invoice was already sent, so its total can only go down");
	const text = reason.trim().replace(/\s+/g, " ");
	if (adjustmentCents !== 0 && text === "")
		return reject("invalid_adjustment", "Say what the adjustment is for; the buyer sees it");
	if (text.length > ADJUSTMENT_REASON_MAX)
		return reject("invalid_adjustment", `Use at most ${ADJUSTMENT_REASON_MAX} characters for the reason`);
	return done({ ...invoice, adjustmentCents, adjustmentReason: adjustmentCents === 0 ? null : text }, [
		{
			type: "invoice_adjusted",
			fromCents: invoice.adjustmentCents,
			toCents: adjustmentCents,
			afterSend,
		},
	]);
}

/**
 * The payment deadline passed (DO alarm).
 *
 * @spec SM-6-payment-deadline — → `overdue`; with auto-rescind on (D13), every line is rescinded and passed on.
 */
export function markOverdue(invoice: Invoice, autoRescind: boolean, now: Millis): InvoiceResult {
	if (invoice.status !== "sent" || invoice.dueAt === null || now < invoice.dueAt) {
		return reject("not_due", "The invoice isn't overdue");
	}
	const events: InvoiceEvent[] = [{ type: "invoice_overdue" }];
	if (autoRescind)
		events.push({ type: "auto_rescind_requested", entryIds: invoice.lines.map((l) => l.entryId) });
	return done({ ...invoice, status: "overdue" }, events);
}

/**
 * The buyer picks shipping and marks the invoice paid (late payment is allowed).
 * `kinds` are the item kinds of the invoice's lines.
 *
 * @spec SM-6-paid-flow
 * @spec SM-6-shipping-threshold
 * @spec TCG-tracked-graded-sealed — graded and sealed items only offer tracked options.
 */
export function markBuyerPaid(
	invoice: Invoice,
	actor: Actor,
	menu: readonly ShippingOption[],
	shippingOptionId: string,
	paymentRef: string | null,
	now: Millis,
	kinds: readonly ItemKind[],
): InvoiceResult {
	if (!isBuyer(invoice, actor)) return reject("not_allowed", "Only the buyer can mark this paid");
	if (invoice.status !== "sent" && invoice.status !== "overdue")
		return reject("invalid_status", "This invoice isn't awaiting payment");
	const option = shippingOptionsFor(menu, subtotal(invoice), invoice.sellerTier, kinds).find(
		(o) => o.id === shippingOptionId,
	);
	if (!option) return reject("unknown_shipping_option", "Pick one of the shipping options shown");
	return done(
		{
			...invoice,
			status: "buyer_paid",
			shippingOptionId,
			shippingCents: option.priceCents,
			paymentRef,
			paidAt: now,
		},
		[{ type: "buyer_marked_paid" }],
	);
}

/**
 * The seller confirms the payment arrived.
 *
 * @spec SM-6-paid-flow
 * @spec SM-6-gmv — `gmv_cents` is recorded now.
 */
export function confirmPaid(invoice: Invoice, actor: Actor): InvoiceResult {
	if (!isSeller(invoice, actor)) return reject("not_allowed", "Only the seller confirms payment");
	if (invoice.status !== "buyer_paid") return reject("invalid_status", "The buyer hasn't marked this paid");
	const gmvCents = total(invoice);
	return done({ ...invoice, status: "paid", gmvCents }, [{ type: "payment_confirmed", gmvCents }]);
}

/** The seller says the payment didn't arrive; the deadline does not restart. */
export function paymentNotReceived(invoice: Invoice, actor: Actor): InvoiceResult {
	if (!isSeller(invoice, actor)) return reject("not_allowed", "Only the seller can say that");
	if (invoice.status !== "buyer_paid") return reject("invalid_status", "The buyer hasn't marked this paid");
	return done({ ...invoice, status: "sent", paidAt: null }, [{ type: "payment_not_received" }]);
}

export interface Tracking {
	readonly carrier: string;
	readonly number: string;
}

const cleanTracking = (tracking: Tracking | null): Tracking | null => {
	if (tracking === null) return null;
	const carrier = tracking.carrier.trim();
	const number = tracking.number.trim();
	return carrier !== "" && number !== "" ? { carrier, number } : null;
};

/**
 * The seller ships. `kinds` are the item kinds of the invoice's lines.
 *
 * @spec SM-6-paid-flow — tracking is required above the seller's threshold (D15).
 * @spec TCG-tracked-graded-sealed — and always for graded singles and sealed product.
 */
export function ship(
	invoice: Invoice,
	actor: Actor,
	tracking: Tracking | null,
	now: Millis,
	kinds: readonly ItemKind[],
): InvoiceResult {
	if (!isSeller(invoice, actor)) return reject("not_allowed", "Only the seller ships");
	if (invoice.status !== "paid") return reject("invalid_status", "Confirm the payment first");
	const given = cleanTracking(tracking);
	if (trackingRequiredFor(invoice, kinds) && given === null) {
		return reject("tracking_required", "This order needs a tracking number");
	}
	return done({ ...invoice, status: "shipped", tracking: given, shippedAt: now }, [
		{ type: "invoice_shipped" },
	]);
}

/**
 * The seller corrects the tracking of a shipped order. The caller has the seller
 * confirm the replacement first; the event keeps the old number for the audit log.
 *
 * @spec IO-tracking-replace
 */
export function replaceTracking(invoice: Invoice, actor: Actor, tracking: Tracking): InvoiceResult {
	if (!isSeller(invoice, actor)) return reject("not_allowed", "Only the seller ships");
	if (invoice.status !== "shipped")
		return reject("invalid_status", "Only a shipped order's tracking can be replaced");
	const given = cleanTracking(tracking);
	if (given === null) return reject("tracking_required", "Enter the carrier and the tracking number");
	return done({ ...invoice, tracking: given }, [
		{ type: "tracking_replaced", previous: invoice.tracking?.number ?? "" },
	]);
}

/**
 * The buyer confirms receipt, or 14 days pass after shipping.
 *
 * @spec SM-6-autocomplete — feedback opens on completion (D50).
 */
export function complete(invoice: Invoice, actor: Actor, now: Millis): InvoiceResult {
	if (invoice.status !== "shipped" || invoice.shippedAt === null)
		return reject("invalid_status", "The order hasn't shipped");
	let by: "buyer" | "auto";
	if (isBuyer(invoice, actor)) by = "buyer";
	else if (actor.kind === "system") {
		if (now - invoice.shippedAt < AUTOCOMPLETE_AFTER)
			return reject("not_due", "Auto-complete is 14 days after shipping");
		by = "auto";
	} else return reject("not_allowed", "Only the buyer confirms receipt");
	return done({ ...invoice, status: "completed", completedAt: now }, [
		{ type: "invoice_completed", by },
		{ type: "feedback_opened" },
	]);
}

/**
 * A line's entry was rescinded or released.
 *
 * @spec SM-6-rescind-line — before payment the line is removed and the total recalculated
 * (an invoice with no lines left is cancelled); after the buyer paid, the line stays, marked refund owed
 * unless no refund is due.
 * @spec SM-6-adjustment — a discount shrinks to what's left of the subtotal.
 */
export function removeLine(invoice: Invoice, entryId: string, refundDue: boolean): InvoiceResult {
	if (!invoice.lines.some((l) => l.entryId === entryId)) return reject("line_not_found", "No such line");
	switch (invoice.status) {
		case "draft":
		case "sent":
		case "overdue": {
			const lines = invoice.lines.filter((l) => l.entryId !== entryId);
			const events: InvoiceEvent[] = [{ type: "line_removed", entryId }];
			if (lines.length === 0) {
				events.push({ type: "invoice_cancelled" });
				return done({ ...invoice, lines, status: "cancelled" }, events);
			}
			// A discount never outgrows what's left, or it would eat into the shipping.
			const left = lines.reduce((sum, l) => sum + l.amountCents, 0);
			const adjustmentCents = Math.max(invoice.adjustmentCents, -left);
			return done({ ...invoice, lines, adjustmentCents }, events);
		}
		case "buyer_paid":
		case "paid": {
			const lines = invoice.lines.map((l) => (l.entryId === entryId ? { ...l, refundOwed: refundDue } : l));
			return done({ ...invoice, lines }, refundDue ? [{ type: "line_refund_owed", entryId }] : []);
		}
		default:
			return reject("invalid_status", "Lines can't be removed after shipping");
	}
}
