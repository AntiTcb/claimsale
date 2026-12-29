import { DAY, type Millis } from "./common.ts";

/**
 * Pro subscriptions (D36, D73): what a Stripe subscription's state means for the user's tier.
 * Pure; the web Worker reads Stripe and stores the result.
 */

export const PAID_PLANS = ["seller_pro", "buyer_pro", "bundle"] as const;
export type PaidPlan = (typeof PAID_PLANS)[number];
export const isPaidPlan = (value: unknown): value is PaidPlan =>
	(PAID_PLANS as readonly unknown[]).includes(value);

export const BILLING_INTERVALS = ["month", "year"] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];
export const isBillingInterval = (value: unknown): value is BillingInterval =>
	(BILLING_INTERVALS as readonly unknown[]).includes(value);

/** D73: how long Pro stays on after a renewal fails. */
export const PAST_DUE_GRACE: Millis = 7 * DAY;
/**
 * Pro runs this long past a period that will renew, so a late webhook never takes it from
 * someone who has paid. Stripe retries webhooks for up to 3 days.
 */
export const RENEWAL_SLACK: Millis = 3 * DAY;

export interface PaidSubscription {
	/** Stripe's status. */
	readonly status: string;
	readonly currentPeriodEnd: Millis;
	readonly cancelAtPeriodEnd: boolean;
	/** When the current renewal was first seen failing; null when it isn't past due. */
	readonly pastDueSince: Millis | null;
}

/**
 * Until when a subscription gives Pro; 0 when it doesn't.
 *
 * @spec BILL-pro-until
 * @spec BILL-grace
 */
export function proUntil(sub: PaidSubscription): Millis {
	switch (sub.status) {
		case "active":
		case "trialing":
			return sub.cancelAtPeriodEnd ? sub.currentPeriodEnd : sub.currentPeriodEnd + RENEWAL_SLACK;
		case "past_due":
			return (sub.pastDueSince ?? 0) + PAST_DUE_GRACE;
		// incomplete (never paid), incomplete_expired, unpaid, paused, canceled, or something new.
		default:
			return 0;
	}
}

/** `incomplete`: its first payment never went through, so there is nothing to change yet. */
const NOT_CURRENT: ReadonlySet<string> = new Set(["canceled", "incomplete", "incomplete_expired"]);

/**
 * Whether a subscription still exists at Stripe, so the user changes it instead of buying another.
 *
 * @spec BILL-one
 */
export const isCurrentSubscription = (status: string): boolean => !NOT_CURRENT.has(status);
