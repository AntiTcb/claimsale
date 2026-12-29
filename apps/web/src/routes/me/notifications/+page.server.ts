import { CATEGORY_LABELS, NOTIFICATION_CATEGORIES } from "@claimsale/core";
import { fail, redirect } from "@sveltejs/kit";
import { env } from "cloudflare:workers";
import { db } from "#lib/server/context.ts";
import { field } from "#lib/server/forms.ts";
import {
	listNotifications,
	markAllRead,
	openNotification,
	readPreferences,
	savePreferences,
} from "#lib/server/notifications.ts";
import { pushPublicKey, sessionEndpoint } from "#lib/server/push.ts";
import { requireUser } from "#lib/server/sell.ts";
import type { Actions, PageServerLoad } from "./$types";

/** The bell's page: notifications, newest first, and which ones are also emailed (WS-K). */
export const load: PageServerLoad = async (event) => {
	const user = requireUser(event);
	const sessionId = event.locals.session?.id ?? "";
	const [notifications, preferences, pushKey, endpoint] = await Promise.all([
		listNotifications(db(), user.id),
		readPreferences(db(), user.id),
		pushPublicKey(env.ENGINE),
		sessionEndpoint(db(), sessionId),
	]);
	return {
		notifications,
		emailVerified: user.emailVerified,
		/** Null while web push isn't set up: the page doesn't offer it (PUSH-off). */
		push: pushKey === null ? null : { publicKey: pushKey, endpoint },
		categories: NOTIFICATION_CATEGORIES.map((id) => ({
			id,
			...CATEGORY_LABELS[id],
			email: !preferences.emailOff.has(id),
			push: !preferences.pushOff.has(id),
		})),
	};
};

export const actions: Actions = {
	/** Opens one notification: marks it read and goes where it points. */
	open: async (event) => {
		const user = requireUser(event);
		const path = await openNotification(
			db(),
			user.id,
			field(await event.request.formData(), "id"),
			Date.now(),
		);
		if (!path) return fail(404, { action: "open" as const, message: "That notification is gone" });
		return redirect(303, path);
	},

	readAll: async (event) => {
		const user = requireUser(event);
		await markAllRead(db(), user.id, Date.now());
		return { action: "readAll" as const, done: true };
	},

	/**
	 * @spec NOTIF-preferences
	 * @spec PUSH-preferences
	 */
	preferences: async (event) => {
		const user = requireUser(event);
		const data = await event.request.formData();
		const chosen = (name: string) => data.getAll(name).filter((v): v is string => typeof v === "string");
		await savePreferences(
			db(),
			user.id,
			chosen("email"),
			data.has("pushShown") ? chosen("push") : null,
			Date.now(),
		);
		return { action: "preferences" as const, saved: true };
	},
};
