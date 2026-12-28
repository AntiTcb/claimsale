import { describe, expect, it } from "vitest";
import { isCurrentSubscription, PAST_DUE_GRACE, proUntil, RENEWAL_SLACK } from "./billing.ts";
import { DAY } from "./common.ts";

const sub = { status: "active", currentPeriodEnd: 100 * DAY, cancelAtPeriodEnd: false, pastDueSince: null };

describe("proUntil", () => {
	it("[BILL-pro-until] runs a little past a period that renews, and ends exactly with a cancelled one", () => {
		expect(proUntil(sub)).toBe(100 * DAY + RENEWAL_SLACK);
		expect(proUntil({ ...sub, status: "trialing" })).toBe(100 * DAY + RENEWAL_SLACK);
		expect(proUntil({ ...sub, cancelAtPeriodEnd: true })).toBe(100 * DAY);
	});

	it("[BILL-grace] gives 7 days from the failed renewal, whatever period Stripe reports", () => {
		expect(PAST_DUE_GRACE).toBe(7 * DAY);
		expect(proUntil({ ...sub, status: "past_due", pastDueSince: 100 * DAY })).toBe(107 * DAY);
		expect(
			proUntil({ ...sub, status: "past_due", currentPeriodEnd: 130 * DAY, pastDueSince: 100 * DAY }),
		).toBe(107 * DAY);
	});

	it.each(["incomplete", "incomplete_expired", "unpaid", "paused", "canceled", "something_new"])(
		"[BILL-pro-until] %s gives nothing",
		(status) => {
			expect(proUntil({ ...sub, status })).toBe(0);
		},
	);

	it("[BILL-one] a failed or paused subscription still counts as the user's one", () => {
		expect(["active", "past_due", "unpaid", "paused"].every(isCurrentSubscription)).toBe(true);
		expect(["canceled", "incomplete", "incomplete_expired"].some(isCurrentSubscription)).toBe(false);
	});
});
