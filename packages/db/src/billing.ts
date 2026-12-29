import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { plans, users } from "./schema.ts";

/**
 * Stripe Billing for Pro (D36, D73, TECH_STACK S19): what Stripe last said about each customer.
 * Kept apart from `subscriptions` (admin grants), so paying, lapsing or cancelling never changes
 * a grant (BILL-grants). No card details ever reach us.
 */

const millis = (name: string) => integer(name, { mode: "number" });

/** One Stripe customer per user. */
export const billingCustomers = sqliteTable("billing_customers", {
	userId: text("user_id")
		.primaryKey()
		.references(() => users.id, { onDelete: "cascade" }),
	customerId: text("customer_id").notNull().unique(),
	createdAt: millis("created_at").notNull(),
});

export const billingSubscriptions = sqliteTable(
	"billing_subscriptions",
	{
		/** Stripe's `sub_…`. */
		id: text("id").primaryKey(),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		planId: text("plan_id")
			.notNull()
			.references(() => plans.id),
		/** Stripe's status, as is. */
		status: text("status").notNull(),
		interval: text("interval", { enum: ["month", "year"] }).notNull(),
		currentPeriodEnd: millis("current_period_end").notNull(),
		/** The user cancelled: it ends at `current_period_end` instead of renewing. */
		cancelAtPeriodEnd: integer("cancel_at_period_end", { mode: "boolean" }).notNull(),
		/** When we first saw the current renewal fail (BILL-grace). */
		pastDueSince: millis("past_due_since"),
		/** Pro until then (core `proUntil`); this alone decides the tier. */
		proUntil: millis("pro_until").notNull(),
		updatedAt: millis("updated_at").notNull(),
	},
	(t) => [index("billing_subscriptions_user").on(t.userId)],
);
