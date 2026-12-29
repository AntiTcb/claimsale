import { error } from "@sveltejs/kit";
import { isAdmin } from "#lib/server/admin.ts";
import { byteRange, findAnswerMedia } from "#lib/server/answer-media.ts";
import { cookieSecret, db, imageStore } from "#lib/server/context.ts";
import { accessFor, unlockCookieName } from "#lib/server/sale-access.ts";
import { findSaleById } from "#lib/server/sales.ts";
import type { RequestHandler } from "./$types";

/**
 * A photo or video from one of the seller's answers.
 *
 * @spec QA-media-access — whoever can see the sale, while the answer is shown; before it is posted
 * only the seller; admins always (reports). Never cached, so removing an answer ends it at once.
 */
export const GET: RequestHandler = async ({ params, request, locals, cookies }) => {
	const media = await findAnswerMedia(db(), params.mediaId);
	if (!media) error(404, "Not found");
	const own = media.unposted && locals.user?.id === media.uploaderId;
	if (!isAdmin(locals.user) && !own) {
		const sale = media.shown ? await findSaleById(db(), media.sale.id) : undefined;
		if (!sale) error(404, "Not found");
		const access = await accessFor(db(), cookieSecret(), sale, {
			user: locals.user,
			unlockCookie: cookies.get(unlockCookieName(sale.id)),
		});
		if (access !== "ok") error(404, "Not found");
	}
	const headers = {
		"content-type": media.contentType,
		"cache-control": "private, no-store",
		"x-content-type-options": "nosniff",
		"accept-ranges": "bytes",
	};
	const range = byteRange(request.headers.get("range"), media.bytes);
	if (range === "unsatisfiable")
		return new Response(null, {
			status: 416,
			headers: { ...headers, "content-range": `bytes */${media.bytes}` },
		});
	const object = await imageStore().get(media.r2Key, range ? { range } : {});
	if (!object) error(404, "Not found");
	if (!range)
		return new Response(object.body, { headers: { ...headers, "content-length": String(media.bytes) } });
	return new Response(object.body, {
		status: 206,
		headers: {
			...headers,
			"content-length": String(range.length),
			"content-range": `bytes ${range.offset}-${range.offset + range.length - 1}/${media.bytes}`,
		},
	});
};
