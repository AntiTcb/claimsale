import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { page, userEvent } from "vitest/browser";
import "../../app.css";
import { MediaError } from "#lib/media/upload.ts";
import AnswerMediaPicker from "./AnswerMediaPicker.svelte";

const file = (name: string) =>
	new File(["x"], name, { type: name.endsWith("mp4") ? "video/mp4" : "image/png" });
const ids = () =>
	[...document.querySelectorAll<HTMLInputElement>('input[name="mediaId"]')].map((input) => input.value);
const target = { saleId: "s1", itemId: "i1" };

const upload = async (_: unknown, f: File) => {
	if (f.name === "bad.png") throw new MediaError("Too blurry.");
	return `id-${f.name}`;
};

describe("AnswerMediaPicker", () => {
	it("[QA-media] uploads what's picked, in order, and sends only what's left", async () => {
		await render(AnswerMediaPicker, { ...target, upload });
		await userEvent.upload(page.getByLabelText(/Photos or video/), [
			file("a.png"),
			file("b.mp4"),
			file("c.png"),
		]);
		await expect.element(page.getByText("3 ready to post")).toBeInTheDocument();
		expect(ids()).toEqual(["id-a.png", "id-b.mp4", "id-c.png"]);
		await page.getByRole("button", { name: "Remove a.png" }).click();
		await expect.element(page.getByText("2 ready to post")).toBeInTheDocument();
		expect(ids()).toEqual(["id-b.mp4", "id-c.png"]);
	});

	it("[QA-media] says which file failed or was one too many, and keeps the rest", async () => {
		await render(AnswerMediaPicker, { ...target, upload });
		await userEvent.upload(page.getByLabelText(/Photos or video/), [
			file("one.mp4"),
			file("two.mp4"),
			file("bad.png"),
		]);
		await expect.element(page.getByText("two.mp4: add one video per answer.")).toBeVisible();
		await expect.element(page.getByText("bad.png: Too blurry.")).toBeVisible();
		await expect.element(page.getByText("1 ready to post")).toBeInTheDocument();
		expect(ids()).toEqual(["id-one.mp4"]);
	});
});
