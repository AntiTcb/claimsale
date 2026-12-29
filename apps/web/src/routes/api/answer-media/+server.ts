import { canComment } from "@claimsale/core";
import { json } from "@sveltejs/kit";
import { addAnswerPhoto, addAnswerVideo } from "#lib/server/answer-media.ts";
import { db, imageStore } from "#lib/server/context.ts";
import { MAX_BYTES } from "#lib/server/image-sanitize.ts";
import { findItem } from "#lib/server/items.ts";
import { findSaleById } from "#lib/server/sales.ts";
import { answerMediaUrl } from "#lib/questions.ts";
import type { RequestHandler } from "./$types";

/**
 * Receives one photo or video for the seller's next Q&A answer on `?sale=&item=`. The body is the
 * file itself; a video streams through to R2.
 *
 * @spec QA-media — only the sale's seller, while they can still answer.
 */
export const POST: RequestHandler = async ({ request, url, locals }) => {
	const user = locals.user;
	if (!user) return json({ message: "Sign in first" }, { status: 401 });
	const sale = await findSaleById(db(), url.searchParams.get("sale") ?? "");
	const item =
		sale?.sellerId === user.id
			? await findItem(db(), sale.id, url.searchParams.get("item") ?? "")
			: undefined;
	if (!sale || !item) return json({ message: "No such item" }, { status: 404 });
	const open = canComment(
		sale.status,
		{ isSeller: true, emailVerified: user.emailVerified, blocked: false },
		"answer",
	);
	if (!open.ok) return json({ message: "Questions are closed for this sale" }, { status: 409 });

	const upload = { itemId: item.id, uploaderId: user.id };
	const length = Number(request.headers.get("content-length") ?? "0");
	const now = Date.now();
	const video = request.headers.get("content-type")?.startsWith("video/") ?? false;
	if (!video && length > MAX_BYTES) return json({ message: "Photos can be up to 5 MB" }, { status: 413 });
	if (!request.body) return json({ message: "Pick a photo or video" }, { status: 400 });
	const added = video
		? await addAnswerVideo(db(), imageStore(), upload, request.body, length, now)
		: await addAnswerPhoto(db(), imageStore(), upload, new Uint8Array(await request.arrayBuffer()), now);
	if (!added.ok) {
		const { code, message } = added.error;
		const status = code === "rate_limited" ? 429 : code === "too_large" ? 413 : 400;
		return json({ code, message }, { status });
	}
	const { id, kind } = added.value;
	return json({ id, kind, url: answerMediaUrl(id) }, { status: 201 });
};
