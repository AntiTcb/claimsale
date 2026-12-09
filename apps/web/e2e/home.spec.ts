import { expect, test } from "./fixtures.ts";

test("home page introduces ClaimSale @critical", async ({ page, expectAccessible }) => {
	await page.goto("/");
	await expect(page).toHaveTitle(/ClaimSale/);
	await expect(page.getByRole("heading", { level: 1, name: "ClaimSale" })).toBeVisible();
	await expect(page.getByRole("contentinfo")).toContainText("not affiliated with");
	await expectAccessible();
});

for (const [label, width, height] of [
	["a wide window", 1680, 900],
	["a phone", 375, 812],
] as const) {
	test(`pages use the whole width of ${label}, without sideways scrolling`, async ({ page }) => {
		await page.setViewportSize({ width, height });
		await page.goto("/browse");
		expect((await page.locator("main > section").boundingBox())?.width).toBe(width);
		expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
	});
}
