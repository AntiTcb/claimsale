import { fileURLToPath } from "node:url";
import { linkFromEmail, newIdentity, signUp, waitForWelcome } from "./auth-helpers.ts";
import { expect, test } from "./fixtures.ts";
import { photo, publicSaleWithItem, signedUpSeller } from "./sell-helpers.ts";

test.describe("item questions", () => {
	test("a buyer asks about an item, the seller answers from the notification, and the buyer hears back", async ({
		page,
		browser,
		expectAccessible,
	}) => {
		test.slow();
		const seller = await signedUpSeller(page);
		const salePath = await publicSaleWithItem(page, `Questions ${Date.now().toString(36)}`);
		await page.goto(salePath);
		const itemPath = (await page.getByRole("listitem").getByRole("link").first().getAttribute("href"))!;

		const context = await browser.newContext();
		const buyer = await context.newPage();
		await buyer.goto(itemPath);
		await expect(buyer.getByRole("link", { name: "Sign in to ask a question" })).toBeVisible();
		const who = newIdentity("buyer");
		await signUp(buyer, who);
		await waitForWelcome(buyer);
		await buyer.goto(itemPath);
		await expect(buyer.getByText("Verify your email to ask a question")).toBeVisible();
		await buyer.goto(await linkFromEmail(buyer.request, who.email, "Confirm your email"));
		await buyer.goto(itemPath);
		await buyer.waitForLoadState("networkidle");
		await buyer.getByLabel("Ask about this item").fill("Any creases on the back?");
		await buyer.getByRole("button", { name: "Ask", exact: true }).click();
		await expect(buyer.getByTestId("question")).toContainText("Any creases on the back?");
		await expect(buyer.getByLabel("Ask about this item")).toHaveValue("");

		await page.goto("/me/notifications");
		await page.waitForLoadState("networkidle");
		await page.getByRole("button", { name: /New question about/ }).click();
		await expect(page).toHaveURL(new RegExp(`${itemPath}#questions$`));
		await page.waitForLoadState("networkidle");
		await page.getByRole("button", { name: `Answer to @${who.handle}` }).click();
		await page.getByLabel("Your answer").fill("None, pack fresh.");
		// A photo and a video of the back (QA-media); the clip has a location in its metadata.
		await page
			.getByLabel("Photos or videos")
			.setInputFiles([fileURLToPath(new URL("answer-clip.mp4", import.meta.url))]);
		await page.getByLabel("Photos or videos").setInputFiles([await photo(page, "#336699")]);
		await expect(page.getByText("2 ready to post")).toBeAttached();
		await page.getByRole("button", { name: "Post answer" }).click();
		await expect(page.getByTestId("answer")).toContainText("None, pack fresh.");
		await expectAccessible();

		await buyer.goto("/me/notifications");
		await expect(buyer.getByText(/New reply to your question about/)).toBeVisible();
		await buyer.goto(itemPath);
		await buyer.waitForLoadState("networkidle");
		await expect(buyer.getByTestId("answer")).toContainText(`@${seller.handle} Seller`);
		await expect(buyer.getByRole("img", { name: "Photo 1 of 1 from the seller" })).toBeVisible();
		const video = buyer.getByLabel("Video from the seller");
		const url = (await video.getAttribute("src"))!.replace(/#.*/, "");
		const part = await buyer.request.get(url, { headers: { range: "bytes=0-99" } });
		expect(part.status()).toBe(206);
		expect((await part.body()).length).toBe(100);
		const whole = (await (await buyer.request.get(url)).body()).toString("latin1");
		expect(whole).not.toContain("47.6062");
		// WebKit on Linux and Windows can't decode every codec, so only Chromium has to play it.
		if (browser.browserType().name() === "chromium") {
			await expect
				.poll(() => video.evaluate((v: HTMLVideoElement) => [v.videoWidth, v.videoHeight, v.readyState > 1]))
				.toEqual([360, 640, true]);
		}
		await buyer.getByRole("button", { name: "Remove what you wrote" }).click();
		await expect(buyer.getByText("This question was removed.")).toBeVisible();
		await context.close();
	});
});
