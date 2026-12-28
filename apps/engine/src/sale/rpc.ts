import { ImportBatchBody, MAX_CLAIM_UNITS, RESCIND_REASONS, type RescindReasonCode } from "@claimsale/core";
import { Schema } from "effect";

/**
 * Input schemas of the engine's sale RPC methods. The web Worker authenticates the
 * user and passes their ID; the engine decides what that user may do (§8). Every
 * input names its sale, which picks the SaleEngine instance.
 */

const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64));
const Cents = Schema.Int.check(Schema.isGreaterThan(0));
const Millis = Schema.Int.check(Schema.isGreaterThan(0));

const REASON_CODES = [
	"buyer_nonpayment",
	"buyer_unresponsive",
	"buyer_payment_reversed",
	"buyer_requested_after_payment",
	"buyer_terms_violation",
	"seller_item_unavailable",
	"seller_listing_error",
	"mutual_agreement",
	"suspected_fraud",
] as const satisfies ReadonlyArray<keyof typeof RESCIND_REASONS>;

/** Fails to compile if core adds a reason code this list doesn't have. */
export type MissingReasonCodes = Exclude<RescindReasonCode, (typeof REASON_CODES)[number]>;
const allReasonCodes: [MissingReasonCodes] extends [never] ? true : false = true;
void allReasonCodes;

const ReasonCode = Schema.Literals(REASON_CODES);

export const PlaceEntryInput = Schema.Struct({
	saleId: Id,
	itemId: Id,
	buyerId: Id,
	kind: Schema.Literals(["claim", "offer"]),
	amountCents: Schema.optional(Cents),
	/** Claims only: claim this many units at once ("claim all", SM-4.1-claim-units). */
	units: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_CLAIM_UNITS }))),
});
export type PlaceEntryInput = typeof PlaceEntryInput.Type;

export const BuyerEntryInput = Schema.Struct({ saleId: Id, itemId: Id, entryId: Id, buyerId: Id });
export type BuyerEntryInput = typeof BuyerEntryInput.Type;

export const CounterResponseInput = Schema.Struct({
	saleId: Id,
	itemId: Id,
	entryId: Id,
	buyerId: Id,
	accept: Schema.Boolean,
});
export type CounterResponseInput = typeof CounterResponseInput.Type;

export const SellerEntryInput = Schema.Struct({ saleId: Id, itemId: Id, entryId: Id, sellerId: Id });
export type SellerEntryInput = typeof SellerEntryInput.Type;

export const CounterInput = Schema.Struct({
	saleId: Id,
	itemId: Id,
	entryId: Id,
	sellerId: Id,
	amountCents: Cents,
});
export type CounterInput = typeof CounterInput.Type;

export const ReorderInput = Schema.Struct({
	saleId: Id,
	itemId: Id,
	sellerId: Id,
	orderedEntryIds: Schema.Array(Id).check(Schema.isMaxLength(1000)),
});
export type ReorderInput = typeof ReorderInput.Type;

export const SellerItemInput = Schema.Struct({ saleId: Id, itemId: Id, sellerId: Id });
export type SellerItemInput = typeof SellerItemInput.Type;

export const SellerRescindInput = Schema.Struct({
	saleId: Id,
	itemId: Id,
	entryId: Id,
	sellerId: Id,
	reasonCode: ReasonCode,
	explanation: Schema.String.check(Schema.isMaxLength(2000)),
	passToNext: Schema.Boolean,
	/** The extra confirmation after the buyer marked the invoice paid. */
	confirmed: Schema.Boolean,
	attachmentKey: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(200)))),
});
export type SellerRescindInput = typeof SellerRescindInput.Type;

export const TakebackRequestInput = Schema.Struct({
	saleId: Id,
	itemId: Id,
	entryId: Id,
	buyerId: Id,
	reason: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(1000)))),
});
export type TakebackRequestInput = typeof TakebackRequestInput.Type;

export const TakebackDecisionInput = Schema.Struct({
	saleId: Id,
	requestId: Id,
	sellerId: Id,
	approve: Schema.Boolean,
});
export type TakebackDecisionInput = typeof TakebackDecisionInput.Type;

export const TakebackCancelInput = Schema.Struct({ saleId: Id, requestId: Id, buyerId: Id });
export type TakebackCancelInput = typeof TakebackCancelInput.Type;

/** The buyer contests a rescind's attribution, giving their side (§4.3.1). */
export const ContestRescindInput = Schema.Struct({
	saleId: Id,
	rescindId: Id,
	buyerId: Id,
	text: Schema.String.check(Schema.isMaxLength(4000)),
});
export type ContestRescindInput = typeof ContestRescindInput.Type;

/** The buyer agrees to or disputes a mutual-agreement rescind (§4.3.1). */
export const MutualAnswerInput = Schema.Struct({
	saleId: Id,
	rescindId: Id,
	buyerId: Id,
	agree: Schema.Boolean,
});
export type MutualAnswerInput = typeof MutualAnswerInput.Type;

/** An admin resolves a contested or held rescind; the engine checks the admin role. */
export const ResolveRescindInput = Schema.Struct({
	saleId: Id,
	rescindId: Id,
	adminId: Id,
	fault: Schema.Literals(["buyer", "seller", "neutral"]),
	note: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(2000)))),
});
export type ResolveRescindInput = typeof ResolveRescindInput.Type;

export const PublishInput = Schema.Struct({
	saleId: Id,
	sellerId: Id,
	/** Null publishes now. */
	liveAt: Schema.NullOr(Millis),
	closesAt: Millis,
});
export type PublishInput = typeof PublishInput.Type;

export const SellerSaleInput = Schema.Struct({ saleId: Id, sellerId: Id });
export type SellerSaleInput = typeof SellerSaleInput.Type;

export const SellerInvoiceInput = Schema.Struct({ saleId: Id, invoiceId: Id, sellerId: Id });
export type SellerInvoiceInput = typeof SellerInvoiceInput.Type;

export const BuyerInvoiceInput = Schema.Struct({ saleId: Id, invoiceId: Id, buyerId: Id });
export type BuyerInvoiceInput = typeof BuyerInvoiceInput.Type;

export const MarkPaidInput = Schema.Struct({
	saleId: Id,
	invoiceId: Id,
	buyerId: Id,
	shippingOptionId: Id,
	paymentRef: Schema.NullOr(Schema.String.check(Schema.isMaxLength(200))),
	/** One of the buyer's saved addresses; the invoice keeps a snapshot (SM-6-address-snapshot). */
	addressId: Id,
});
export type MarkPaidInput = typeof MarkPaidInput.Type;

/** A discount (negative) or an extra charge on an invoice; core checks the rules (SM-6-adjustment). */
export const AdjustInvoiceInput = Schema.Struct({
	saleId: Id,
	invoiceId: Id,
	sellerId: Id,
	adjustmentCents: Schema.Int,
	reason: Schema.String.check(Schema.isMaxLength(500)),
});
export type AdjustInvoiceInput = typeof AdjustInvoiceInput.Type;

const Tracking = Schema.Struct({
	carrier: Schema.String.check(Schema.isMaxLength(40)),
	number: Schema.String.check(Schema.isMaxLength(64)),
});

export const ShipInput = Schema.Struct({
	saleId: Id,
	invoiceId: Id,
	sellerId: Id,
	tracking: Schema.NullOr(Tracking),
});
export type ShipInput = typeof ShipInput.Type;

/** A confirmed tracking replacement on a shipped invoice (IO-tracking-replace). */
export const ReplaceTrackingInput = Schema.Struct({
	saleId: Id,
	invoiceId: Id,
	sellerId: Id,
	tracking: Tracking,
});
export type ReplaceTrackingInput = typeof ReplaceTrackingInput.Type;

/** The most rows one tracking re-import call applies. */
export const TRACKING_BATCH_MAX = 200;

/** Matched tracking re-import rows for one sale (PLAN §3c.3). */
export const ApplyTrackingInput = Schema.Struct({
	saleId: Id,
	sellerId: Id,
	rows: Schema.Array(
		Schema.Struct({
			row: Schema.Int.check(Schema.isGreaterThan(0)),
			invoiceId: Id,
			carrier: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40)),
			number: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
			replace: Schema.Boolean,
		}),
	).check(Schema.isMaxLength(TRACKING_BATCH_MAX)),
});
export type ApplyTrackingInput = typeof ApplyTrackingInput.Type;

/** One batch of an item import (WS-G): core's batch body plus the sale and the seller. */
export const ImportBatchInput = Schema.Struct({
	saleId: Id,
	sellerId: Id,
	...ImportBatchBody.fields,
});
export type ImportBatchInput = typeof ImportBatchInput.Type;
