import { ok, reject, type Millis, type Rejection, type Result } from "@claimsale/core";
import { and, desc, eq, inList, type Db } from "@claimsale/db";
import { blocks, users } from "@claimsale/db/schema";
import type { BuyerHistory } from "#lib/buyer-history.ts";
import { sellerBuyerHistory } from "./buyer-history.ts";
import { userIdByHandle } from "./follows.ts";

/**
 * The seller's block list (PLAN §4 Phase 2, §9). A blocked user still sees the seller's
 * sales but can't claim, offer (the engine checks, SM-4.1-buyer-requirements) or message
 * (MSG-block). Callers tell the engine with `buyerStandingChanged`, so a block counts at once.
 *
 * @spec BLOCK-seller-list — only the seller sees or changes their list; the note is never
 * shown to the blocked user.
 */

export const BLOCK_NOTE_MAX = 300;

/** What a block from a conversation stores as its reason (messaging.ts, before notes existed). */
const FROM_MESSAGES = "messages";

export interface BlockedUser {
	readonly userId: string;
	readonly handle: string | null;
	readonly displayName: string;
	/** The seller's own note, or null. */
	readonly note: string | null;
	readonly fromMessages: boolean;
	readonly blockedAt: Millis;
	readonly history: BuyerHistory | null;
}

export type BlockRejection = Rejection<"not_found" | "self" | "invalid_note">;

/** Everyone the seller blocked, newest first, with their history in this seller's sales. */
export async function listBlocks(db: Db, sellerId: string): Promise<BlockedUser[]> {
	const rows = await db
		.select({
			userId: blocks.blockedUserId,
			handle: users.handle,
			displayName: users.displayName,
			reason: blocks.reason,
			blockedAt: blocks.createdAt,
		})
		.from(blocks)
		.innerJoin(users, eq(users.id, blocks.blockedUserId))
		.where(eq(blocks.sellerId, sellerId))
		.orderBy(desc(blocks.createdAt), desc(blocks.blockedUserId))
		.all();
	const history = await sellerBuyerHistory(
		db,
		sellerId,
		rows.map((r) => r.userId),
	);
	return rows.map(({ reason, ...row }) => ({
		...row,
		note: reason === FROM_MESSAGES ? null : reason,
		fromMessages: reason === FROM_MESSAGES,
		history: history[row.userId] ?? null,
	}));
}

/** Which of these users the seller has blocked. */
export async function blockedAmong(
	db: Db,
	sellerId: string,
	userIds: readonly string[],
): Promise<Set<string>> {
	if (userIds.length === 0) return new Set();
	const rows = await db
		.select({ id: blocks.blockedUserId })
		.from(blocks)
		.where(and(eq(blocks.sellerId, sellerId), inList(blocks.blockedUserId, [...new Set(userIds)])))
		.all();
	return new Set(rows.map((r) => r.id));
}

/** Blocks a user by ID (the control room). Blocking again replaces the note only if there is a new one. */
export async function blockUser(
	db: Db,
	sellerId: string,
	userId: string,
	noteText: string,
	now: Millis,
): Promise<Result<{ userId: string }, BlockRejection>> {
	const note = noteText.trim();
	if (note.length > BLOCK_NOTE_MAX)
		return reject("invalid_note", `Use at most ${BLOCK_NOTE_MAX} characters for the note`);
	if (userId === sellerId) return reject("self", "You can't block yourself");
	const target = await db.select({ id: users.id }).from(users).where(eq(users.id, userId)).get();
	if (!target) return reject("not_found", "No one has that handle");
	const insert = db
		.insert(blocks)
		.values({ sellerId, blockedUserId: userId, reason: note || null, createdAt: now });
	if (note)
		await insert.onConflictDoUpdate({
			target: [blocks.sellerId, blocks.blockedUserId],
			set: { reason: note },
		});
	else await insert.onConflictDoNothing();
	return ok({ userId });
}

/** Blocks by @handle (the block list page). */
export async function blockByHandle(
	db: Db,
	sellerId: string,
	handleText: string,
	note: string,
	now: Millis,
): Promise<Result<{ userId: string }, BlockRejection>> {
	const handle = handleText.trim().replace(/^@/, "");
	const userId = handle ? await userIdByHandle(db, handle) : undefined;
	if (!userId) return reject("not_found", "No one has that handle");
	return blockUser(db, sellerId, userId, note, now);
}

export async function unblockUser(db: Db, sellerId: string, userId: string): Promise<void> {
	await db.delete(blocks).where(and(eq(blocks.sellerId, sellerId), eq(blocks.blockedUserId, userId)));
}
