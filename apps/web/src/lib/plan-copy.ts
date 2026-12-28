import {
	FREE_ACTIVE_SALE_CAP,
	FREE_ITEM_CAP,
	FREE_PHOTO_CAP,
	formatCents,
	PRO_BUYER_RESCINDS_PER_MONTH,
	PRO_PHOTO_CAP,
	TRACKING_THRESHOLD,
	type BillingInterval,
	type PaidPlan,
} from "@claimsale/core";

/** Words and sums for /me/billing (PLAN §3a). Only what is built, and only true savings. */

export interface PlanPrices {
	readonly id: PaidPlan;
	readonly month: number | null;
	readonly year: number | null;
}

export const PLAN_COPY: Readonly<
	Record<PaidPlan, { name: string; tagline: string; includes: readonly string[] }>
> = {
	seller_pro: {
		name: "Seller Pro",
		tagline: "List your whole binder, on your terms.",
		includes: [
			"Unlimited sales and items",
			`${PRO_PHOTO_CAP} photos per item`,
			"Private sales with a password or invite list",
			"Hidden minimum offers",
			"Payment due in 24 hours, if you choose",
			"Sale news posted to your Discord",
		],
	},
	buyer_pro: {
		name: "Buyer Pro",
		tagline: "Claim first. Change your mind later.",
		includes: [
			`Take back ${PRO_BUYER_RESCINDS_PER_MONTH} wins a month without asking, until the invoice is sent`,
			"Skip sellers' new-account requirements",
			"Claim without verifying your email first",
		],
	},
	bundle: {
		name: "Pro bundle",
		tagline: "For collectors who sell and buy.",
		includes: [
			"Everything in Seller Pro: unlimited sales and items, private sales, hidden minimums and more",
			`Everything in Buyer Pro: ${PRO_BUYER_RESCINDS_PER_MONTH} take-backs a month and no new-account hurdles`,
			"One subscription, one renewal date",
		],
	},
};

/** Free against Pro, from the same limits the engine enforces. */
export const COMPARISON: ReadonlyArray<{
	readonly group: string;
	readonly plan: string;
	readonly rows: ReadonlyArray<readonly [feature: string, free: string | boolean, pro: string | boolean]>;
}> = [
	{
		group: "Selling",
		plan: "Seller Pro",
		rows: [
			["Sales scheduled or live at once", String(FREE_ACTIVE_SALE_CAP), "Unlimited"],
			["Items per sale", String(FREE_ITEM_CAP), "Unlimited"],
			["Photos per item", String(FREE_PHOTO_CAP), String(PRO_PHOTO_CAP)],
			["Private sales", false, true],
			["Hidden minimum offers", false, true],
			["Time to decide on offers", "24 hours", "Up to 7 days"],
			["Payment deadline", "48 hours", "48 or 24 hours"],
			[
				"Untracked shipping allowed up to",
				shortPrice(TRACKING_THRESHOLD.free),
				shortPrice(TRACKING_THRESHOLD.pro),
			],
			["Discord posts", false, true],
		],
	},
	{
		group: "Buying",
		plan: "Buyer Pro",
		rows: [
			["Take back a win without asking", false, `${PRO_BUYER_RESCINDS_PER_MONTH} a month`],
			["Skip new-account requirements", false, true],
			["Claim without a verified email", false, true],
		],
	},
];

/** "$8" or "$7.50": whole dollars without the cents. */
export function shortPrice(cents: number): string {
	return formatCents(cents).replace(/\.00$/, "");
}

/** "Save 20%" for a yearly price against 12 monthly ones; null when it saves nothing. */
export function yearlySaving(monthCents: number, yearCents: number): number | null {
	const percent = Math.floor((1 - yearCents / (12 * monthCents)) * 100 + 1e-9);
	return percent > 0 ? percent : null;
}

/** What a yearly price comes to per month, never rounded down. */
export const perMonth = (yearCents: number): number => Math.ceil(yearCents / 12);

/**
 * What the bundle saves, per period, against buying both plans the same way; null when
 * it saves nothing or one of them isn't sold that way.
 */
export function bundleSaving(plans: readonly PlanPrices[], interval: BillingInterval): number | null {
	const price = (id: PaidPlan) => plans.find((p) => p.id === id)?.[interval] ?? null;
	const [seller, buyer, bundle] = [price("seller_pro"), price("buyer_pro"), price("bundle")];
	if (seller === null || buyer === null || bundle === null) return null;
	const saving = seller + buyer - bundle;
	return saving > 0 ? saving : null;
}
