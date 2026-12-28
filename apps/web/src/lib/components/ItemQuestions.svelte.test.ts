import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { page } from "vitest/browser";
import "../../app.css";
import type { CommentView } from "#lib/questions.ts";
import ItemQuestions from "./ItemQuestions.svelte";

const comment = (id: string, over: Partial<CommentView> = {}): CommentView => ({
	id,
	body: `Text of ${id}`,
	author: { handle: "ash", displayName: "Ash" },
	fromSeller: false,
	mine: false,
	canRemove: false,
	paymentWarning: false,
	createdAt: 1_800_000_000_000,
	...over,
});
const base = {
	threads: [],
	signedIn: true,
	isSeller: false,
	canAsk: true,
	canAnswer: true,
	signInHref: "/login?next=/s/x/i/y",
};

describe("ItemQuestions", () => {
	it("[QA-threads] labels the seller's answers and keeps a removed question's place", async () => {
		await render(ItemQuestions, {
			...base,
			threads: [
				{
					question: comment("q1", { body: null, author: null }),
					answers: [comment("a1", { fromSeller: true, author: { handle: "oak", displayName: "Oak" } })],
				},
			],
		});
		await expect.element(page.getByText("This question was removed.")).toBeVisible();
		await expect.element(page.getByTestId("answer").getByText("Seller")).toBeVisible();
		await expect.element(page.getByRole("button", { name: /^Reply/ })).not.toBeInTheDocument();
	});

	it("[QA-post] asks a signed-out visitor to sign in and says why someone can't ask", async () => {
		const { rerender } = await render(ItemQuestions, { ...base, signedIn: false });
		await expect
			.element(page.getByRole("link", { name: "Sign in to ask a question" }))
			.toHaveAttribute("href", "/login?next=/s/x/i/y");
		await expect.element(page.getByRole("textbox")).not.toBeInTheDocument();
		await rerender({
			...base,
			canAsk: false,
			canAnswer: false,
			askHint: "Questions are closed for this sale",
		});
		await expect.element(page.getByText("Questions are closed for this sale")).toBeVisible();
	});

	it("[QA-post] opens an answer box under a question, and warns about payment details", async () => {
		await render(ItemQuestions, {
			...base,
			isSeller: true,
			canAsk: false,
			threads: [{ question: comment("q1"), answers: [] }],
		});
		await page.getByRole("button", { name: "Answer to @ash" }).click();
		const box = page.getByRole("textbox", { name: "Your answer" });
		await box.fill("Send it by venmo");
		await expect.element(page.getByText(/leave payment details out/)).toBeVisible();
	});
});
