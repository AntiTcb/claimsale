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

for (const colorScheme of ["light", "dark"] as const) {
	test(`the ${colorScheme} theme sets the header apart from the page, with readable text`, async ({
		page,
		expectAccessible,
	}) => {
		await page.emulateMedia({ colorScheme });
		for (const path of ["/", "/browse", "/signup"]) {
			await page.goto(path);
			const background = (selector: string) =>
				page.locator(selector).evaluate((el) => getComputedStyle(el).backgroundColor);
			expect(await background("body > div > div > header")).not.toBe(await background("html"));
			await expectAccessible();
		}
	});
}

for (const [colorScheme, theme] of [
	["dark", null],
	["light", "dark"],
] as const) {
	test(`dark mode is plain grey on black (system ${colorScheme}, theme ${theme ?? "not chosen"})`, async ({
		page,
		context,
		baseURL,
	}) => {
		await page.emulateMedia({ colorScheme });
		if (theme) await context.addCookies([{ name: "theme", value: theme, url: baseURL! }]);
		await page.goto("/");
		// Colours come back as oklch(lightness chroma hue): no chroma is a plain grey.
		const chroma = (selector: string, property: "backgroundColor" | "color") =>
			page
				.locator(selector)
				.first()
				.evaluate((el, p) => Number(getComputedStyle(el)[p].match(/^oklch\(\S+ (\S+)/)?.[1]), property);
		expect(await chroma("html", "backgroundColor")).toBe(0);
		expect(await chroma("body > div > div > header", "backgroundColor")).toBe(0);
		expect(await chroma("body > div > div", "color")).toBe(0);
		expect(await chroma("header a", "color")).toBeGreaterThan(0.15);
	});
}
