import { type Millis } from "./common.ts";
import {
	categoryOf,
	describeNotification,
	SELLER_DIGEST_WINDOW,
	sellerDigest,
	type NotificationCategory,
	type NotificationPayload,
	type NotificationType,
} from "./notifications.ts";

/**
 * Web push (PLAN §4 Phase 2, §5 "Notifications", TECH_STACK S14): which notifications are also
 * pushed to a user's devices, when, and what they say. Pure; the engine encrypts and sends them.
 */

/** Devices kept per user; turning push on somewhere else drops the oldest. */
export const MAX_PUSH_DEVICES = 10;
/** A push that no device could be sent for this long after it was due is given up. */
export const PUSH_GIVE_UP_AFTER: Millis = 30 * 60_000;

/**
 * The push services browsers use: Chrome, Edge and Samsung (FCM), Firefox, Edge on Windows
 * (WNS) and Safari.
 */
const PUSH_SERVICE =
	/^https:\/\/(?:fcm\.googleapis\.com|(?:[a-z0-9-]+\.)*(?:push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com))\/[\x21-\x7e]+$/;
const P256DH = /^B[\w-]{86}$/;
const AUTH = /^[\w-]{22}$/;

export interface PushKeys {
	readonly endpoint: string;
	readonly p256dh: string;
	readonly auth: string;
}

/**
 * Reads the subscription a browser made. The endpoint is an address our server will call, so
 * only the known push services are accepted.
 *
 * @spec PUSH-endpoint
 */
export function parsePushSubscription(input: unknown): PushKeys | null {
	if (typeof input !== "object" || input === null) return null;
	const { endpoint, keys } = input as { endpoint?: unknown; keys?: unknown };
	if (typeof endpoint !== "string" || endpoint.length > 1000 || !PUSH_SERVICE.test(endpoint)) return null;
	if (typeof keys !== "object" || keys === null) return null;
	const { p256dh, auth } = keys as { p256dh?: unknown; auth?: unknown };
	if (typeof p256dh !== "string" || !P256DH.test(p256dh)) return null;
	if (typeof auth !== "string" || !AUTH.test(auth)) return null;
	return { endpoint, p256dh, auth };
}

/** `batched`: a seller's activity, sent as one push per window. */
export type PushStatus = "pending" | "batched" | "sent" | "skipped" | "failed";

/**
 * Whether and when a notification is pushed; null when it isn't.
 *
 * @spec PUSH-what — messages and answers at once; a seller's activity as one push per digest
 * window; a win not at all, like its email (NOTIF-buyer-wins-invoice).
 * @spec PUSH-preferences
 */
export function pushPlan(
	type: NotificationType,
	recipient: { readonly hasDevice: boolean; readonly pushOff: ReadonlySet<NotificationCategory> },
	now: Millis,
	holdForInvoice = false,
): { readonly status: "pending" | "batched"; readonly dueAt: Millis } | null {
	const category = categoryOf(type);
	if (!recipient.hasDevice || holdForInvoice || recipient.pushOff.has(category)) return null;
	return category === "selling"
		? { status: "batched", dueAt: now + SELLER_DIGEST_WINDOW }
		: { status: "pending", dueAt: now };
}

/** What the service worker shows. `tag`: a repeat of the same push replaces it on the device. */
export interface PushContent {
	readonly title: string;
	readonly body: string;
	readonly path: string;
	readonly tag: string;
}

/** Notifications pushed one by one at most; more become a single "N new notifications". */
export const MAX_SEPARATE_PUSHES = 3;

/** Cut by code points, so an emoji is never split. */
const cut = (text: string, max: number) => {
	const chars = Array.from(text);
	return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : text;
};

/** The pushes for one user's due notifications. */
export function pushContents(
	rows: ReadonlyArray<{
		readonly id: string;
		readonly type: NotificationType;
		readonly payload: NotificationPayload;
	}>,
): PushContent[] {
	const out: PushContent[] = [];
	const selling = rows.filter((r) => categoryOf(r.type) === "selling");
	const others = rows.filter((r) => categoryOf(r.type) !== "selling");
	if (selling.length > 0) {
		const digest = sellerDigest(selling);
		out.push({
			title: digest.subject,
			body: digest.lines.slice(0, 3).join("\n"),
			path: digest.path,
			tag: "selling",
		});
	}
	if (others.length > MAX_SEPARATE_PUSHES) {
		out.push({
			title: `${others.length} new notifications`,
			body: others
				.slice(0, 3)
				.map((r) => describeNotification(r.type, r.payload).title)
				.join("\n"),
			path: "/me/notifications",
			tag: others[0]!.id,
		});
	} else {
		for (const row of others) {
			const copy = describeNotification(row.type, row.payload);
			out.push({ title: copy.title, body: copy.body, path: copy.path, tag: row.id });
		}
	}
	return out.map((c) => ({ ...c, title: cut(c.title, 120), body: cut(c.body, 400) }));
}
