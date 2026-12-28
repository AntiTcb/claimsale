import { ok, reject, type Rejection, type Result, type UserId } from "./common.ts";
import type { InvoiceStatus } from "./invoice.ts";

/**
 * Two-way feedback (PLAN 3b, D50): once an invoice completes, the buyer and the seller can each
 * rate the other once, with an optional comment. It is public on the recipient's profile.
 */

export const FEEDBACK_RATING_VALUES = ["positive", "neutral", "negative"] as const;
export type FeedbackRating = (typeof FEEDBACK_RATING_VALUES)[number];
export type FeedbackRole = "buyer" | "seller";

export const FEEDBACK_COMMENT_MAX = 500;

export const FEEDBACK_LABELS: Readonly<Record<FeedbackRating, string>> = {
	positive: "Positive",
	neutral: "Neutral",
	negative: "Negative",
};

const isRating = (value: string): value is FeedbackRating =>
	(FEEDBACK_RATING_VALUES as readonly string[]).includes(value);

export interface FeedbackDraft {
	readonly toUserId: UserId;
	readonly fromRole: FeedbackRole;
	readonly rating: FeedbackRating;
	readonly comment: string;
}

/**
 * Checks one side's feedback on an invoice.
 *
 * @spec REP-feedback — only the invoice's buyer and seller, about each other, once it's completed.
 */
export function checkFeedback(
	invoice: { readonly buyerId: UserId; readonly sellerId: UserId; readonly status: InvoiceStatus },
	authorId: UserId,
	input: { readonly rating: string; readonly comment: string },
): Result<FeedbackDraft, Rejection<"not_allowed" | "invalid_status" | "invalid_feedback">> {
	const fromRole: FeedbackRole | null =
		authorId === invoice.buyerId ? "buyer" : authorId === invoice.sellerId ? "seller" : null;
	if (fromRole === null) return reject("not_allowed", "Only this order's buyer and seller leave feedback");
	if (invoice.status !== "completed")
		return reject("invalid_status", "Feedback opens once the order is completed");
	if (!isRating(input.rating)) return reject("invalid_feedback", "Choose positive, neutral or negative");
	const comment = input.comment.trim();
	if (comment.length > FEEDBACK_COMMENT_MAX)
		return reject("invalid_feedback", `Use at most ${FEEDBACK_COMMENT_MAX} characters`);
	return ok({
		toUserId: fromRole === "buyer" ? invoice.sellerId : invoice.buyerId,
		fromRole,
		rating: input.rating,
		comment,
	});
}

export type FeedbackCounts = Readonly<Record<FeedbackRating, number>>;

/** The share of positive feedback among positive and negative, in whole percent; null without any. */
export function positivePercent(counts: FeedbackCounts): number | null {
	const rated = counts.positive + counts.negative;
	return rated === 0 ? null : Math.floor((counts.positive * 100) / rated);
}
