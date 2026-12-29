import type { Locator } from "@playwright/test";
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

const background = (locator: Locator) => locator.evaluate((el) => getComputedStyle(el).backgroundColor);

// The header, page and main button of each palette in app.css.
const PALETTES = {
	light: { page: "rgb(255, 255, 255)", header: "rgb(242, 247, 254)", button: "rgb(0, 105, 255)" },
	dark: { page: "rgb(40, 42, 54)", header: "rgb(35, 37, 48)", button: "rgb(255, 121, 198)" },
};
for (const [system, chosen, expected] of [
	["light", null, "light"],
	["dark", null, "dark"],
	["light", "dark", "dark"],
	["dark", "light", "light"],
] as const) {
	test(`the ${expected} palette applies (system ${system}, ${chosen ?? "no theme"} chosen)`, async ({
		page,
		context,
		baseURL,
	}) => {
		await page.emulateMedia({ colorScheme: system });
		if (chosen) await context.addCookies([{ name: "theme", value: chosen, url: baseURL! }]);
		await page.goto("/");
		const header = page.locator("body > div > div > header");
		expect({
			page: await background(page.locator("html")),
			header: await background(header),
			button: await background(header.getByRole("link", { name: "Create account" })),
		}).toEqual(PALETTES[expected]);
	});
}
