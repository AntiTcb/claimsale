import {
	checkFeedback,
	ok,
	reject,
	type FeedbackCounts,
	type FeedbackRating,
	type FeedbackRole,
	type Millis,
	type Rejection,
	type Result,
} from "@claimsale/core";
import { desc, eq, sql, type Db } from "@claimsale/db";
import { feedback, invoices, sales, users } from "@claimsale/db/schema";
import { uuidv7 } from "uuidv7";

/**
 * Feedback between the buyer and seller of a completed invoice (PLAN 3b, D50). The rows are
 * only in D1: nothing in the sale engine depends on them. Comments are user content and are
 * never logged.
 */

export interface FeedbackView {
	readonly id: string;
	readonly rating: FeedbackRating;
	readonly comment: string;
	readonly fromRole: FeedbackRole;
	readonly fromHandle: string | null;
	readonly createdAt: Millis;
}

/**
 * Leaves feedback on an invoice, for its other side.
 *
 * @spec REP-feedback — the unique index makes a second one from the same side a rejection,
 * also when two requests race.
 */
export async function leaveFeedback(
	db: Db,
	authorId: string,
	invoiceId: string,
	input: { readonly rating: string; readonly comment: string },
	now: Millis,
): Promise<Result<true, Rejection>> {
	const invoice = await db
		.select({ buyerId: invoices.buyerId, sellerId: invoices.sellerId, status: invoices.status })
		.from(invoices)
		.where(eq(invoices.id, invoiceId))
		.get();
	if (!invoice) return reject("not_found", "No such invoice");
	const checked = checkFeedback(invoice, authorId, input);
	if (!checked.ok) return checked;
	const written = await db
		.insert(feedback)
		.values({ id: uuidv7(), invoiceId, fromUserId: authorId, ...checked.value, createdAt: now })
		.onConflictDoNothing()
		.returning({ id: feedback.id })
		.get();
	return written ? ok(true) : reject("already_left", "You already left feedback on this order");
}

const columns = {
	id: feedback.id,
	rating: feedback.rating,
	comment: feedback.comment,
	fromRole: feedback.fromRole,
	fromHandle: users.handle,
	createdAt: feedback.createdAt,
};

/** Both sides' feedback on one invoice, as its page shows it to `role`. */
export async function invoiceFeedback(
	db: Db,
	invoiceId: string,
	role: FeedbackRole,
): Promise<{ readonly mine: FeedbackView | null; readonly theirs: FeedbackView | null }> {
	const rows = await db
		.select(columns)
		.from(feedback)
		.innerJoin(users, eq(users.id, feedback.fromUserId))
		.where(eq(feedback.invoiceId, invoiceId))
		.all();
	return {
		mine: rows.find((r) => r.fromRole === role) ?? null,
		theirs: rows.find((r) => r.fromRole !== role) ?? null,
	};
}

/** Feedback on a profile, with the sale it's about when the viewer may be shown it. */
export interface ProfileFeedbackView extends FeedbackView {
	readonly sale: { readonly slug: string; readonly title: string } | null;
}

export interface FeedbackSummary {
	readonly counts: FeedbackCounts;
	readonly recent: readonly ProfileFeedbackView[];
}

/**
 * A profile's feedback: totals per rating and the newest ones.
 *
 * @spec REP-feedback — each links to its sale if that's public, or if the viewer was its buyer
 * or seller. An unlisted sale is for people with the link, so a profile doesn't hand it out.
 */
export async function profileFeedback(
	db: Db,
	userId: string,
	viewerId: string | null,
	limit = 20,
): Promise<FeedbackSummary> {
	const [totals, rows] = await Promise.all([
		db
			.select({ rating: feedback.rating, n: sql<number>`count(*)` })
			.from(feedback)
			.where(eq(feedback.toUserId, userId))
			.groupBy(feedback.rating)
			.all(),
		db
			.select({
				...columns,
				buyerId: invoices.buyerId,
				sellerId: invoices.sellerId,
				slug: sales.slug,
				title: sales.title,
				visibility: sales.visibility,
				status: sales.status,
			})
			.from(feedback)
			.innerJoin(users, eq(users.id, feedback.fromUserId))
			.innerJoin(invoices, eq(invoices.id, feedback.invoiceId))
			.innerJoin(sales, eq(sales.id, invoices.saleId))
			.where(eq(feedback.toUserId, userId))
			.orderBy(desc(feedback.createdAt), desc(feedback.id))
			.limit(limit)
			.all(),
	]);
	const count = (rating: FeedbackRating) => totals.find((t) => t.rating === rating)?.n ?? 0;
	return {
		counts: { positive: count("positive"), neutral: count("neutral"), negative: count("negative") },
		recent: rows.map(({ buyerId, sellerId, slug, title, visibility, status, ...view }) => {
			const tookPart = viewerId !== null && (viewerId === buyerId || viewerId === sellerId);
			const viewable = status !== "draft" && status !== "deleted";
			return { ...view, sale: viewable && (visibility === "public" || tookPart) ? { slug, title } : null };
		}),
	};
}
