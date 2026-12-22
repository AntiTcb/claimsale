import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render } from "vitest-browser-svelte";
import { page, userEvent } from "vitest/browser";
import MessageSellerButton from "./MessageSellerButton.svelte";

const props = {
	saleId: "sale1",
	slug: "weekend",
	saleTitle: "Weekend YGO",
	sellerName: "Misty",
	signedIn: true,
};
const message = (id: string, body: string) => ({
	id,
	mine: true,
	senderName: "Ash",
	body,
	paymentWarning: false,
	createdAt: Date.now(),
	attachments: [],
});

const open = () => page.getByRole("link", { name: "Message the seller" }).click();

describe("MessageSellerButton", () => {
	let fetchMock: Mock<typeof fetch>;
	/** What the conversation endpoint answers now. */
	let answer: unknown;
	/** What the send action answers. */
	let sent: unknown;

	beforeEach(() => {
		answer = { blocked: false, conversation: null };
		sent = { type: "redirect", status: 303, location: "/me/messages/c1" };
		fetchMock = vi.fn<typeof fetch>(async (_url, init) =>
			Response.json(init?.method === "POST" ? sent : answer),
		);
		vi.stubGlobal("fetch", fetchMock);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});
	const box = page.getByLabelText("Message", { exact: true });

	it("[MSG-one-conversation] sends in a modal and shows the conversation there", async () => {
		await render(MessageSellerButton, props);
		await open();
		await expect.element(page.getByRole("dialog", { name: "Message Misty" })).toBeVisible();
		await box.fill("Can I see the back?");
		expect(fetchMock.mock.calls[0]![0]).toBe("/api/sales/sale1/conversation");

		answer = { blocked: false, conversation: { id: "c1", messages: [message("m1", "Can I see the back?")] } };
		await page.getByRole("button", { name: "Send" }).click();
		await expect.element(page.getByTestId("message").getByText("Can I see the back?")).toBeVisible();
		await expect.element(box).toHaveValue("");
		await expect.element(box).toHaveFocus();
		const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")!;
		expect(post[0]).toMatchObject({ pathname: "/s/weekend/message", search: "?/send" });
		await expect
			.element(page.getByRole("link", { name: "Open the full conversation" }))
			.toHaveAttribute("href", "/me/messages/c1");

		await userEvent.keyboard("{Escape}");
		await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
	});

	it("keeps the text when a message is refused", async () => {
		sent = { type: "failure", status: 400 };
		await render(MessageSellerButton, props);
		await open();
		await box.fill("hello");
		await page.getByRole("button", { name: "Send" }).click();
		await expect.element(page.getByRole("alert")).toHaveTextContent("That didn't go through. Try again.");
		await expect.element(box).toHaveValue("hello");
	});

	it("[MSG-block] tells a blocked buyer they can't write", async () => {
		answer = { blocked: true, conversation: null };
		await render(MessageSellerButton, props);
		await open();
		await expect.element(page.getByText("The seller isn't accepting messages from you.")).toBeVisible();
		await expect.element(box).not.toBeInTheDocument();
	});

	it("points to the message page when the conversation can't be loaded", async () => {
		fetchMock.mockImplementation(async () => new Response("no", { status: 500 }));
		await render(MessageSellerButton, props);
		await open();
		await expect
			.element(page.getByRole("link", { name: "Open the message page" }))
			.toHaveAttribute("href", "/s/weekend/message");
	});

	it("is a plain link for signed-out visitors, who sign in first", async () => {
		await render(MessageSellerButton, { ...props, signedIn: false });
		await expect
			.element(page.getByRole("link", { name: "Message the seller" }))
			.toHaveAttribute("href", "/s/weekend/message");
		await expect.element(page.getByRole("dialog", { includeHidden: true })).not.toBeInTheDocument();
	});
});
