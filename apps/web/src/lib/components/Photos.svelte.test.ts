import "../../app.css";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { page } from "vitest/browser";
import ItemGallery from "./ItemGallery.svelte";
import ItemPhoto from "./ItemPhoto.svelte";

/** A card-shaped picture of the given size, as a data URL. */
function picture(width: number, height: number): string {
	const canvas = Object.assign(document.createElement("canvas"), { width, height });
	canvas.getContext("2d")!.fillRect(0, 0, width, height);
	return canvas.toDataURL("image/png");
}

async function size(name: string) {
	const image = page.getByRole("img", { name }).element() as HTMLImageElement;
	await image.decode();
	const { width, height } = image.getBoundingClientRect();
	return { width: Math.round(width), height: Math.round(height) };
}

describe("ItemGallery", () => {
	it("never enlarges a small photo (regression: photos were stretched and pixelated)", async () => {
		await page.viewport(1600, 900);
		await render(ItemGallery, {
			title: "Trap Hole",
			photos: [
				{ id: "a", url: picture(200, 290), width: 200, height: 290 },
				{ id: "b", url: picture(200, 290), width: null, height: null },
			],
		});
		expect(await size("Photo 1 of 2: Trap Hole")).toEqual({ width: 200, height: 290 });
		expect(await size("Photo 2 of 2: Trap Hole")).toEqual({ width: 200, height: 290 });
	});

	it("fits a large photo in the window with its proportions, and links to the full size", async () => {
		await page.viewport(1600, 900);
		const url = picture(1400, 2000);
		await render(ItemGallery, { title: "Trap Hole", photos: [{ id: "a", url, width: 1400, height: 2000 }] });
		expect(await size("Photo 1 of 1: Trap Hole")).toEqual({ width: 441, height: 630 });
		await expect.element(page.getByRole("link")).toHaveAttribute("href", url);
	});

	it("says when there is no photo", async () => {
		await render(ItemGallery, { title: "Trap Hole", photos: [] });
		await expect.element(page.getByText("No photo yet")).toBeVisible();
	});
});

describe("ItemPhoto", () => {
	it("shows the whole photo on a card (regression: the top and bottom were cut off)", async () => {
		const { container } = await render(ItemPhoto, { photoUrl: picture(400, 580) });
		expect(getComputedStyle(container.querySelector("img")!).objectFit).toBe("scale-down");
	});
});
