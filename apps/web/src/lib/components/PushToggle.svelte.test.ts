import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { page } from "vitest/browser";
import "../../app.css";
import PushToggle from "./PushToggle.svelte";

const ENDPOINT = "https://web.push.apple.com/here";
const publicKey = `B${"a".repeat(86)}`;
let subscription: { endpoint: string; toJSON: () => object; unsubscribe: () => Promise<boolean> } | null;
let requests: Array<[string, unknown]>;
let status: number;

/** The browser's push service, replaced: the real one needs a network and a permission prompt. */
beforeEach(() => {
	subscription = null;
	requests = [];
	status = 200;
	const made = {
		endpoint: ENDPOINT,
		toJSON: () => ({ endpoint: ENDPOINT, keys: {} }),
		unsubscribe: async () => {
			subscription = null;
			return true;
		},
	};
	const registration = {
		pushManager: {
			getSubscription: async () => subscription,
			subscribe: async () => (subscription = made),
		},
	} as unknown as ServiceWorkerRegistration;
	vi.spyOn(navigator.serviceWorker, "getRegistration").mockResolvedValue(registration);
	vi.spyOn(navigator.serviceWorker, "register").mockResolvedValue(registration);
	vi.spyOn(navigator.serviceWorker, "ready", "get").mockReturnValue(Promise.resolve(registration));
	vi.spyOn(Notification, "permission", "get").mockReturnValue("default");
	vi.spyOn(Notification, "requestPermission").mockResolvedValue("granted");
	vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
		requests.push([init?.method ?? "GET", JSON.parse(typeof init?.body === "string" ? init.body : "null")]);
		return new Response("{}", { status });
	});
});
afterEach(() => vi.restoreAllMocks());

describe("PushToggle", () => {
	it("[PUSH-preferences] turns push on and off in this browser", async () => {
		await render(PushToggle, { publicKey, endpoint: null });
		await page.getByRole("button", { name: "Turn on push" }).click();
		await expect
			.element(page.getByRole("status"))
			.toHaveTextContent("Push notifications are on here until you sign out.");
		expect(requests).toEqual([["POST", { endpoint: ENDPOINT, keys: {} }]]);
		await page.getByRole("button", { name: "Turn off push" }).click();
		await expect.element(page.getByRole("button", { name: "Turn on push" })).toBeVisible();
		expect(requests[1]).toEqual(["DELETE", { endpoint: ENDPOINT }]);
		expect(subscription).toBeNull();
	});

	it("[PUSH-session] shows push as off when the browser's subscription isn't this session's", async () => {
		subscription = { endpoint: ENDPOINT, toJSON: () => ({}), unsubscribe: async () => true };
		const { rerender } = await render(PushToggle, { publicKey, endpoint: null });
		await expect.element(page.getByRole("button", { name: "Turn on push" })).toBeEnabled();
		await rerender({ publicKey, endpoint: null });
	});

	it("keeps push off, and says so, when the server refuses", async () => {
		status = 500;
		await render(PushToggle, { publicKey, endpoint: null });
		await page.getByRole("button", { name: "Turn on push" }).click();
		await expect.element(page.getByRole("alert")).toBeVisible();
		await expect.element(page.getByRole("button", { name: "Turn on push" })).toBeEnabled();
		expect(subscription).toBeNull();
	});

	it("explains a blocked permission instead of offering a button", async () => {
		vi.spyOn(Notification, "permission", "get").mockReturnValue("denied");
		await render(PushToggle, { publicKey, endpoint: null });
		await expect.element(page.getByText(/are blocked in this browser/)).toBeVisible();
		await expect.element(page.getByRole("button")).not.toBeInTheDocument();
	});
});
