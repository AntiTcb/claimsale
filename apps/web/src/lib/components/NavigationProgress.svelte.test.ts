import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { page } from "vitest/browser";
import NavigationProgress from "./NavigationProgress.svelte";

describe("NavigationProgress", () => {
	it("shows a loading bar while navigating, then clears it", async () => {
		const view = await render(NavigationProgress, { active: false, delay: 0 });
		await expect.element(page.getByTestId("navigation-progress")).not.toBeInTheDocument();
		await view.rerender({ active: true });
		await expect.element(page.getByRole("progressbar", { name: "Loading page" })).toBeInTheDocument();
		await view.rerender({ active: false });
		await expect.element(page.getByTestId("navigation-progress")).not.toBeInTheDocument();
	});

	it("stays hidden for a navigation that finishes within the delay", async () => {
		const view = await render(NavigationProgress, { active: true, delay: 50 });
		await view.rerender({ active: false });
		await new Promise((resolve) => setTimeout(resolve, 120));
		expect(page.getByTestId("navigation-progress").elements()).toHaveLength(0);
	});
});
