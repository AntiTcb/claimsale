import { signedUpSeller } from "./sell-helpers.ts";
import { expect, test } from "./fixtures.ts";

test.describe("web push", () => {
	test("the service worker shows a push, and opens only our own pages", async ({
		page,
		context,
		baseURL,
		browserName,
	}) => {
		test.skip(browserName !== "chromium", "Pushes are delivered through Chrome's DevTools protocol");
		const origin = new URL(baseURL!).origin;
		await page.goto("/");
		const manifest = await page.request.get("/manifest.webmanifest");
		const { icons } = (await manifest.json()) as { icons: Array<{ src: string }> };
		for (const { src } of icons) expect((await page.request.get(src)).ok()).toBe(true);
		// Not registered until someone turns push on.
		expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(
			0,
		);

		const devtools = await context.newCDPSession(page);
		const registered = new Promise<string>((resolve) => {
			devtools.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => {
				if (registrations[0]) resolve(registrations[0].registrationId);
			});
		});
		await devtools.send("ServiceWorker.enable");
		await page.evaluate(async () => {
			await navigator.serviceWorker.register("/service-worker.js", { type: "module", scope: "/" });
			await navigator.serviceWorker.ready;
		});
		const registrationId = await registered;
		// Headless Chromium has no notification permission inside workers, so what the worker asks
		// to show is recorded instead of shown.
		const worker = context.serviceWorkers()[0]!;
		await worker.evaluate(() => {
			const shown: unknown[] = [];
			Reflect.set(globalThis, "shown", shown);
			const { registration } = globalThis as unknown as { registration: object };
			Reflect.set(registration, "showNotification", (title: string, options: { data: string }) => {
				shown.push([title, options.data]);
				return Promise.resolve();
			});
		});
		const push = (data: string) =>
			devtools.send("ServiceWorker.deliverPushMessage", { origin, registrationId, data });
		await push(
			JSON.stringify({ title: "New invoice", body: "Friday sale", path: "/me/invoices/1", tag: "a" }),
		);
		await push(JSON.stringify({ title: "Elsewhere", path: "https://example.test/", tag: "b" }));
		await expect
			.poll(() => worker.evaluate(() => Reflect.get(globalThis, "shown") as unknown))
			.toEqual([
				["New invoice", "/me/invoices/1"],
				["Elsewhere", "/me/notifications"],
			]);
	});

	test("without push keys the page offers email only", async ({ page, expectAccessible }) => {
		await signedUpSeller(page);
		await page.goto("/me/notifications");
		await page.waitForLoadState("networkidle");
		await expect(page.getByRole("button", { name: "Turn on push" })).toHaveCount(0);
		await page.getByRole("group", { name: "Your sales" }).getByLabel("Email").uncheck();
		await page.getByRole("button", { name: "Save preferences" }).click();
		await expect(page.getByText("Preferences saved.")).toBeVisible();
		await page.reload();
		await expect(page.getByRole("group", { name: "Your sales" }).getByLabel("Email")).not.toBeChecked();
		await expectAccessible();
		const refused = await page.request.post("/api/push", {
			data: {
				endpoint: "https://web.push.apple.com/x",
				keys: { p256dh: `B${"a".repeat(86)}`, auth: "b".repeat(22) },
			},
		});
		expect(refused.status()).toBe(404);
	});
});
