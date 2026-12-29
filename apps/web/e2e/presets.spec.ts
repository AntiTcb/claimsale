import { expect, test } from "./fixtures.ts";
import { signedUpSeller, startSale } from "./sell-helpers.ts";

test.describe("shipping and payment presets", () => {
	test("a seller saves a sale's settings as a preset and starts the next sale from it", async ({
		page,
		expectAccessible,
	}) => {
		await signedUpSeller(page);
		await startSale(page, "First sale");
		const saleId = page.url().match(/\/sell\/([^/?]+)\/items/)![1]!;
		await page.goto(`/sell/${saleId}/shipping`);
		await page.waitForLoadState("networkidle");

		// Nothing saved on the sale yet, so there is nothing to keep.
		await page.getByLabel("Preset name").fill("Usual");
		await page.getByRole("button", { name: "Save as a preset" }).click();
		await expect(page.getByText("Save this sale's shipping options first")).toBeVisible();

		await page.getByLabel("Option 1 name").fill("Card-safe envelope");
		await page.getByRole("button", { name: "Save shipping and payment" }).click();
		await expect(page.getByRole("status")).toHaveText("Saved.");
		await page.getByLabel("Preset name").fill("Usual");
		await page.getByRole("button", { name: "Save as a preset" }).click();
		await expect(page.getByRole("status")).toHaveText("Preset saved.");
		await page.getByRole("button", { name: "Use Usual for new sales" }).click();
		await expect(page.getByTestId("preset")).toContainText("used for new sales");
		await expectAccessible();

		await page.goto("/sell/new");
		await expect(
			page.getByLabel("Shipping and payment preset").getByRole("option", { selected: true }),
		).toHaveText("Usual");
		await page.getByLabel("Title").fill("Second sale");
		await page.getByRole("button", { name: "Continue to terms" }).click();
		await expect(page.getByRole("heading", { name: "Terms" })).toBeVisible();
		const second = page.url().match(/\/sell\/([^/?]+)\/terms/)![1]!;
		expect(second).not.toBe(saleId);
		await page.goto(`/sell/${second}/shipping`);
		await expect(page.getByLabel("Option 1 name")).toHaveValue("Card-safe envelope");

		// Applying one replaces what the editor shows.
		await page.waitForLoadState("networkidle");
		await page.getByLabel("Option 1 name").fill("Something else");
		await page.getByRole("button", { name: "Use Usual here" }).click();
		await expect(page.getByRole("status")).toContainText("This sale now uses");
		await expect(page.getByLabel("Option 1 name")).toHaveValue("Card-safe envelope");
	});
});
