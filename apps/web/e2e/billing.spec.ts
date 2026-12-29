import { newIdentity, signUp } from "./auth-helpers.ts";
import { expect, test } from "./fixtures.ts";

/** This stack has no Stripe keys, so these prove the off state; Stripe itself is covered in billing.test.ts. */
test.describe("Pro billing", () => {
	test("without Stripe keys Pro isn't offered, and the webhook takes nothing", async ({ page }) => {
		await signUp(page, newIdentity("billing"));
		await page.goto("/me/settings");
		await expect(page.getByRole("link", { name: /Notifications/ }).first()).toBeVisible();
		await expect(page.locator('a[href="/me/billing"]')).toHaveCount(0);
		expect((await page.goto("/me/billing"))?.status()).toBe(404);
		const hook = await page.request.post("/api/stripe/webhook", {
			data: { data: { object: { customer: "cus_1" } } },
		});
		expect(hook.status()).toBe(404);
	});
});
