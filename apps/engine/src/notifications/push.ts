import { buildPushPayload, type VapidKeys } from "@block65/webcrypto-web-push";
import {
	parseNotificationPayload,
	PUSH_GIVE_UP_AFTER,
	pushContents,
	SELLER_DIGEST_WINDOW,
	type NotificationType,
	type PushContent,
} from "@claimsale/core";
import { Clock, Effect } from "effect";
import type { NotifyDeps } from "./index.ts";
import { d1 } from "./store.ts";

/**
 * Web push delivery (PLAN §5 "Notifications", S14). `writeNotifications` marks what is pushed;
 * a `push_deliver` message (or the cron) claims a user's due rows and sends them to each of the
 * user's devices. Endpoints and keys are never logged.
 */

/** Users handled by one `push_deliver` message. */
const PUSH_CHUNK = 20;
const TIMEOUT = 10_000;
const RETRY_DELAY = 5 * 60_000;
/** How long a push service keeps a push for a device that is offline. */
const TTL_SECONDS = 24 * 3600;
const SWEEP_LIMIT = 50;

interface Planned {
	readonly id: string;
	readonly user_id: string;
	readonly push_status: string | null;
}

const usersWith = (inserted: readonly Planned[], status: string) => [
	...new Set(inserted.filter((r) => r.push_status === status).map((r) => r.user_id)),
];

/** Schedules the pushes of newly written notifications. */
export const queuePushes = (deps: NotifyDeps, inserted: readonly Planned[]) =>
	Effect.gen(function* () {
		if (!deps.push) return;
		const send = (users: readonly string[], delaySeconds: number) =>
			Effect.tryPromise(async () => {
				const messages = [];
				for (let i = 0; i < users.length; i += PUSH_CHUNK)
					messages.push({
						body: { kind: "push_deliver", user_ids: users.slice(i, i + PUSH_CHUNK) },
						contentType: "json" as const,
						delaySeconds,
					});
				for (let i = 0; i < messages.length; i += 100) await deps.queue.sendBatch(messages.slice(i, i + 100));
			});
		yield* send(usersWith(inserted, "pending"), 0);
		const batched = usersWith(inserted, "batched");
		if (batched.length === 0) return;
		// The first activity of a window schedules its push; later activity joins it.
		const starting = yield* d1("push windows", async () => {
			const { results } = await deps.db
				.prepare(
					`SELECT value AS id FROM json_each(?1) WHERE NOT EXISTS (
						SELECT 1 FROM notifications n WHERE n.user_id = value AND n.push_status = 'batched'
						AND n.id NOT IN (SELECT value FROM json_each(?2)))`,
				)
				.bind(JSON.stringify(batched), JSON.stringify(inserted.map((r) => r.id)))
				.all<{ id: string }>();
			return results.map((r) => r.id);
		});
		yield* send(starting, SELLER_DIGEST_WINDOW / 1000);
	});

interface DueRow {
	readonly id: string;
	readonly type: NotificationType;
	readonly payload: string | null;
	readonly read_at: number | null;
	readonly created_at: number;
}

/**
 * Claims a user's due rows (`→ sent`), so the queue and the cron never both push one. A seller's
 * batched rows all go once the oldest is due (PUSH-what).
 */
const claimDue = (db: D1Database, userId: string, now: number) =>
	d1("claim pushes", async () => {
		const { results } = await db
			.prepare(
				`UPDATE notifications SET push_status = 'sent' WHERE user_id = ?1 AND (
					(push_status = 'pending' AND push_due_at <= ?2)
					OR (push_status = 'batched' AND (SELECT min(b.push_due_at) FROM notifications b
						WHERE b.user_id = ?1 AND b.push_status = 'batched') <= ?2)
				) RETURNING id, type, payload, read_at, created_at`,
			)
			.bind(userId, now)
			.all<DueRow>();
		return results.toSorted((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1));
	});

const setStatus = (db: D1Database, rowIds: readonly string[], status: string, dueAt: number | null) =>
	d1("settle pushes", async () => {
		if (rowIds.length === 0) return;
		await db
			.prepare(
				"UPDATE notifications SET push_status = ?2, push_due_at = ?3 WHERE id IN (SELECT value FROM json_each(?1))",
			)
			.bind(JSON.stringify(rowIds), status, dueAt)
			.run();
	});

interface Device {
	readonly id: string;
	readonly endpoint: string;
	readonly p256dh: string;
	readonly auth: string;
}

/** @spec PUSH-session — only devices whose session is still signed in. */
const devicesOf = (db: D1Database, userId: string, now: number) =>
	d1("push devices", async () => {
		const { results } = await db
			.prepare(
				`SELECT d.id, d.endpoint, d.p256dh, d.auth FROM push_subscriptions d
				JOIN sessions s ON s.id = d.session_id AND s.expires_at > ?2 WHERE d.user_id = ?1`,
			)
			.bind(userId, now)
			.all<Device>();
		return results;
	});

type Answer = "sent" | "gone" | "refused" | "later";

/** `gone`: the browser unsubscribed. `later`: worth another try. */
const pushTo = (device: Device, content: PushContent, keys: VapidKeys) =>
	Effect.promise(async (): Promise<Answer> => {
		let request;
		try {
			request = await buildPushPayload(
				{ data: { ...content }, options: { ttl: TTL_SECONDS, urgency: "normal" } },
				{
					endpoint: device.endpoint,
					expirationTime: null,
					keys: { p256dh: device.p256dh, auth: device.auth },
				},
				keys,
			);
		} catch {
			// The browser's key isn't a point on the curve, or ours are malformed.
			return "refused";
		}
		try {
			const response = await fetch(device.endpoint, {
				method: "POST",
				headers: request.headers,
				body: request.body,
				redirect: "manual",
				signal: AbortSignal.timeout(TIMEOUT),
			});
			await response.body?.cancel();
			if (response.ok) return "sent";
			if (response.status === 404 || response.status === 410) return "gone";
			return response.status === 429 || response.status >= 500 ? "later" : "refused";
		} catch {
			// The error can quote the endpoint, so it isn't kept.
			return "later";
		}
	});

/**
 * Pushes one user's due notifications to every device.
 *
 * @spec PUSH-delivery — a device that unsubscribed is forgotten; when no device could be reached
 * the rows are tried again for a while; what was read meanwhile isn't pushed.
 */
const deliverTo = (deps: NotifyDeps, keys: VapidKeys, userId: string) =>
	Effect.gen(function* () {
		const now = yield* Clock.currentTimeMillis;
		const rows = yield* claimDue(deps.db, userId, now);
		if (rows.length === 0) return;
		const unread = rows.filter((r) => r.read_at === null);
		yield* setStatus(
			deps.db,
			rows.filter((r) => r.read_at !== null).map((r) => r.id),
			"skipped",
			null,
		);
		if (unread.length === 0) return;
		const devices = yield* devicesOf(deps.db, userId, now);
		const contents = pushContents(
			unread.map((r) => ({ id: r.id, type: r.type, payload: parseNotificationPayload(r.payload) })),
		);
		const answers = yield* Effect.forEach(
			devices.flatMap((device) => contents.map((content) => ({ device, content }))),
			({ device, content }) =>
				pushTo(device, content, keys).pipe(Effect.map((answer) => ({ answer, id: device.id }))),
			{ concurrency: 4 },
		);
		const count = (a: Answer) => answers.filter((r) => r.answer === a).length;
		const gone = [...new Set(answers.filter((a) => a.answer === "gone").map((a) => a.id))];
		if (gone.length > 0)
			yield* d1("forget devices", () =>
				deps.db
					.prepare("DELETE FROM push_subscriptions WHERE id IN (SELECT value FROM json_each(?1))")
					.bind(JSON.stringify(gone))
					.run(),
			);
		if (count("sent") === 0) {
			const oldest = Math.min(...unread.map((r) => r.created_at));
			const again = count("later") > 0 && now - oldest < PUSH_GIVE_UP_AFTER;
			yield* setStatus(
				deps.db,
				unread.map((r) => r.id),
				again ? "pending" : devices.length === 0 ? "skipped" : "failed",
				again ? now + RETRY_DELAY : null,
			);
		}
		const log = count("later") + count("refused") > 0 ? Effect.logWarning : Effect.logInfo;
		yield* log("push delivery").pipe(
			Effect.annotateLogs({
				notifications: unread.length,
				devices: devices.length,
				sent: count("sent"),
				gone: count("gone"),
				later: count("later"),
				refused: count("refused"),
			}),
		);
	});

export const deliverPushes = (deps: NotifyDeps, userIds: readonly string[]) => {
	const { push } = deps;
	if (!push) return Effect.void;
	return Effect.forEach(userIds, (userId) => deliverTo(deps, push, userId), {
		concurrency: 4,
		discard: true,
	});
};

/** Cron backstop: due pushes whose queue message was lost, and retries. */
export const sweepPushes = (deps: NotifyDeps) =>
	Effect.gen(function* () {
		if (!deps.push) return;
		const now = yield* Clock.currentTimeMillis;
		const users = yield* d1("due pushes", async () => {
			const { results } = await deps.db
				.prepare(
					`SELECT DISTINCT user_id FROM notifications
					WHERE push_status IN ('pending', 'batched') AND push_due_at <= ?1 LIMIT ?2`,
				)
				.bind(now, SWEEP_LIMIT)
				.all<{ user_id: string }>();
			return results.map((r) => r.user_id);
		});
		yield* deliverPushes(deps, users);
	});
