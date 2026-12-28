import type { PaidPlan } from "@claimsale/core";

/** What each paid plan includes (PLAN §3a), for /me/billing. Only what is built. */
export const PLAN_COPY: Readonly<Record<PaidPlan, { name: string; includes: readonly string[] }>> = {
	seller_pro: {
		name: "Seller Pro",
		includes: [
			"Any number of sales and items at once",
			"12 photos per item",
			"Private sales with a password or invite list",
			"Hidden minimum offers and your own decision window",
			"24-hour payment deadlines",
			"Discord posts",
		],
	},
	buyer_pro: {
		name: "Buyer Pro",
		includes: [
			"Take back a claim without asking, up to 5 a month, until the invoice is sent",
			"Skip sellers' new-account requirements",
		],
	},
	bundle: { name: "Pro bundle", includes: ["Everything in Seller Pro and Buyer Pro"] },
};

/** "Save 20%" for a yearly price against 12 monthly ones; null when it saves nothing. */
export function yearlySaving(monthCents: number, yearCents: number): number | null {
	const percent = Math.floor((1 - yearCents / (12 * monthCents)) * 100 + 1e-9);
	return percent > 0 ? percent : null;
}
