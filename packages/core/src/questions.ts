import { ok, reject, type Rejection, type Result } from "./common.ts";

/**
 * Per-item Q&A (PLAN §3 "Q&A", Phase 2). Pure rules; the web Worker stores the questions and
 * answers in D1 (`comments`), apart from claims, so asking never counts as claiming.
 */

export const COMMENT_MAX_LENGTH = 1000;

export type CommentRejection = Rejection<
	"empty" | "too_long" | "unverified" | "blocked" | "closed" | "not_found" | "rate_limited"
>;

/** What the rules need to know about someone who wants to post. */
export interface CommentPoster {
	readonly isSeller: boolean;
	readonly emailVerified: boolean;
	/** The seller blocked them. */
	readonly blocked: boolean;
}

/**
 * Whether someone who can see the sale may post on one of its items. Questions are open while
 * the sale is scheduled or live; afterwards only the seller can still answer.
 *
 * @spec QA-post
 */
export function canComment(
	saleStatus: string,
	poster: CommentPoster,
	kind: "question" | "answer",
): Result<true, CommentRejection> {
	const open = saleStatus === "scheduled" || saleStatus === "live";
	if (poster.isSeller) {
		return kind === "answer" && (open || saleStatus === "closed")
			? ok(true)
			: reject("closed", "You can only answer questions on your own sale");
	}
	if (!open) return reject("closed", "Questions are closed for this sale");
	if (poster.blocked) return reject("blocked", "This seller isn't taking questions from you");
	if (!poster.emailVerified) return reject("unverified", "Verify your email to ask a question");
	return ok(true);
}

/** Text only, trimmed, 1 to COMMENT_MAX_LENGTH characters. */
export function validateComment(body: string): Result<string, CommentRejection> {
	const trimmed = body.trim();
	if (trimmed === "") return reject("empty", "Write something first");
	if (trimmed.length > COMMENT_MAX_LENGTH)
		return reject("too_long", `Use at most ${COMMENT_MAX_LENGTH} characters`);
	return ok(trimmed);
}

export interface StoredComment {
	readonly id: string;
	readonly parentId: string | null;
	readonly createdAt: number;
	readonly deletedAt: number | null;
}

export interface CommentThread<C extends StoredComment> {
	readonly question: C;
	readonly answers: readonly C[];
}

/**
 * Groups comments into threads, one level deep: newest question first, its answers oldest first.
 * A removed comment is left out, but a removed question stays (as a placeholder) while it has answers.
 *
 * @spec QA-threads
 */
export function commentThreads<C extends StoredComment>(comments: readonly C[]): CommentThread<C>[] {
	const byAge = comments.toSorted((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
	return byAge
		.filter((c) => c.parentId === null)
		.map((question) => ({
			question,
			answers: byAge.filter((c) => c.parentId === question.id && c.deletedAt === null),
		}))
		.filter((t) => t.question.deletedAt === null || t.answers.length > 0)
		.toReversed();
}
