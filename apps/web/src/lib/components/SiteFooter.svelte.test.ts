import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { page } from "vitest/browser";
import SiteFooter from "./SiteFooter.svelte";

describe("SiteFooter", () => {
	it("shows the copyright year", async () => {
		await render(SiteFooter, { year: 2026 });
		await expect.element(page.getByText("© 2026 ClaimSale")).toBeVisible();
	});

	it("links to browse and the prohibited items policy", async () => {
		await render(SiteFooter, { year: 2026 });
		await expect.element(page.getByRole("link", { name: "Browse" })).toHaveAttribute("href", "/browse");
		await expect
			.element(page.getByRole("link", { name: "Prohibited items" }))
			.toHaveAttribute("href", "/policies/prohibited-items");
	});

	it("defaults to the current year", async () => {
		await render(SiteFooter);
		await expect.element(page.getByText(`© ${new Date().getFullYear()} ClaimSale`)).toBeVisible();
	});

	it("states that ClaimSale isn't affiliated with TCG publishers", async () => {
		await render(SiteFooter);
		const disclaimer = page.getByText(/not affiliated with, endorsed by, or sponsored by/);
		await expect.element(disclaimer).toBeVisible();
		// Compare what a reader sees: collapse source whitespace the way the browser renders it.
		const text = (disclaimer.element().textContent ?? "").replace(/\s+/g, " ");
		for (const publisher of ["Konami", "The Pokémon Company", "Wizards of the Coast", "Riot Games"]) {
			expect(text).toContain(publisher);
		}
	});

	it("switches the colour theme in place and remembers it", async () => {
		await render(SiteFooter, { theme: "light", path: "/browse" });
		await expect.element(page.getByRole("radio", { name: "Light" })).toBeChecked();
		await page.getByText("Dark", { exact: true }).click();
		expect(document.documentElement.dataset["theme"]).toBe("dark");
		expect(document.cookie).toContain("theme=dark");
		await page.getByText("System", { exact: true }).click();
		expect(document.documentElement.dataset["theme"]).toBe("system");
	});

	it("is exposed as the page's contentinfo landmark", async () => {
		await render(SiteFooter);
		await expect.element(page.getByRole("contentinfo")).toBeInTheDocument();
	});
});
