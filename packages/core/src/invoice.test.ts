import { describe, expect, it } from "vitest";
import { DAY, HOUR } from "./common.ts";
import {
	addWin,
	adjust,
	ADJUSTMENT_REASON_MAX,
	availableShipping,
	complete,
	confirmPaid,
	markBuyerPaid,
	markOverdue,
	paymentNotReceived,
	removeLine,
	replaceTracking,
	send,
	ship,
	subtotal,
	SURCHARGE_MAX,
	total,
	trackingRequired,
	type Invoice,
} from "./invoice.ts";
import {
	buyerActor,
	expectOk,
	expectRejected,
	makeInvoice,
	seller,
	SELLER,
	SHIPPING_MENU,
	system,
	T0,
} from "./testing.ts";

const line = (entryId: string, amountCents: number) => ({
	entryId,
	description: `Card ${entryId}`,
	amountCents,
});
const buyer = buyerActor("buyer_1");
/** The item kinds on most test invoices: raw singles, which follow the plain threshold. */
const RAW = ["single"] as const;
const draftWith = (...amounts: number[]): Invoice =>
	makeInvoice({ lines: amounts.map((a, i) => ({ ...line(`e${i}`, a), refundOwed: false })) });
const sent = (...amounts: number[]) =>
	expectOk(send(draftWith(...amounts), seller(), "closed", 48 * HOUR, T0)).invoice;
const paidUp = (...amounts: number[]) => {
	const marked = expectOk(
		markBuyerPaid(sent(...amounts), buyer, SHIPPING_MENU, "ground", "ref-1", T0 + HOUR, RAW),
	).invoice;
	return expectOk(confirmPaid(marked, seller())).invoice;
};

describe("adding wins", () => {
	it("[SM-6-late-wins-new-invoice] wins go into the buyer's draft, or a new draft once the first was sent", () => {
		const first = expectOk(addWin([], "buyer_1", SELLER, "free", line("e1", 1000), "inv_1"));
		expect(first.events).toEqual([
			{ type: "invoice_created", invoiceId: "inv_1" },
			{ type: "line_added", invoiceId: "inv_1", entryId: "e1" },
		]);
		const second = expectOk(addWin([first.invoice], "buyer_1", SELLER, "free", line("e2", 500), "inv_x"));
		expect(second.invoice.id).toBe("inv_1");
		expect(subtotal(second.invoice)).toBe(1500);
		const wasSent = expectOk(send(second.invoice, seller(), "closed", 48 * HOUR, T0)).invoice;
		const late = expectOk(addWin([wasSent], "buyer_1", SELLER, "free", line("e3", 700), "inv_2"));
		expect(late.invoice).toMatchObject({ id: "inv_2", status: "draft" });
		expect(expectRejected(addWin([wasSent], "buyer_1", SELLER, "free", line("e1", 1000), "inv_3"))).toBe(
			"duplicate_line",
		);
	});
});

const ids = (subtotalCents: number, tier: "free" | "pro") =>
	availableShipping(SHIPPING_MENU, subtotalCents, tier).map((o) => o.id);

describe("sending and paying", () => {
	it("[SM-6-send-after-close] invoices are sent only after the sale closes, by the seller or auto-send", () => {
		for (const status of ["draft", "scheduled", "live"] as const) {
			expect(expectRejected(send(draftWith(1000), seller(), status, 48 * HOUR, T0))).toBe("sale_not_closed");
		}
		const { invoice, events } = expectOk(send(draftWith(1000), system, "closed", 48 * HOUR, T0));
		expect(invoice).toMatchObject({ status: "sent", sentAt: T0, dueAt: T0 + 48 * HOUR });
		expect(events).toEqual([{ type: "invoice_sent", dueAt: T0 + 48 * HOUR }]);
		expect(expectRejected(send(draftWith(1000), buyer, "closed", 48 * HOUR, T0))).toBe("not_allowed");
		expect(expectRejected(send(draftWith(), seller(), "closed", 48 * HOUR, T0))).toBe("invalid_status");
	});

	it("[SM-6-payment-deadline] past the deadline the invoice is overdue; auto-rescind is opt-in", () => {
		const invoice = sent(1000, 2000);
		expect(expectRejected(markOverdue(invoice, false, T0 + HOUR))).toBe("not_due");
		expect(expectOk(markOverdue(invoice, false, T0 + 48 * HOUR)).events).toEqual([
			{ type: "invoice_overdue" },
		]);
		const auto = expectOk(markOverdue(invoice, true, T0 + 48 * HOUR));
		expect(auto.invoice.status).toBe("overdue");
		expect(auto.events).toContainEqual({ type: "auto_rescind_requested", entryIds: ["e0", "e1"] });
	});

	it("[SM-6-shipping-threshold] untracked shipping is hidden above $20 for free sellers and $40 for Pro", () => {
		expect(ids(2000, "free")).toEqual(["pwe", "ground"]);
		expect(ids(2001, "free")).toEqual(["ground"]);
		expect(ids(4000, "pro")).toEqual(["pwe", "ground"]);
		expect(ids(4001, "pro")).toEqual(["ground"]);
		expect(expectRejected(markBuyerPaid(sent(2500), buyer, SHIPPING_MENU, "pwe", null, T0, RAW))).toBe(
			"unknown_shipping_option",
		);
	});

	it("[SM-6-paid-flow] buyer_paid → paid → shipped → completed, with late payment allowed", () => {
		const overdue = expectOk(markOverdue(sent(1500), false, T0 + 48 * HOUR)).invoice;
		const marked = expectOk(
			markBuyerPaid(overdue, buyer, SHIPPING_MENU, "pwe", "pp-123", T0 + 50 * HOUR, RAW),
		);
		expect(marked.invoice).toMatchObject({ status: "buyer_paid", shippingCents: 100, paymentRef: "pp-123" });
		expect(total(marked.invoice)).toBe(1600);
		const confirmed = expectOk(confirmPaid(marked.invoice, seller())).invoice;
		const shipped = expectOk(ship(confirmed, seller(), null, T0 + 3 * DAY, RAW)).invoice;
		expect(shipped).toMatchObject({ status: "shipped", tracking: null });
		expect(expectOk(complete(shipped, buyer, T0 + 4 * DAY)).invoice.status).toBe("completed");
	});

	it("[SM-6-paid-flow] tracking is required to ship above the threshold", () => {
		const invoice = paidUp(2500);
		expect(trackingRequired(invoice)).toBe(true);
		expect(expectRejected(ship(invoice, seller(), null, T0, RAW))).toBe("tracking_required");
		expect(expectRejected(ship(invoice, seller(), { carrier: "USPS", number: " " }, T0, RAW))).toBe(
			"tracking_required",
		);
		const shipped = expectOk(ship(invoice, seller(), { carrier: "USPS", number: "9400" }, T0, RAW)).invoice;
		expect(shipped.tracking).toEqual({ carrier: "USPS", number: "9400" });
	});

	it("[TCG-tracked-graded-sealed] a graded or sealed line needs tracking to ship, even under the threshold", () => {
		const invoice = paidUp(1000);
		expect(expectRejected(ship(invoice, seller(), null, T0, ["single", "graded"]))).toBe("tracking_required");
		expect(expectRejected(ship(invoice, seller(), null, T0, ["sealed"]))).toBe("tracking_required");
		expect(
			expectOk(ship(invoice, seller(), { carrier: "USPS", number: "9400" }, T0, ["sealed"])).invoice,
		).toMatchObject({ status: "shipped", tracking: { carrier: "USPS", number: "9400" } });
		expect(expectOk(ship(invoice, seller(), null, T0, RAW)).invoice.status).toBe("shipped");
	});

	it("[TCG-tracked-graded-sealed] a buyer can't pick untracked shipping for a graded or sealed line", () => {
		expect(expectRejected(markBuyerPaid(sent(1000), buyer, SHIPPING_MENU, "pwe", null, T0, ["graded"]))).toBe(
			"unknown_shipping_option",
		);
		expect(
			expectOk(markBuyerPaid(sent(1000), buyer, SHIPPING_MENU, "ground", null, T0, ["graded"])).invoice
				.status,
		).toBe("buyer_paid");
	});

	it("[IO-tracking-replace] only a shipped order's tracking can be replaced, keeping the old number in the event", () => {
		const shipped = expectOk(
			ship(paidUp(2500), seller(), { carrier: "USPS", number: "9400" }, T0, RAW),
		).invoice;
		const { invoice, events } = expectOk(
			replaceTracking(shipped, seller(), { carrier: " UPS ", number: "1Z99" }),
		);
		expect(invoice.tracking).toEqual({ carrier: "UPS", number: "1Z99" });
		expect(events).toEqual([{ type: "tracking_replaced", previous: "9400" }]);
		expect(expectRejected(replaceTracking(shipped, buyer, { carrier: "UPS", number: "1Z99" }))).toBe(
			"not_allowed",
		);
		expect(expectRejected(replaceTracking(shipped, seller(), { carrier: "UPS", number: " " }))).toBe(
			"tracking_required",
		);
		expect(expectRejected(replaceTracking(paidUp(2500), seller(), { carrier: "UPS", number: "1Z" }))).toBe(
			"invalid_status",
		);
	});

	it("[SM-6-paid-flow] the seller can say a payment didn't arrive; the deadline doesn't restart", () => {
		const marked = expectOk(
			markBuyerPaid(sent(1000), buyer, SHIPPING_MENU, "pwe", null, T0 + HOUR, RAW),
		).invoice;
		const back = expectOk(paymentNotReceived(marked, seller())).invoice;
		expect(back).toMatchObject({ status: "sent", dueAt: T0 + 48 * HOUR, paidAt: null });
		expect(expectRejected(paymentNotReceived(back, seller()))).toBe("invalid_status");
		expect(expectRejected(paymentNotReceived(marked, buyer))).toBe("not_allowed");
	});

	it("[SM-6-paid-flow] each step is for the right party, in order", () => {
		expect(expectRejected(markBuyerPaid(sent(1000), seller(), SHIPPING_MENU, "pwe", null, T0, RAW))).toBe(
			"not_allowed",
		);
		expect(expectRejected(markBuyerPaid(draftWith(1000), buyer, SHIPPING_MENU, "pwe", null, T0, RAW))).toBe(
			"invalid_status",
		);
		expect(expectRejected(confirmPaid(sent(1000), seller()))).toBe("invalid_status");
		expect(expectRejected(ship(sent(1000), seller(), null, T0, RAW))).toBe("invalid_status");
		expect(expectRejected(ship(paidUp(1000), buyer, null, T0, RAW))).toBe("not_allowed");
		expect(expectRejected(complete(paidUp(1000), buyer, T0))).toBe("invalid_status");
	});

	it("[SM-6-gmv] gmv_cents is recorded when the invoice becomes paid", () => {
		const marked = expectOk(
			markBuyerPaid(sent(1000, 500), buyer, SHIPPING_MENU, "ground", null, T0, RAW),
		).invoice;
		expect(marked.gmvCents).toBeNull();
		const { invoice, events } = expectOk(confirmPaid(marked, seller()));
		expect(invoice.gmvCents).toBe(2050);
		expect(events).toEqual([{ type: "payment_confirmed", gmvCents: 2050 }]);
		expect(expectRejected(confirmPaid(marked, buyer))).toBe("not_allowed");
	});

	it("[SM-6-autocomplete] completes 14 days after shipping, and feedback opens", () => {
		const shipped = expectOk(ship(paidUp(1000), seller(), null, T0, RAW)).invoice;
		expect(expectRejected(complete(shipped, system, T0 + 13 * DAY))).toBe("not_due");
		const { events } = expectOk(complete(shipped, system, T0 + 14 * DAY));
		expect(events).toEqual([{ type: "invoice_completed", by: "auto" }, { type: "feedback_opened" }]);
		expect(expectRejected(complete(shipped, seller(), T0 + 20 * DAY))).toBe("not_allowed");
	});
});

describe("rescinded lines", () => {
	it("[SM-6-rescind-line] before payment the line is removed and the total recalculated", () => {
		const invoice = sent(1000, 2500);
		const { invoice: next, events } = expectOk(removeLine(invoice, "e1", true));
		expect(next.lines.map((l) => l.entryId)).toEqual(["e0"]);
		expect(total(next)).toBe(1000);
		expect(events).toEqual([{ type: "line_removed", entryId: "e1" }]);
	});

	it("[SM-6-rescind-line] removing the last line cancels the invoice", () => {
		const { invoice, events } = expectOk(removeLine(draftWith(1000), "e0", false));
		expect(invoice.status).toBe("cancelled");
		expect(events).toContainEqual({ type: "invoice_cancelled" });
	});

	it("[SM-6-rescind-line] after payment the line stays, marked refund owed (unless none is due)", () => {
		const invoice = paidUp(1000, 2500);
		const { invoice: next, events } = expectOk(removeLine(invoice, "e1", true));
		expect(next.lines[1]).toMatchObject({ entryId: "e1", refundOwed: true });
		expect(events).toEqual([{ type: "line_refund_owed", entryId: "e1" }]);
		expect(expectOk(removeLine(invoice, "e1", false)).events).toEqual([]);
		expect(expectRejected(removeLine(invoice, "zz", true))).toBe("line_not_found");
		const shipped = expectOk(ship(paidUp(1000), seller(), null, T0, RAW)).invoice;
		expect(expectRejected(removeLine(shipped, "e0", true))).toBe("invalid_status");
	});

	it("the total is never negative", () => {
		expect(
			total(makeInvoice({ lines: [{ ...line("e", 500), refundOwed: false }], adjustmentCents: -900 })),
		).toBe(0);
	});
});

describe("adjustments [SM-6-adjustment]", () => {
	it("[SM-6-adjustment] the seller discounts or charges extra on a draft, with a reason", () => {
		const { invoice, events } = expectOk(adjust(draftWith(1000, 500), seller(), -300, "  Bundle   deal "));
		expect(invoice).toMatchObject({ adjustmentCents: -300, adjustmentReason: "Bundle deal" });
		expect(total(invoice)).toBe(1200);
		expect(events).toEqual([{ type: "invoice_adjusted", fromCents: 0, toCents: -300, afterSend: false }]);
		const charged = expectOk(adjust(invoice, seller(), 200, "Insurance")).invoice;
		expect(total(charged)).toBe(1700);
		const cleared = expectOk(adjust(charged, seller(), 0, "ignored")).invoice;
		expect(cleared).toMatchObject({ adjustmentCents: 0, adjustmentReason: null });
	});

	it("[SM-6-adjustment] refuses anyone else, bad amounts, a missing reason and paid invoices", () => {
		const draft = draftWith(1000);
		expect(expectRejected(adjust(draft, buyer, -100, "x"))).toBe("not_allowed");
		expect(expectRejected(adjust(draft, seller(), -1001, "x"))).toBe("invalid_adjustment");
		expect(expectRejected(adjust(draft, seller(), SURCHARGE_MAX + 1, "x"))).toBe("invalid_adjustment");
		expect(expectRejected(adjust(draft, seller(), -1.5, "x"))).toBe("invalid_adjustment");
		expect(expectRejected(adjust(draft, seller(), -100, "  "))).toBe("invalid_adjustment");
		const long = "x".repeat(ADJUSTMENT_REASON_MAX + 1);
		expect(expectRejected(adjust(draft, seller(), -100, long))).toBe("invalid_adjustment");
		expect(expectRejected(adjust(paidUp(1000), seller(), -100, "x"))).toBe("invalid_status");
	});

	it("[SM-6-adjustment] once sent, the total can only go down", () => {
		const invoice = sent(1000);
		expect(expectRejected(adjust(invoice, seller(), 100, "Oops"))).toBe("invalid_adjustment");
		const lower = expectOk(adjust(invoice, seller(), -200, "Sorry"));
		expect(lower.events[0]).toMatchObject({ afterSend: true });
		expect(expectRejected(adjust(lower.invoice, seller(), 0, ""))).toBe("invalid_adjustment");
		expect(expectOk(adjust(lower.invoice, seller(), -300, "More")).invoice.adjustmentCents).toBe(-300);
	});

	it("[SM-6-adjustment] removing a line shrinks a discount to what's left", () => {
		const invoice = expectOk(adjust(draftWith(1000, 200), seller(), -900, "Deal")).invoice;
		const { invoice: next } = expectOk(removeLine(invoice, "e0", false));
		expect(next.adjustmentCents).toBe(-200);
		expect(total(next)).toBe(0);
	});
});

describe("free shipping [SM-6-free-shipping]", () => {
	const menu = [{ id: "ground", label: "Ground", priceCents: 550, tracked: true, freeOverCents: 5000 }];
	const pay = (invoice: Invoice) =>
		expectOk(markBuyerPaid(invoice, buyer, menu, "ground", null, T0 + HOUR, RAW)).invoice;

	it("[SM-6-free-shipping] is free from the threshold up, on the subtotal before any discount", () => {
		expect(pay(sent(4999))).toMatchObject({ shippingCents: 550 });
		expect(pay(sent(5000))).toMatchObject({ shippingCents: 0, shippingOptionId: "ground" });
		const discounted = expectOk(adjust(sent(5000), seller(), -1000, "Deal")).invoice;
		expect(total(pay(discounted))).toBe(4000);
		expect(availableShipping(menu, 5000, "free")[0]!.priceCents).toBe(0);
		expect(availableShipping(menu, 4999, "free")[0]!.priceCents).toBe(550);
	});
});
