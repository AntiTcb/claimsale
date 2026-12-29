import {
	canComment,
	checkAnswerMedia,
	commentThreads,
	hasPaymentHandle,
	ok,
	reject,
	validateComment,
	type CommentRejection,
	type Millis,
	type Rejection,
	type Result,
} from "@claimsale/core";
import { and, desc, eq, inList, isNull, type Db } from "@claimsale/db";
import { commentMedia, comments } from "@claimsale/db/messaging";
import { users } from "@claimsale/db/schema";
import { uuidv7 } from "uuidv7";
import type { CommentView, QuestionThread } from "#lib/questions.ts";
import { mediaByComment, unpostedMedia } from "./answer-media.ts";
import { isBlocked } from "./messaging.ts";
import { fileReport } from "./moderation.ts";
import { consume, type Limit } from "./rate-limit.ts";

/**
 * Per-item Q&A in D1 (PLAN §3 "Q&A"). Callers have already checked that the viewer can see the
 * sale (SM-2-visibility) and that the item belongs to it. Bodies are never logged.
 */

/** Posts per account per hour, across all items. */
export const COMMENT_LIMIT: Limit = { windowMs: 3_600_000, max: 30 };
/** The newest comments of an item that the page loads. */
const SHOWN = 300;

export interface CommentViewer {
	readonly id: string | null;
	readonly isSeller: boolean;
	readonly isAdmin: boolean;
}

/**
 * An item's questions with their answers.
 *
 * @spec QA-threads — the seller's answers are marked; removed text never leaves the server.
 */
export async function itemQuestions(
	db: Db,
	item: { id: string; sellerId: string },
	viewer: CommentViewer,
): Promise<QuestionThread[]> {
	const media = await mediaByComment(db, item.id);
	const rows = await db
		.select({
			id: comments.id,
			parentId: comments.parentId,
			userId: comments.userId,
			body: comments.body,
			createdAt: comments.createdAt,
			deletedAt: comments.deletedAt,
			handle: users.handle,
			displayName: users.displayName,
		})
		.from(comments)
		.innerJoin(users, eq(users.id, comments.userId))
		.where(eq(comments.itemId, item.id))
		.orderBy(desc(comments.createdAt), desc(comments.id))
		.limit(SHOWN)
		.all();
	const view = (c: (typeof rows)[number]): CommentView => {
		const shown = c.deletedAt === null;
		const mine = viewer.id === c.userId;
		return {
			id: c.id,
			body: shown ? c.body : null,
			author: shown ? { handle: c.handle, displayName: c.displayName } : null,
			fromSeller: shown && c.userId === item.sellerId,
			mine: shown && mine,
			canRemove: shown && (mine || viewer.isSeller || viewer.isAdmin),
			paymentWarning: shown && hasPaymentHandle(c.body),
			media: shown ? (media.get(c.id) ?? []) : [],
			createdAt: c.createdAt,
		};
	};
	return commentThreads(rows).map((t) => ({ question: view(t.question), answers: t.answers.map(view) }));
}

/**
 * Posts a question, or an answer to one of this item's questions.
 *
 * @spec QA-post
 * @spec QA-threads — an answer always belongs to a question of the same item, never to an answer.
 * @spec QA-media — `mediaIds` are files the seller uploaded for this item and hasn't posted yet.
 */
export async function postComment(
	db: Db,
	target: {
		item: { id: string; sellerId: string };
		saleStatus: string;
		/** The question being answered; null to ask one. */
		questionId: string | null;
	},
	author: { id: string; emailVerified: boolean },
	body: string,
	now: Millis,
	mediaIds: readonly string[] = [],
): Promise<Result<{ id: string }, CommentRejection>> {
	const { item, questionId } = target;
	const allowed = canComment(
		target.saleStatus,
		{
			isSeller: author.id === item.sellerId,
			emailVerified: author.emailVerified,
			blocked: await isBlocked(db, item.sellerId, author.id),
		},
		questionId === null ? "question" : "answer",
	);
	if (!allowed.ok) return allowed;
	const wanted = [...new Set(mediaIds)];
	const media =
		wanted.length === 0 ? [] : await unpostedMedia(db, { itemId: item.id, uploaderId: author.id }, wanted);
	const attachable = checkAnswerMedia(
		media.map((m) => m.kind),
		{ isSeller: author.id === item.sellerId, kind: questionId === null ? "question" : "answer" },
	);
	if (!attachable.ok) return attachable;
	if (media.length < wanted.length)
		return reject("media_missing", "A photo or video is no longer there. Add it again.");
	const text = validateComment(body, media.length);
	if (!text.ok) return text;
	if (questionId !== null) {
		const question = await db
			.select({ id: comments.id })
			.from(comments)
			.where(
				and(
					eq(comments.id, questionId),
					eq(comments.itemId, item.id),
					isNull(comments.parentId),
					isNull(comments.deletedAt),
				),
			)
			.get();
		if (!question) return reject("not_found", "That question was removed");
	}
	if (!(await consume(db, `comment:${author.id}`, COMMENT_LIMIT, now)))
		return reject("rate_limited", "You've posted a lot. Try again later.");
	const id = uuidv7();
	const insert = db.insert(comments).values({
		id,
		itemId: item.id,
		userId: author.id,
		parentId: questionId,
		body: text.value,
		createdAt: now,
	});
	if (media.length === 0) await insert;
	else {
		const ids = media.map((m) => m.id);
		await db.batch([
			insert,
			db
				.update(commentMedia)
				.set({ commentId: id })
				.where(and(inList(commentMedia.id, ids), isNull(commentMedia.commentId))),
		]);
	}
	return ok({ id });
}

/**
 * Takes a comment off the page. The row stays, so a report about it can still be decided.
 *
 * @spec QA-delete — its author, the sale's seller or an admin. For a seller or an author,
 * `itemId` ties it to the item whose sale was checked.
 */
export async function removeComment(
	db: Db,
	commentId: string,
	by: { id: string; isSeller: boolean; isAdmin: boolean; itemId?: string },
	now: Millis,
): Promise<Result<true, Rejection>> {
	const updated = await db
		.update(comments)
		.set({ deletedAt: now })
		.where(
			and(
				eq(comments.id, commentId),
				isNull(comments.deletedAt),
				by.itemId === undefined ? undefined : eq(comments.itemId, by.itemId),
				by.isSeller || by.isAdmin ? undefined : eq(comments.userId, by.id),
			),
		)
		.returning({ id: comments.id })
		.all();
	return updated.length > 0 ? ok(true) : reject("not_found", "There's nothing to remove there");
}

/**
 * Reports a comment shown on this item to the admin queue.
 *
 * @spec QA-report — one open report per comment and reporter; nobody can report their own.
 */
export async function reportComment(
	db: Db,
	itemId: string,
	reporterId: string,
	input: { commentId: string; reason: string; details: string },
	now: Millis,
): Promise<Result<{ id: string }, Rejection>> {
	const comment = await db
		.select({ userId: comments.userId })
		.from(comments)
		.where(and(eq(comments.id, input.commentId), eq(comments.itemId, itemId), isNull(comments.deletedAt)))
		.get();
	if (!comment || comment.userId === reporterId)
		return reject("not_found", "There's nothing to report there");
	return fileReport(
		db,
		reporterId,
		{ targetKind: "comment", targetId: input.commentId, reason: input.reason, details: input.details },
		now,
	);
}
