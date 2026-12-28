import { MAX_PUSH_DEVICES, type Millis, type PushKeys } from "@claimsale/core";
import { and, desc, eq, sql, type Db } from "@claimsale/db";
import { pushSubscriptions } from "@claimsale/db/messaging";
import { uuidv7 } from "uuidv7";

/**
 * The browsers a user turned web push on in. The engine sends to them; endpoints are never
 * logged, and a page only learns its own session's.
 */

/** The key browsers subscribe with, or null: push isn't set up, or the engine is unreachable. */
export async function pushPublicKey(engine: {
	pushPublicKey(): Promise<string | null>;
}): Promise<string | null> {
	try {
		return await engine.pushPublicKey();
	} catch {
		return null;
	}
}

/** The endpoint this session gets push at, so the page can tell whether push is on here. */
export async function sessionEndpoint(db: Db, sessionId: string): Promise<string | null> {
	const row = await db
		.select({ endpoint: pushSubscriptions.endpoint })
		.from(pushSubscriptions)
		.where(eq(pushSubscriptions.sessionId, sessionId))
		.orderBy(desc(pushSubscriptions.createdAt))
		.get();
	return row?.endpoint ?? null;
}

/**
 * Turns push on for the browser of this session. A browser signed in as someone else before
 * now belongs to this user only. False when the session has just ended.
 *
 * @spec PUSH-session
 */
export async function savePushDevice(
	db: Db,
	owner: { readonly userId: string; readonly sessionId: string },
	keys: PushKeys,
	now: Millis,
): Promise<boolean> {
	const id = uuidv7();
	// Selecting from `sessions` stores nothing for a session signed out elsewhere, whose
	// cookie copy may be trusted for another minute (AUTH-session-cookie-cache).
	const [, , saved] = await db.batch([
		db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, keys.endpoint)),
		db.delete(pushSubscriptions).where(eq(pushSubscriptions.sessionId, owner.sessionId)),
		db
			.insert(pushSubscriptions)
			.select(
				sql`SELECT ${id}, s.user_id, s.id, ${keys.endpoint}, ${keys.p256dh}, ${keys.auth}, ${now}
				FROM sessions s WHERE s.id = ${owner.sessionId} AND s.user_id = ${owner.userId}`,
			)
			.returning({ id: pushSubscriptions.id }),
		db.delete(pushSubscriptions).where(
			sql`${pushSubscriptions.userId} = ${owner.userId} AND ${pushSubscriptions.id} NOT IN (
				SELECT id FROM push_subscriptions WHERE user_id = ${owner.userId}
				ORDER BY created_at DESC, id DESC LIMIT ${MAX_PUSH_DEVICES})`,
		),
	]);
	return saved.length > 0;
}

export async function removePushDevice(db: Db, userId: string, endpoint: string): Promise<void> {
	await db
		.delete(pushSubscriptions)
		.where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
}
