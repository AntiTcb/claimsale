import type { LiveMessage, LiveSale } from "@claimsale/core";
import type { ComponentProps } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { page } from "vitest/browser";
import { DEFAULT_TERMS } from "#lib/listing-input.ts";
import SalePage from "./+page.svelte";

/** A stand-in for the browser's WebSocket: the test plays the engine. */
class FakeSocket extends EventTarget {
	static readonly OPEN = 1;
	static last: FakeSocket | undefined;
	readyState = 1;
	constructor(readonly url: string) {
		super();
		FakeSocket.last = this;
	}
	send() {}
	close() {}
	emit(message: LiveMessage) {
		this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
	}
}

const HOUR = 3_600_000;
type Props = ComponentProps<typeof SalePage>;

function props(sale: LiveSale): Props {
	const data = {
		timeZone: "UTC",
		user: null,
		theme: "light" as const,
		unreadNotifications: 0,
		proPayment: null,
		header: {
			title: "Weekend singles",
			slug: "weekend",
			status: sale.status,
			visibility: "public" as const,
			sellerHandle: "ash",
			sellerDisplayName: "Ash",
			indexable: true,
		},
		locked: null,
		body: {
			descriptionMd: "",
			liveAt: sale.liveAt,
			closesAt: sale.closesAt,
			shipping: [
				{ id: "ground", label: "Ground", priceCents: 550, tracked: true, freeOverCents: 5000 },
				{ id: "pickup", label: "Pickup", priceCents: 0, tracked: false },
			],
			terms: DEFAULT_TERMS,
		},
		timestampUrl: null,
		items: [],
		isSeller: true,
		serverNow: Date.now(),
		saleId: "sale1",
		live: { serverNow: Date.now(), sale, items: [] },
		signedIn: true,
		following: false,
		share: null,
	};
	return { data, form: null, params: { slug: "weekend" } };
}

const badge = (text: string) => page.getByText(text, { exact: true });

describe("the sale page's header", () => {
	beforeEach(() => vi.stubGlobal("WebSocket", FakeSocket));
	afterEach(() => vi.unstubAllGlobals());

	it("[LIVE-broadcast] follows the sale going live and closing without a reload (regression)", async () => {
		const now = Date.now();
		const scheduled: LiveSale = { status: "scheduled", liveAt: now + 1000, closesAt: now + 2 * HOUR, at: 1 };
		await render(SalePage, props(scheduled));
		await expect.element(page.getByText(/^Scheduled/)).toBeVisible();
		await expect.element(page.getByText(/^Preview\. Claims open/)).toBeVisible();

		await expect.poll(() => FakeSocket.last).toBeDefined();
		const socket = FakeSocket.last!;
		// The engine's clock is an hour ahead of the page load by now: the countdown uses it.
		socket.emit({ type: "hello", protocol: 1, serverNow: now + HOUR });
		socket.emit({ type: "sale", sale: { ...scheduled, status: "live", at: 2 } });
		await expect.element(page.getByText(/^Live now\. Closes/)).toBeVisible();
		await expect.element(page.getByText(/^Preview\. Claims open/)).not.toBeInTheDocument();
		await expect.element(page.getByText(/^Scheduled/)).not.toBeInTheDocument();
		await expect.poll(() => page.getByTestId("countdown").element().textContent).toMatch(/in\s+(59m|1h)/);

		socket.emit({ type: "sale", sale: { ...scheduled, status: "closed", at: 3 } });
		await expect.element(page.getByText("This sale has closed.")).toBeVisible();
		await expect.element(badge("Closed")).toBeVisible();
	});
});
