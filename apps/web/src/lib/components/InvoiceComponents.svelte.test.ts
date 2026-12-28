import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { page, userEvent } from "vitest/browser";
import InvoiceAdjustment from "./InvoiceAdjustment.svelte";
import InvoiceFeedback from "./InvoiceFeedback.svelte";
import InvoiceLines from "./InvoiceLines.svelte";
import ProfileFeedback from "./ProfileFeedback.svelte";
import ShippingMenuEditor from "./ShippingMenuEditor.svelte";
import TrackingNumber from "./TrackingNumber.svelte";

const invoice = {
	lines: [
		{ entryId: "e1", title: "Charizard ex", amountCents: 2500, refundOwed: false },
		{ entryId: "e2", title: "Pikachu promo", amountCents: 800, refundOwed: true },
	],
	subtotalCents: 2500,
	shippingCents: 550,
	adjustmentCents: 0,
	adjustmentReason: null,
	totalCents: 3050,
	shippingOptionLabel: "Ground Advantage",
	shippingOptionId: "ground",
};

describe("InvoiceLines", () => {
	it("lists the lines and totals, marking refund-owed lines", async () => {
		await render(InvoiceLines, { invoice });
		await expect.element(page.getByRole("table", { name: "Items and totals" })).toBeVisible();
		await expect.element(page.getByRole("cell", { name: "Charizard ex" })).toBeVisible();
		await expect.element(page.getByText("Refund owed")).toBeVisible();
		await expect.element(page.getByRole("rowheader", { name: "Shipping (Ground Advantage)" })).toBeVisible();
		await expect.element(page.getByTestId("invoice-total")).toHaveTextContent("$30.50");
	});

	it("says shipping is chosen at payment until the buyer picks it", async () => {
		await render(InvoiceLines, {
			invoice: {
				...invoice,
				shippingOptionId: null,
				shippingOptionLabel: null,
				shippingCents: 0,
				totalCents: 2500,
			},
		});
		await expect.element(page.getByText("Chosen when paying")).toBeVisible();
	});
});

describe("discounts and feedback", () => {
	it("shows a discount with its reason, and free shipping as free [SM-6-adjustment] [SM-6-free-shipping]", async () => {
		await render(InvoiceLines, {
			invoice: { ...invoice, shippingCents: 0, adjustmentCents: -300, adjustmentReason: "Bundle" },
		});
		await expect.element(page.getByRole("rowheader", { name: "Discount (Bundle)" })).toBeVisible();
		await expect.element(page.getByRole("cell", { name: "−$3.00" })).toBeVisible();
		await expect.element(page.getByRole("cell", { name: "Free" })).toBeVisible();
	});

	it("offers an extra charge only before the invoice is sent [SM-6-adjustment]", async () => {
		const draft = { status: "draft" as const, adjustmentCents: 0, adjustmentReason: null };
		const screen = await render(InvoiceAdjustment, { invoice: draft });
		await page.getByText("Add a discount or adjustment").click();
		await expect.element(page.getByRole("option", { name: "Extra charge" })).toBeInTheDocument();
		await screen.rerender({
			invoice: { status: "sent", adjustmentCents: -500, adjustmentReason: "Bundle" },
		});
		await expect.element(page.getByRole("option", { name: "Extra charge" })).not.toBeInTheDocument();
		await expect.element(page.getByText(/total can only go down/)).toBeVisible();
		await expect.element(page.getByRole("button", { name: "Remove" })).not.toBeInTheDocument();
	});

	it("asks for a rating until it's left, then shows both sides' [REP-feedback]", async () => {
		const screen = await render(InvoiceFeedback, { mine: null, theirs: null, other: "@ash" });
		await expect.element(page.getByRole("group", { name: "How was it with @ash?" })).toBeVisible();
		await expect.element(page.getByRole("radio")).toHaveLength(3);
		expect(
			[...screen.container.querySelectorAll("svg")].map((icon) => icon.getAttribute("data-rating")),
		).toEqual(["positive", "neutral", "negative"]);
		await screen.rerender({
			mine: { rating: "positive", comment: "Great" },
			theirs: { rating: "neutral", comment: "" },
			other: "@ash",
		});
		await expect
			.element(page.getByTestId("feedback-mine"))
			.toHaveTextContent("You left positive feedback: “Great”");
		await expect.element(page.getByRole("button", { name: "Leave feedback" })).not.toBeInTheDocument();
	});

	it("sums up a profile's feedback [REP-feedback]", async () => {
		const screen = await render(ProfileFeedback, {
			counts: { positive: 3, neutral: 0, negative: 1 },
			recent: [
				{
					id: "f1",
					rating: "negative",
					comment: "Slow",
					fromRole: "buyer",
					fromHandle: "ash",
					createdAt: Date.UTC(2026, 10, 2),
					sale: { slug: "weekend-abc", title: "Weekend singles" },
				},
				{
					id: "f2",
					rating: "positive",
					comment: "Paid fast",
					fromRole: "seller",
					fromHandle: "misty",
					createdAt: Date.UTC(2026, 10, 1),
					sale: null,
				},
			],
		});
		await expect.element(page.getByText("75% positive")).toBeVisible();
		await expect.element(page.getByText("Slow")).toBeVisible();
		// Only the entry whose sale this viewer may see has a link.
		await expect.element(page.getByRole("link")).toHaveLength(1);
		await expect
			.element(page.getByRole("link", { name: "Weekend singles" }))
			.toHaveAttribute("href", "/s/weekend-abc");
		await screen.rerender({ counts: { positive: 0, neutral: 0, negative: 0 }, recent: [] });
		await expect.element(page.getByText("No feedback yet.")).toBeVisible();
	});
});

describe("ShippingMenuEditor", () => {
	const options = [
		{ id: "pwe", label: "Envelope", price: "1.50", tracked: false },
		{ id: "ground", label: "Ground", price: "5.50", freeOver: "75.00", tracked: true },
	];

	it("renders each option as labelled form fields the page's form posts [SM-6-shipping-menu]", async () => {
		const screen = await render(ShippingMenuEditor, { options, tier: "free" });
		await expect.element(page.getByRole("group", { name: "Shipping options" })).toBeVisible();
		await expect.element(page.getByLabelText("Option 1 name")).toHaveValue("Envelope");
		await expect.element(page.getByLabelText("Price ($) for option 2")).toHaveValue("5.50");
		await expect.element(page.getByLabelText("Free from ($) for option 2")).toHaveValue("75.00");
		await expect.element(page.getByRole("checkbox", { name: "Tracked (option 2)" })).toBeChecked();
		await expect.element(page.getByText(/over \$20/)).toBeVisible();
		const tracked = screen.container.querySelectorAll<HTMLInputElement>('input[name="optionTracked"]');
		expect([...tracked].map((i) => i.value)).toEqual(["0", "1"]);
	});

	it("adds and removes options from the keyboard, moving focus sensibly [SM-6-shipping-menu]", async () => {
		await render(ShippingMenuEditor, { options, tier: "pro" });
		await expect.element(page.getByText(/over \$40/)).toBeVisible();
		await page.getByRole("button", { name: "Add an option" }).click();
		await expect.element(page.getByLabelText("Option 3 name")).toHaveFocus();
		await userEvent.keyboard("Local pickup");
		await expect.element(page.getByLabelText("Option 3 name")).toHaveValue("Local pickup");
		await page.getByRole("button", { name: "Remove option 1" }).click();
		await expect.element(page.getByLabelText("Option 1 name")).toHaveValue("Ground");
		await expect.element(page.getByLabelText("Option 2 name")).toHaveValue("Local pickup");
		await expect.element(page.getByRole("button", { name: "Add an option" })).toHaveFocus();
	});

	it("shows the server's errors next to their fields [SM-6-shipping-menu]", async () => {
		await render(ShippingMenuEditor, {
			options,
			tier: "free",
			errors: [
				{ row: 1, field: "price", message: "Shipping can be at most $100.00" },
				{ row: -1, field: "menu", message: "Offer at most 10 options" },
			],
		});
		await expect
			.element(page.getByLabelText("Price ($) for option 2"))
			.toHaveAttribute("aria-invalid", "true");
		await expect
			.element(page.getByLabelText("Price ($) for option 2"))
			.toHaveAccessibleDescription("Shipping can be at most $100.00");
		await expect.element(page.getByText("Offer at most 10 options")).toBeVisible();
	});
});

describe("TrackingNumber", () => {
	it("links the number to the carrier's tracking page [IO-tracking-link]", async () => {
		await render(TrackingNumber, { carrier: "UPS", number: "1Z999AA10123456784" });
		const link = page.getByRole("link", { name: /1Z999AA10123456784/ });
		await expect
			.element(link)
			.toHaveAttribute("href", "https://www.ups.com/track?tracknum=1Z999AA10123456784");
		await expect.element(link).toHaveAttribute("target", "_blank");
		await expect.element(page.getByText(/^UPS/)).toBeVisible();
	});

	it("shows a plain number for a carrier it doesn't know [IO-tracking-link]", async () => {
		await render(TrackingNumber, { carrier: "OnTrac", number: "C12345678901234" });
		await expect.element(page.getByText("C12345678901234", { exact: false })).toBeVisible();
		await expect.element(page.getByRole("link")).not.toBeInTheDocument();
	});
});
