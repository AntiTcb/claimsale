import type { Millis, Tier } from "@claimsale/core";
import { and, eq, gt, inArray, isNull, or, type Db } from "@claimsale/db";
import { billingSubscriptions } from "@claimsale/db/billing";
import { plans, subscriptions } from "@claimsale/db/schema";

/**
 * `entitlements(user)` (PLAN §3a): the user's seller and buyer tier, read from
 * `plans` and either an admin's grant (`subscriptions`, WS-D) or a paid Stripe subscription
 * (`billing_subscriptions`). Every server-side limit check goes through here; the engine's
 * PRO_SQL reads the same rows.
 *
 * @spec BILL-pro-until
 * @spec BILL-grants
 */

export interface Entitlements {
	readonly seller: Tier;
	readonly buyer: Tier;
}

export const FREE: Entitlements = { seller: "free", buyer: "free" };

const ACTIVE = ["active", "trialing", "granted"] as const;

export async function entitlements(db: Db, userId: string, now: Millis): Promise<Entitlements> {
	const granted = db
		.select({ limits: plans.limits })
		.from(subscriptions)
		.innerJoin(plans, eq(plans.id, subscriptions.planId))
		.where(
			and(
				eq(subscriptions.userId, userId),
				inArray(subscriptions.status, [...ACTIVE]),
				or(isNull(subscriptions.currentPeriodEnd), gt(subscriptions.currentPeriodEnd, now)),
			),
		);
	const paid = db
		.select({ limits: plans.limits })
		.from(billingSubscriptions)
		.innerJoin(plans, eq(plans.id, billingSubscriptions.planId))
		.where(and(eq(billingSubscriptions.userId, userId), gt(billingSubscriptions.proUntil, now)));
	const rows = await granted.unionAll(paid).all();
	let seller: Tier = "free";
	let buyer: Tier = "free";
	for (const { limits } of rows) {
		if (limits["seller"] === "pro") seller = "pro";
		if (limits["buyer"] === "pro") buyer = "pro";
	}
	return { seller, buyer };
}
