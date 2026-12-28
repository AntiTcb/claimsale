import { expect, test } from "./fixtures.ts";
import { photo, signedUpSeller, startSale, timestampAndChecks, waitForChecks } from "./sell-helpers.ts";

test.describe("selling again", () => {
	test("a seller closes a sale and relists the unsold item with its photo", async ({
		page,
		expectAccessible,
	}) => {
		// Two rounds of the engine's photo queue.
		test.slow();
		await signedUpSeller(page);
		await startSale(page, "Relist me");
		const saleId = page.url().match(/\/sell\/([^/?]+)\/items/)![1]!;
		const form = page.getByRole("form", { name: "Add an item" });
		await form.getByLabel("Title").fill("Charizard Base Set");
		await form.getByLabel("Price ($)").fill("40");
		await form.getByLabel("Price ($)").press("Enter");
		await expect(page.getByTestId("item-row")).toHaveCount(1);
		await page.getByLabel("Add photos for Charizard Base Set").setInputFiles(await photo(page, "#22aa66"));
		await expect(page.getByRole("img", { name: "Photo 1 of Charizard Base Set" })).toBeVisible();

		await page.goto(`/sell/${saleId}`);
		await page.waitForLoadState("networkidle");
		await timestampAndChecks(page);
		await page.getByLabel("Go live now").check();
		await page.getByRole("button", { name: "Go live now" }).click();
		await expect(page.getByText(/^Live until/)).toBeVisible();
		await expect(page.getByRole("button", { name: /^Relist/ })).toHaveCount(0);
		await page.goto(`/sell/${saleId}/buyers`);
		await page.getByRole("button", { name: "Close the sale now" }).click();
		await expect(page.getByText("The sale is closed.")).toBeVisible();

		await page.goto(`/sell/${saleId}`);
		await page.getByRole("button", { name: "Relist 1 unsold item" }).click();
		await expect(page.getByText("This is a new draft with the items that didn't sell.")).toBeVisible();
		await expectAccessible();
		const copyId = page.url().match(/\/sell\/([^/?]+)/)![1]!;
		expect(copyId).not.toBe(saleId);

		// The engine copied the photo and approved it: the new sale only needs a timestamp photo.
		await waitForChecks(page);
		await expect(page.getByText(/needs? a photo/)).toHaveCount(0);
		await page.goto(`/sell/${copyId}/items`);
		const copy = page.getByRole("img", { name: "Photo 1 of Charizard Base Set" });
		await copy.scrollIntoViewIfNeeded();
		await expect
			.poll(() => copy.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth))
			.toBe(2000);
	});
});
