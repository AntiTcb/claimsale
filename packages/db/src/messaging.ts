import { sql } from "drizzle-orm";
import {
	type AnySQLiteColumn,
	index,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { items, sales, sessions, users } from "./schema.ts";

/**
 * Notifications and messaging (milestone 9, WS-K; PLAN §3 "Messaging", §5 "Notifications").
 * In its own file, like the catalog and photos, so merges with the core tables stay simple.
 * The `notifications`, `follows` and `blocks` tables are in schema.ts (milestone 4).
 */

const millis = (name: string) => integer(name, { mode: "number" });

/** Per-user email preferences. A missing row means every category is on. */
export const notificationPreferences = sqliteTable("notification_preferences", {
	userId: text("user_id")
		.primaryKey()
		.references(() => users.id, { onDelete: "cascade" }),
	/** JSON array of the categories (core NOTIFICATION_CATEGORIES) with email turned off. */
	emailOff: text("email_off", { mode: "json" })
		.$type<string[]>()
		.notNull()
		.default(sql`'[]'`),
	/** The same for web push (PUSH-preferences). */
	pushOff: text("push_off", { mode: "json" })
		.$type<string[]>()
		.notNull()
		.default(sql`'[]'`),
	updatedAt: millis("updated_at").notNull(),
});

/**
 * A browser that gets web push (PUSH-session). Tied to the session it was turned on in, so
 * signing out of a shared device ends it. The endpoint lets anyone holding our key push: never logged.
 */
export const pushSubscriptions = sqliteTable(
	"push_subscriptions",
	{
		id: text("id").primaryKey(),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		sessionId: text("session_id")
			.notNull()
			.references(() => sessions.id, { onDelete: "cascade" }),
		endpoint: text("endpoint").notNull().unique(),
		/** The browser's public key and shared secret (base64url), for encrypting to it. */
		p256dh: text("p256dh").notNull(),
		auth: text("auth").notNull(),
		createdAt: millis("created_at").notNull(),
	},
	(t) => [
		index("push_subscriptions_user").on(t.userId, t.createdAt),
		index("push_subscriptions_session").on(t.sessionId),
	],
);

/** One conversation per buyer per sale (D18, MSG-one-conversation). */
export const conversations = sqliteTable(
	"conversations",
	{
		id: text("id").primaryKey(),
		saleId: text("sale_id")
			.notNull()
			.references(() => sales.id, { onDelete: "cascade" }),
		buyerId: text("buyer_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		sellerId: text("seller_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		lastMessageAt: millis("last_message_at"),
		/** When each side last read the conversation (unread = a newer message from the other side). */
		buyerReadAt: millis("buyer_read_at"),
		sellerReadAt: millis("seller_read_at"),
		createdAt: millis("created_at").notNull(),
	},
	(t) => [
		uniqueIndex("conversations_sale_buyer").on(t.saleId, t.buyerId),
		index("conversations_buyer").on(t.buyerId, t.lastMessageAt),
		index("conversations_seller").on(t.sellerId, t.lastMessageAt),
	],
);

/** Message bodies are user content: never logged (CLAUDE.md non-negotiable 5). */
export const messages = sqliteTable(
	"messages",
	{
		id: text("id").primaryKey(),
		conversationId: text("conversation_id")
			.notNull()
			.references(() => conversations.id, { onDelete: "cascade" }),
		senderId: text("sender_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		body: text("body").notNull(),
		/** MSG-payment-warning: the body looked like an off-platform payment request. */
		paymentWarning: integer("payment_warning", { mode: "boolean" }).notNull().default(false),
		createdAt: millis("created_at").notNull(),
	},
	(t) => [index("messages_conversation").on(t.conversationId, t.createdAt)],
);

/** Message photos in R2 (the IMAGES bucket, keys under `messages/`), served only to the two parties. */
export const messageAttachments = sqliteTable(
	"message_attachments",
	{
		id: text("id").primaryKey(),
		messageId: text("message_id")
			.notNull()
			.references(() => messages.id, { onDelete: "cascade" }),
		conversationId: text("conversation_id")
			.notNull()
			.references(() => conversations.id, { onDelete: "cascade" }),
		r2Key: text("r2_key").notNull().unique(),
		contentType: text("content_type").notNull(),
		bytes: integer("bytes").notNull(),
		width: integer("width"),
		height: integer("height"),
		createdAt: millis("created_at").notNull(),
	},
	(t) => [index("message_attachments_message").on(t.messageId)],
);

/**
 * Per-item Q&A (PLAN §3 "Q&A", QA-threads): a question, or an answer with the question as its
 * parent. Never linked to claims. Bodies are user content: never logged.
 */
export const comments = sqliteTable(
	"comments",
	{
		id: text("id").primaryKey(),
		itemId: text("item_id")
			.notNull()
			.references(() => items.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		/** The question this answers; null for a question. */
		parentId: text("parent_id").references((): AnySQLiteColumn => comments.id, { onDelete: "cascade" }),
		body: text("body").notNull(),
		createdAt: millis("created_at").notNull(),
		/** Removed by its author, the seller or an admin; the text is kept for reports. */
		deletedAt: millis("deleted_at"),
	},
	(t) => [index("comments_item").on(t.itemId, t.createdAt)],
);

export const COMMENT_MEDIA_KINDS = ["photo", "video"] as const;

/**
 * Photos and videos of the seller's answers (QA-media), in R2 (the IMAGES bucket, under
 * `answers/`). Uploaded before the answer is posted: until then `comment_id` is null, and the
 * engine's cron removes what was never posted (QA-media-cleanup).
 */
export const commentMedia = sqliteTable(
	"comment_media",
	{
		id: text("id").primaryKey(),
		itemId: text("item_id")
			.notNull()
			.references(() => items.id, { onDelete: "cascade" }),
		uploaderId: text("uploader_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		commentId: text("comment_id").references(() => comments.id, { onDelete: "cascade" }),
		kind: text("kind", { enum: COMMENT_MEDIA_KINDS }).notNull(),
		r2Key: text("r2_key").notNull().unique(),
		contentType: text("content_type").notNull(),
		bytes: integer("bytes").notNull(),
		width: integer("width").notNull(),
		height: integer("height").notNull(),
		/** Videos only. */
		durationMs: integer("duration_ms"),
		createdAt: millis("created_at").notNull(),
	},
	(t) => [
		index("comment_media_item").on(t.itemId),
		index("comment_media_comment").on(t.commentId, t.createdAt),
	],
);

/**
 * A Pro seller's Discord webhook (D19, DISCORD-webhook-url). The token lets anyone post to the
 * seller's channel: never logged, never sent back to a page.
 */
export const discordWebhooks = sqliteTable("discord_webhooks", {
	sellerId: text("seller_id")
		.primaryKey()
		.references(() => users.id, { onDelete: "cascade" }),
	webhookId: text("webhook_id").notNull(),
	token: text("token").notNull(),
	/** JSON array of core DISCORD_EVENTS to post. */
	events: text("events", { mode: "json" }).$type<string[]>().notNull(),
	/** Discord said the webhook is gone or refused it; nothing is sent until the seller fixes it. */
	brokenAt: millis("broken_at"),
	updatedAt: millis("updated_at").notNull(),
});

export const DISCORD_POST_STATUSES = ["pending", "sent", "skipped", "failed"] as const;

/** One post per event of a sale (DISCORD-delivery): the key makes a redelivered event a no-op. */
export const discordPosts = sqliteTable(
	"discord_posts",
	{
		key: text("key").primaryKey(),
		saleId: text("sale_id")
			.notNull()
			.references(() => sales.id, { onDelete: "cascade" }),
		itemId: text("item_id").references(() => items.id, { onDelete: "cascade" }),
		event: text("event").notNull(),
		status: text("status", { enum: DISCORD_POST_STATUSES }).notNull().default("pending"),
		attempts: integer("attempts").notNull().default(0),
		dueAt: millis("due_at").notNull(),
		createdAt: millis("created_at").notNull(),
	},
	(t) => [index("discord_posts_due").on(t.status, t.dueAt), index("discord_posts_sale").on(t.saleId)],
);
