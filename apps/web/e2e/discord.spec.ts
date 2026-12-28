import { expect, test } from "./fixtures.ts";
import { signedUpSeller, startSale } from "./sell-helpers.ts";

/** Never publishes the sale or sends a test post, so nothing here calls Discord. */
test.describe("Discord posts", () => {
	test("a Pro seller connects a webhook and turns posting on for one sale", async ({
		page,
		expectAccessible,
	}) => {
		const seller = await signedUpSeller(page);
		await page.goto("/sell/discord");
		await expect(page.getByText("Discord posts are part of Seller Pro.")).toBeVisible();

		// An admin (the seller, through the test endpoint) grants Pro.
		await page.request.post(`/api/test/admin?email=${encodeURIComponent(seller.email)}`, { data: {} });
		await page.goto(`/admin/users?q=${seller.handle}`);
		await page
			.getByRole("link", { name: `@${seller.handle}` })
			.last()
			.click();
		await page.waitForLoadState("networkidle");
		await page.getByRole("button", { name: "Grant Pro" }).click();
		await expect(page.getByRole("status")).toHaveText("Pro granted.");

		await startSale(page, "Posted sale");
		const salePath = page.url().match(/\/sell\/[^/?]+/)![0];
		await page.goto(salePath);
		await page.getByRole("link", { name: "Connect Discord to post news about this sale" }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Discord" })).toBeVisible();
		await page.waitForLoadState("networkidle");

		await page.getByLabel("Webhook URL").fill("https://example.test/api/webhooks/1/nope");
		await page.getByRole("button", { name: "Connect" }).click();
		await expect(page.getByText("Paste the webhook URL from Discord.")).toBeVisible();

		const token = "e2e-token-never-real-0000";
		await page.getByLabel("Webhook URL").fill(`https://discord.com/api/webhooks/123456789012345678/${token}`);
		await page.getByLabel(/An item sells out/).uncheck();
		await page.getByRole("button", { name: "Connect" }).click();
		await expect(page.getByRole("status")).toHaveText("Saved.");
		await page.reload();
		await expect(page.getByText("Connected to the webhook ending in 5678.")).toBeVisible();
		await expect(page.getByLabel(/An item sells out/)).not.toBeChecked();
		// The token is never sent back.
		expect(await page.content()).not.toContain(token);
		await expectAccessible();

		await page.goto(salePath);
		await page.waitForLoadState("networkidle");
		await expect(page.getByTestId("sale-discord")).toContainText("This sale isn't posted to your Discord.");
		await page.getByRole("button", { name: "Post it to Discord" }).click();
		await expect(page.getByTestId("sale-discord")).toContainText("News about this sale is posted");
		await expectAccessible();

		await page.goto("/sell/discord");
		await page.waitForLoadState("networkidle");
		await page.getByRole("button", { name: "Disconnect" }).click();
		await expect(page.getByRole("status")).toContainText("Disconnected.");
	});
});
