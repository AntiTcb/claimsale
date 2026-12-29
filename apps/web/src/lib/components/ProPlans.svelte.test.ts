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
	it("starts on yearly, says what is billed, and sells what it shows after switching", async () => {
		await render(ProPlans, { current: null, tiers: FREE, plans: PLANS });
		await expect
			.element(page.getByRole("button", { name: "Get Seller Pro for $76.80 a year" }))
			.toHaveAttribute("value", "seller_pro:year");
		await expect.element(page.getByText(/^\$76\.80 billed once a year\./)).toBeVisible();
		await expect.element(page.getByText("You save $19.20 a year.")).toBeVisible();
		// Not sold by the year, so its monthly price stays.
		await expect.element(page.getByRole("button", { name: "Get Buyer Pro for $4.00 a month" })).toBeVisible();
		expect(page.getByRole("button").elements()).toHaveLength(2);

		await page.getByText("Monthly", { exact: true }).click();
		await expect
			.element(page.getByRole("button", { name: "Get Seller Pro for $8.00 a month" }))
			.toHaveAttribute("value", "seller_pro:month");
		expect(page.getByRole("button").elements()).toHaveLength(2);
	});

	it("features the bundle only when it saves, and not to someone who has a side already", async () => {
		const plans = [...PLANS, { id: "bundle" as const, month: 1000, year: 9600 }];
		const { rerender } = await render(ProPlans, { current: null, tiers: FREE, plans });
		await expect.element(page.getByText("Best value")).toBeVisible();
		await page.getByText("Monthly", { exact: true }).click();
		await expect.element(page.getByText("$2 less a month than both plans apart")).toBeVisible();
		await rerender({ plans: [...PLANS, { id: "bundle" as const, month: 1200, year: null }] });
		await expect.element(page.getByText("Best value")).not.toBeInTheDocument();
		await rerender({ plans, tiers: { seller: "pro", buyer: "free" } });
		await expect.element(page.getByText("Best value")).not.toBeInTheDocument();
	});

	it("keeps the featured plan fully in the dark palette on a light page", async () => {
		document.documentElement.dataset["theme"] = "light";
		const plans = [...PLANS, { id: "bundle" as const, month: 1000, year: 9600 }];
		const { container } = await render(ProPlans, { current: null, tiers: FREE, plans });
		const panel = container.querySelector('section[data-theme="dark"]')!;
		expect(getComputedStyle(panel).backgroundColor).toBe("rgb(31, 32, 42)");
		expect(getComputedStyle(page.getByText("Best value").element()).backgroundColor).toBe(
			"rgb(255, 121, 198)",
		);
		delete document.documentElement.dataset["theme"];
	});

	it("mentions the free sale limit only to someone who has reached it", async () => {
		const { rerender } = await render(ProPlans, { current: null, tiers: FREE, plans: PLANS, activeSales: 1 });
		await expect.element(page.getByText(/You're using all/)).not.toBeInTheDocument();
		await rerender({ activeSales: 2 });
		await expect.element(page.getByText(/You're using all 2 of your free sales/)).toBeVisible();
	});

	it("shows a monthly subscriber what yearly saves, unless they cancelled", async () => {
		const { rerender } = await render(ProPlans, { current: SUB, tiers: FREE, plans: PLANS });
		await expect.element(page.getByText("Save $19.20 a year")).toBeVisible();
		await rerender({ current: { ...SUB, cancelAtPeriodEnd: true } });
		await expect.element(page.getByText("Save $19.20 a year")).not.toBeInTheDocument();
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
