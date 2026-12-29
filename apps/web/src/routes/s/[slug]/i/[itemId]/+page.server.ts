import { canComment } from "@claimsale/core";
import { error, fail, redirect } from "@sveltejs/kit";
import { env } from "cloudflare:workers";
import type { QuestionsResult } from "#lib/questions.ts";
import { db, notifyRpc } from "#lib/server/context.ts";
import { field } from "#lib/server/forms.ts";
import { photosByItem } from "#lib/server/images.ts";
import { findItem } from "#lib/server/items.ts";
import { liveSnapshotFor } from "#lib/server/live.ts";
import { isBlocked } from "#lib/server/messaging.ts";
import { notifyCommentPosted } from "#lib/server/notify-rpc.ts";
import { itemQuestions, postComment, removeComment, reportComment } from "#lib/server/questions.ts";
import { runExit } from "#lib/server/runtime.ts";
import { loadSaleForViewer, publicItem, saleBody, saleHeader } from "#lib/server/sale-view.ts";
import { requireUser } from "#lib/server/sell.ts";
import type { Actions, PageServerLoad, RequestEvent } from "./$types";

async function itemFor(event: RequestEvent | Parameters<PageServerLoad>[0]) {
	const { sale, access, isSeller } = await loadSaleForViewer(event, event.params.slug);
	if (access === "locked") redirect(303, `/s/${sale.slug}`);
	const item = await findItem(db(), sale.id, event.params.itemId);
	if (!item) error(404, "No such item");
	return { sale, isSeller, item };
}

/**
 * Item detail, with claim, offer and the buyer's own entry (WS-M2): the same live snapshot
 * as the sale page, for this viewer; and the item's questions (QA-threads).
 *
 * @spec SM-2-visibility — the same access as the sale; a locked sale sends visitors to unlock it.
 * @spec IMG-public-approved
 */
export const load: PageServerLoad = async (event) => {
	const { sale, isSeller, item } = await itemFor(event);
	const user = event.locals.user;
	const viewerId = user?.id ?? null;
	const [photoMap, live, questions, blocked] = await Promise.all([
		photosByItem(db(), [item.id], isSeller ? "visible" : "approved"),
		liveSnapshotFor(env.ENGINE, sale.id, viewerId),
		itemQuestions(
			db(),
			{ id: item.id, sellerId: sale.sellerId },
			{ id: viewerId, isSeller, isAdmin: user?.role === "admin" },
		),
		viewerId === null ? false : isBlocked(db(), sale.sellerId, viewerId),
	]);
	const photos = photoMap.get(item.id) ?? [];
	// A signed-out visitor is judged as if they had an account: the page asks them to sign in.
	const poster = { isSeller, blocked, emailVerified: user?.emailVerified ?? true };
	const ask = canComment(sale.status, poster, "question");
	return {
		saleId: sale.id,
		live,
		isSeller,
		signedIn: viewerId !== null,
		header: saleHeader(sale),
		body: saleBody(sale),
		item: publicItem(item),
		photos: photos.map((p) => ({ id: p.id, url: `/api/images/${p.id}`, width: p.width, height: p.height })),
		questions,
		canAsk: ask.ok,
		canAnswer: canComment(sale.status, poster, "answer").ok,
		/** Why a visitor can't ask; the seller is never told to ask themself. */
		askHint: ask.ok || isSeller ? null : ask.error.message,
	};
};

async function post(event: RequestEvent, answer: boolean) {
	const user = requireUser(event);
	const { sale, item } = await itemFor(event);
	const data = await event.request.formData();
	const body = field(data, "body");
	const questionId = answer ? field(data, "questionId") : null;
	const target = questionId ?? "new";
	const posted = await postComment(
		db(),
		{ item: { id: item.id, sellerId: sale.sellerId }, saleStatus: sale.status, questionId },
		user,
		body,
		Date.now(),
		data.getAll("mediaId").filter((id) => typeof id === "string"),
	);
	if (!posted.ok) {
		return fail<QuestionsResult>(posted.error.code === "rate_limited" ? 429 : 400, {
			target,
			questionError: posted.error.message,
			body,
		});
	}
	await runExit("web.questions.notify", notifyCommentPosted(notifyRpc(), posted.value.id));
	return { target, posted: true } satisfies QuestionsResult;
}

export const actions: Actions = {
	/** @spec QA-post */
	ask: (event) => post(event, false),
	/** @spec QA-post */
	answer: (event) => post(event, true),
	/** @spec QA-delete */
	remove: async (event) => {
		const user = requireUser(event);
		const { item, isSeller } = await itemFor(event);
		const commentId = field(await event.request.formData(), "commentId");
		const removed = await removeComment(
			db(),
			commentId,
			{ id: user.id, isSeller, isAdmin: user.role === "admin", itemId: item.id },
			Date.now(),
		);
		if (!removed.ok)
			return fail<QuestionsResult>(400, { target: commentId, questionError: removed.error.message });
		return { target: commentId, removed: true } satisfies QuestionsResult;
	},
	/** @spec QA-report */
	report: async (event) => {
		const user = requireUser(event);
		const { item } = await itemFor(event);
		const data = await event.request.formData();
		const commentId = field(data, "commentId");
		const filed = await reportComment(
			db(),
			item.id,
			user.id,
			{ commentId, reason: field(data, "reason"), details: field(data, "details") },
			Date.now(),
		);
		if (!filed.ok) {
			return fail<QuestionsResult>(filed.error.code === "rate_limited" ? 429 : 400, {
				target: commentId,
				reportError: filed.error.message,
			});
		}
		return { target: commentId, reported: true } satisfies QuestionsResult;
	},
};
