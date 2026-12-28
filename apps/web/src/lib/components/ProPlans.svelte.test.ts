import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { page } from "vitest/browser";
import "../../app.css";
import ProPlans from "./ProPlans.svelte";

const FREE = { seller: "free", buyer: "free" } as const;
const PLANS = [
	{ id: "seller_pro" as const, month: 800, year: 7680 },
	{ id: "buyer_pro" as const, month: 400, year: null },
];
const at = Date.UTC(2027, 0, 15, 12);
const SUB = {
	planId: "seller_pro",
	interval: "month" as const,
	status: "active",
	currentPeriodEnd: at,
	cancelAtPeriodEnd: false,
	proUntil: at,
	active: true,
};

describe("ProPlans", () => {
	it("offers each plan at Stripe's prices", async () => {
		await render(ProPlans, { current: null, tiers: FREE, plans: PLANS });
		const month = page.getByRole("button", { name: "Seller Pro: $8.00 a month" });
		await expect.element(month).toHaveAttribute("value", "seller_pro:month");
		await expect.element(page.getByRole("button", { name: "Seller Pro: $76.80 a year" })).toBeVisible();
		await expect.element(page.getByText("Save 20% by the year")).toBeVisible();
		expect(page.getByRole("button").elements()).toHaveLength(3);
	});

	it("says so when prices can't be loaded, or nothing is for sale", async () => {
		const { rerender } = await render(ProPlans, { current: null, tiers: FREE, plans: null });
		await expect
			.element(page.getByRole("alert"))
			.toHaveTextContent("We can't load the plans right now. Try again in a minute.");
		await rerender({ plans: [] });
		await expect.element(page.getByText("No plans are for sale right now.")).toBeVisible();
	});

	it("tells someone with granted Pro they needn't buy it", async () => {
		await render(ProPlans, { current: null, tiers: { seller: "pro", buyer: "free" }, plans: PLANS });
		await expect.element(page.getByText(/You have Seller Pro at no charge/)).toBeVisible();
	});

	it("[BILL-one] a subscriber manages theirs and isn't sold another", async () => {
		const { rerender } = await render(ProPlans, { current: SUB, tiers: FREE, plans: PLANS });
		await expect.element(page.getByText(/^Renews on/)).toBeVisible();
		expect(page.getByRole("button").elements()).toHaveLength(1);
		await expect.element(page.getByRole("button", { name: "Manage subscription" })).toBeVisible();
		await rerender({ current: { ...SUB, cancelAtPeriodEnd: true } });
		await expect.element(page.getByText(/^Cancelled\. You keep Pro until/)).toBeVisible();
	});

	it("[BILL-grace] says by when to update the card, then that Pro is off", async () => {
		const { rerender } = await render(ProPlans, {
			current: { ...SUB, status: "past_due" },
			tiers: FREE,
			plans: PLANS,
		});
		await expect.element(page.getByText(/Update your card by .* to keep Pro/)).toBeVisible();
		await rerender({ current: { ...SUB, status: "past_due", active: false } });
		await expect.element(page.getByText(/Pro is off until you update your card/)).toBeVisible();
	});
});
