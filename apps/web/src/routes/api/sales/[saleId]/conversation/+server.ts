import { json } from "@sveltejs/kit";
import { cookieSecret, db } from "#lib/server/context.ts";
import {
	findBuyerConversation,
	isBlocked,
	loadConversation,
	markRead,
	type MessageView,
} from "#lib/server/messaging.ts";
import { markConversationNotificationsRead } from "#lib/server/notifications.ts";
import { accessFor, unlockCookieName } from "#lib/server/sale-access.ts";
import { findSaleById } from "#lib/server/sales.ts";
import type { RequestHandler } from "./$types";

/**
 * The buyer's conversation about a sale, for the "Message the seller" modal on its page.
 * Like the thread page, showing it marks it read. Sending stays the form action of
 * /s/[slug]/message.
 *
 * @spec MSG-one-conversation — only ever the signed-in buyer's own conversation.
 * @spec SM-2-visibility — a sale the viewer can't open can't be messaged about either.
 */
export const GET: RequestHandler = async ({ params, locals, cookies }) => {
	const user = locals.user;
	if (!user) return json({ message: "Sign in first" }, { status: 401 });
	const sale = await findSaleById(db(), params.saleId);
	const access =
		sale &&
		(await accessFor(db(), cookieSecret(), sale, {
			user,
			unlockCookie: cookies.get(unlockCookieName(sale.id)),
		}));
	if (!sale || access !== "ok" || sale.sellerId === user.id || sale.status === "draft")
		return json({ message: "No such sale" }, { status: 404 });

	const [blocked, existing] = await Promise.all([
		isBlocked(db(), sale.sellerId, user.id),
		findBuyerConversation(db(), sale.id, user.id),
	]);
	let conversation: { id: string; messages: readonly MessageView[] } | null = null;
	if (existing?.lastMessageAt) {
		const thread = await loadConversation(db(), existing.id, user.id);
		if (thread) {
			const now = Date.now();
			await Promise.all([
				markRead(db(), thread, now),
				markConversationNotificationsRead(db(), user.id, thread.id, now),
			]);
			conversation = { id: thread.id, messages: thread.messages };
		}
	}
	return json({ blocked, conversation }, { headers: { "cache-control": "no-store" } });
};
