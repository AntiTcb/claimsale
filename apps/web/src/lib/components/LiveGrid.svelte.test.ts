import type { LiveItem, LiveMessage, LiveSnapshot, MyEntry } from "@claimsale/core";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render } from "vitest-browser-svelte";
import { page, userEvent } from "vitest/browser";
import EntryDialog from "./EntryDialog.svelte";
import LiveItemCard from "./LiveItemCard.svelte";
import LiveItemPanel from "./LiveItemPanel.svelte";
import LiveSaleGrid from "./LiveSaleGrid.svelte";

/** A stand-in for the browser's WebSocket: the test plays the engine. */
class FakeSocket extends EventTarget {
	static readonly OPEN = 1;
	static instances: FakeSocket[] = [];
	readyState = 0;
	readonly sent: string[] = [];

	constructor(readonly url: string) {
		super();
		FakeSocket.instances.push(this);
		queueMicrotask(() => {
			this.readyState = 1;
			this.dispatchEvent(new Event("open"));
		});
	}

	send(text: string) {
		this.sent.push(text);
	}

	close(code = 1000) {
		this.readyState = 3;
		this.dispatchEvent(new CloseEvent("close", { code }));
	}

	emit(message: LiveMessage) {
		this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
	}
}

const live = (overrides: Partial<LiveItem> = {}): LiveItem => ({
	id: "i1",
	version: 1,
	state: "available",
	quantity: 1,
	freeUnits: 1,
	unitsWon: 0,
	perBuyerLimit: 1,
	claimCount: 0,
	offerCount: 0,
	decisionDeadline: null,
	offers: [],
	mine: [],
	...overrides,
});

const mine = (overrides: Partial<MyEntry> = {}): MyEntry => ({
	id: "e1",
	kind: "claim",
	status: "won",
	amountCents: 4000,
	counterCents: null,
	counterExpiresAt: null,
	endedReason: null,
	position: { kind: "won", rank: 1 },
	...overrides,
});

const card = {
	href: "/s/sale/i/i1",
	title: "Charizard",
	priceCents: 4000,
	quantity: 1,
	gameId: "pokemon",
	kind: "single",
	condition: null,
	labels: [],
	photoUrl: null,
	state: "available" as const,
	offersEnabled: true,
};

describe("LiveItemCard", () => {
	it("[SM-3-counts-public] [SM-3-offer-visibility] shows counts, the offers the sale shows, and the buyer's position", async () => {
		await render(LiveItemCard, {
			...card,
			mode: "enter",
			live: live({
				state: "sold_out",
				freeUnits: 0,
				claimCount: 2,
				offerCount: 1,
				offers: [{ label: "Buyer C", amountCents: 3500 }],
				mine: [mine({ status: "open", position: { kind: "backup", rank: 2 } })],
			}),
		});
		await expect.element(page.getByTestId("item-state")).toHaveTextContent("Sold out");
		await expect.element(page.getByTestId("item-counts")).toHaveTextContent("2 claims waiting · 1 offer");
		await expect
			.element(page.getByRole("list", { name: "Offers on Charizard" }))
			.toHaveTextContent("Buyer C: $35.00");
		await expect.element(page.getByTestId("my-position")).toHaveTextContent("Backup #2");
		// One pending entry per item (SM-4.1-one-open-entry): the buttons wait.
		await expect.element(page.getByRole("button", { name: "Claim as backup Charizard" })).toBeDisabled();
	});

	it("[TCG-no-code-cards] shows the labels the listing must carry, next to the claim button", async () => {
		await render(LiveItemCard, { ...card, labels: ["Altered"], mode: "enter", live: live() });
		await expect.element(page.getByText("Altered", { exact: true })).toBeVisible();
	});

	it("offers claim and offer buttons while live, a countdown before, and a sign-in link to visitors", async () => {
		const onclaim = vi.fn<() => void>();
		const onoffer = vi.fn<() => void>();
		const screen = await render(LiveItemCard, { ...card, mode: "enter", live: live(), onclaim, onoffer });
		await page.getByRole("button", { name: "Claim Charizard" }).click();
		await page.getByRole("button", { name: "Make an offer on Charizard" }).click();
		expect(onclaim).toHaveBeenCalledOnce();
		expect(onoffer).toHaveBeenCalledOnce();

		await screen.rerender({ ...card, mode: "enter", live: live(), busy: "claim" });
		await expect.element(page.getByRole("button", { name: "Claiming… Charizard" })).toBeDisabled();
		await expect.element(page.getByRole("button", { name: "Make an offer on Charizard" })).toBeDisabled();
		await expect.element(page.getByTestId("spinner")).toBeInTheDocument();
		await screen.rerender({ ...card, mode: "soon", live: live() });
		await expect.element(page.getByRole("button", { name: "Claims open soon for Charizard" })).toBeDisabled();
		await screen.rerender({ ...card, mode: "sign_in", signInHref: "/login?next=/s/sale" });
		await expect
			.element(page.getByRole("link", { name: "Sign in to claim" }))
			.toHaveAttribute("href", "/login?next=/s/sale");
		await screen.rerender({ ...card, mode: "none", offersEnabled: false });
		await expect.element(page.getByRole("button")).not.toBeInTheDocument();
	});
});

describe("EntryDialog", () => {
	it("[LIVE-claim-confirm] asks before a binding claim", async () => {
		const onconfirm = vi.fn<(amountCents?: number) => void>();
		const oncancel = vi.fn<() => void>();
		await render(EntryDialog, {
			request: { kind: "claim", title: "Charizard", priceCents: 4000 },
			onconfirm,
			oncancel,
		});
		await expect.element(page.getByRole("dialog", { name: "Claim Charizard?" })).toBeVisible();
		await expect.element(page.getByText("Claims are binding. Claim for $40.00?")).toBeVisible();
		await page.getByRole("button", { name: "Claim for $40.00" }).click();
		expect(onconfirm).toHaveBeenCalledWith();
		await page.getByRole("button", { name: "Cancel" }).click();
		expect(oncancel).toHaveBeenCalledOnce();
	});

	it("takes an offer in dollars and sends cents", async () => {
		const onconfirm = vi.fn<(amountCents?: number) => void>();
		await render(EntryDialog, {
			request: { kind: "offer", title: "Charizard", priceCents: 4000 },
			onconfirm,
			oncancel: () => {},
		});
		const amount = page.getByLabelText("Your offer ($)");
		await amount.fill("abc");
		await page.getByRole("button", { name: "Send offer" }).click();
		await expect.element(page.getByText("Enter an amount in dollars, like 35 or 35.50")).toBeVisible();
		await expect.element(amount).toHaveAttribute("aria-invalid", "true");
		expect(onconfirm).not.toHaveBeenCalled();
		await amount.fill("35.50");
		await page.getByRole("button", { name: "Send offer" }).click();
		expect(onconfirm).toHaveBeenCalledWith(3550);
	});
});

const wonUnit = (id: string, rank: number) => mine({ id, position: { kind: "won", rank } });

const snapshot = (overrides: Partial<LiveSnapshot> = {}): LiveSnapshot => ({
	serverNow: Date.now(),
	sale: { status: "live", liveAt: Date.now() - 1000, closesAt: Date.now() + 86_400_000, at: 1 },
	items: [live({ id: "i1" }), live({ id: "i2" })],
	...overrides,
});

/** The grid's socket, once it's open. */
async function socket(): Promise<FakeSocket> {
	await expect.poll(() => FakeSocket.instances.length).toBe(1);
	const s = FakeSocket.instances[0]!;
	await expect.element(page.getByTestId("connection")).toHaveTextContent("Live");
	return s;
}

describe("LiveSaleGrid", () => {
	const items = [
		{ ...card, id: "i1", title: "Charizard" },
		{ ...card, id: "i2", title: "Mewtwo", priceCents: 1250, gameId: "mtg" },
	];
	const props = (overrides: Record<string, unknown> = {}) => ({
		saleId: "sale1",
		slug: "sale",
		status: "live" as const,
		items,
		live: snapshot(),
		confirmClaims: true,
		signedIn: true,
		isSeller: false,
		refresh: vi.fn<() => Promise<void>>(async () => {}),
		...overrides,
	});
	let fetchMock: Mock<typeof fetch>;

	beforeEach(() => {
		FakeSocket.instances = [];
		vi.stubGlobal("WebSocket", FakeSocket);
		fetchMock = vi.fn<typeof fetch>(
			async () => new Response(JSON.stringify({ entry: { status: "won" } }), { status: 201 }),
		);
		vi.stubGlobal("fetch", fetchMock);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("[LIVE-claim-confirm] [LIVE-position] confirms a claim, posts it, and reads out the result the socket brings", async () => {
		await render(LiveSaleGrid, props());
		const s = await socket();
		expect(s.url).toMatch(/\/api\/sales\/sale1\/live$/);

		await page.getByRole("button", { name: "Claim Charizard" }).click();
		await page.getByRole("button", { name: "Claim for $40.00" }).click();
		await expect.poll(() => fetchMock.mock.calls.length).toBe(1);
		const [url, init] = fetchMock.mock.calls[0]!;
		expect(url).toBe("/api/sales/sale1/entries");
		expect(typeof init?.body === "string" && JSON.parse(init.body)).toEqual({ itemId: "i1", kind: "claim" });

		s.emit({
			type: "items",
			items: [live({ id: "i1", version: 2, state: "sold_out", freeUnits: 0, unitsWon: 1, mine: [mine()] })],
		});
		await expect.element(page.getByTestId("live-announcement")).toHaveTextContent("You're #1 for Charizard.");
		await expect.element(page.getByRole("status").filter({ hasText: "You're #1" })).toBeInTheDocument();
		await expect.element(page.getByTestId("my-position")).toHaveTextContent("You're #1");
		// D53: the running total.
		await expect
			.element(page.getByTestId("running-total"))
			.toHaveTextContent("Your total: $40.00 · 1 item claimed");

		// An older frame (a late snapshot) never wins.
		s.emit({ type: "snapshot", ...snapshot() });
		await expect.element(page.getByTestId("my-position")).toHaveTextContent("You're #1");
	});

	it("[LIVE-claim-confirm] claims at once when the seller turned confirmation off", async () => {
		await render(LiveSaleGrid, props({ confirmClaims: false }));
		await socket();
		await page.getByRole("button", { name: "Claim Mewtwo" }).click();
		await expect.poll(() => fetchMock.mock.calls.length).toBe(1);
		await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
	});

	it("[SM-4.1-claim-units] claims every copy at once after confirming the total", async () => {
		const many = { ...card, id: "i3", title: "Booster", quantity: 3, priceCents: 500 };
		const fresh = live({ id: "i3", quantity: 3, freeUnits: 3, perBuyerLimit: 3 });
		await render(LiveSaleGrid, props({ items: [many], live: snapshot({ items: [fresh] }) }));
		const s = await socket();

		await page.getByRole("button", { name: "Claim all 3 of Booster" }).click();
		await expect.element(page.getByRole("dialog", { name: "Claim all 3 of Booster?" })).toBeVisible();
		await page.getByRole("button", { name: "Claim 3 for $15.00" }).click();
		await expect.poll(() => fetchMock.mock.calls.length).toBe(1);
		const init = fetchMock.mock.calls[0]![1];
		expect(typeof init?.body === "string" && JSON.parse(init.body)).toEqual({
			itemId: "i3",
			kind: "claim",
			units: 3,
		});

		s.emit({
			type: "items",
			items: [
				live({
					id: "i3",
					version: 3,
					quantity: 3,
					freeUnits: 0,
					unitsWon: 3,
					perBuyerLimit: 3,
					state: "sold_out",
					mine: [wonUnit("a", 1), wonUnit("b", 2), wonUnit("c", 3)],
				}),
			],
		});
		await expect
			.element(page.getByTestId("live-announcement"))
			.toHaveTextContent("You claimed 3 of Booster.");
		await expect.element(page.getByTestId("my-position")).toHaveTextContent("You have 3");
		// At the limit: nothing more to claim, not even as a backup.
		await expect.element(page.getByRole("button", { name: /Claim/ })).not.toBeInTheDocument();
	});

	it("[LIVE-claim-quantity] [SM-4.1-claim-units] asks how many when several are left, even with confirmation off", async () => {
		const many = { ...card, id: "i3", title: "Booster", quantity: 4, priceCents: 75 };
		const fresh = live({ id: "i3", quantity: 4, freeUnits: 4, perBuyerLimit: 3 });
		await render(
			LiveSaleGrid,
			props({ confirmClaims: false, items: [many], live: snapshot({ items: [fresh] }) }),
		);
		const s = await socket();

		await page.getByRole("button", { name: "Claim Booster" }).click();
		const units = page.getByRole("spinbutton", { name: "How many would you like to claim?" });
		await expect.element(units).toHaveValue(1);
		await expect.element(page.getByText("You can claim up to 3.")).toBeVisible();
		await expect.element(page.getByRole("button", { name: "One fewer" })).toBeDisabled();
		expect(fetchMock).not.toHaveBeenCalled();

		// More than the limit isn't sent.
		await units.fill("9");
		await page.getByRole("button", { name: /^Claim 9/ }).click();
		expect(fetchMock).not.toHaveBeenCalled();

		// Someone else takes one while the buyer is deciding.
		s.emit({
			type: "items",
			items: [live({ id: "i3", version: 2, quantity: 4, freeUnits: 2, perBuyerLimit: 3 })],
		});
		await expect.element(page.getByText("You can claim up to 2.")).toBeVisible();
		await units.fill("1");
		await page.getByRole("button", { name: "One more" }).click();
		await expect.element(page.getByRole("button", { name: "One more" })).toBeDisabled();
		await page.getByRole("button", { name: "Claim 2 for $1.50" }).click();
		await expect.poll(() => fetchMock.mock.calls.length).toBe(1);
		const init = fetchMock.mock.calls[0]![1];
		expect(typeof init?.body === "string" && JSON.parse(init.body)).toEqual({
			itemId: "i3",
			kind: "claim",
			units: 2,
		});
	});

	it("shows a spinner on the claim button while the claim is on its way", async () => {
		const answer = Promise.withResolvers<Response>();
		fetchMock.mockImplementation(() => answer.promise);
		await render(LiveSaleGrid, props({ confirmClaims: false }));
		await socket();
		await page.getByRole("button", { name: "Claim Mewtwo" }).click();
		await expect.element(page.getByRole("button", { name: "Claiming… Mewtwo" })).toBeDisabled();
		await expect.element(page.getByTestId("spinner")).toBeInTheDocument();
		// Other items stay claimable meanwhile.
		await expect.element(page.getByRole("button", { name: "Claim Charizard" })).toBeEnabled();
		answer.resolve(new Response(JSON.stringify({ entry: { status: "won" } }), { status: 201 }));
		await expect.element(page.getByRole("button", { name: "Claim Mewtwo" })).toBeEnabled();
	});

	it("says what went wrong when the engine says no", async () => {
		fetchMock.mockImplementation(
			async () =>
				new Response(JSON.stringify({ code: "already_entered", message: "You already claimed this" }), {
					status: 409,
				}),
		);
		await render(LiveSaleGrid, props({ confirmClaims: false }));
		await socket();
		await page.getByRole("button", { name: "Claim Mewtwo" }).click();
		await expect.element(page.getByTestId("live-announcement")).toHaveTextContent("You already claimed this");
	});

	it("flips the buttons at go-live, and refetches when the socket is gone", async () => {
		const refresh = vi.fn<() => Promise<void>>(async () => {});
		await render(
			LiveSaleGrid,
			props({
				status: "scheduled",
				refresh,
				live: snapshot({ sale: { status: "scheduled", liveAt: Date.now() + 60_000, closesAt: null, at: 1 } }),
			}),
		);
		const s = await socket();
		await expect.element(page.getByRole("button", { name: "Claims open soon for Charizard" })).toBeDisabled();
		await expect.element(page.getByRole("timer")).toBeVisible();
		s.emit({ type: "sale", sale: { status: "live", liveAt: Date.now(), closesAt: null, at: 2 } });
		await expect.element(page.getByRole("button", { name: "Claim Charizard" })).toBeEnabled();
		await expect
			.element(page.getByTestId("live-announcement"))
			.toHaveTextContent("The sale is live. Claims are open.");

		// The sale went back to draft: no reconnecting, the page reloads its data instead.
		s.close(4403);
		await expect.poll(() => refresh.mock.calls.length).toBe(1);
		expect(FakeSocket.instances).toHaveLength(1);
	});

	it("reconnects after a dropped connection and catches up from the new snapshot [LIVE-broadcast]", async () => {
		await render(LiveSaleGrid, props());
		const first = await socket();
		first.close(1006);
		await expect.element(page.getByTestId("connection")).toHaveTextContent("Reconnecting…");
		await expect.poll(() => FakeSocket.instances.length, { timeout: 3000 }).toBe(2);
		const second = FakeSocket.instances[1]!;
		second.emit({
			type: "snapshot",
			...snapshot({ items: [live({ id: "i1", version: 5, claimCount: 3 }), live({ id: "i2" })] }),
		});
		await expect.element(page.getByTestId("item-counts")).toHaveTextContent("3 claims waiting · 0 offers");
	});

	it("[LIVE-broadcast] refetches once when a snapshot no longer has an item the page shows", async () => {
		const refresh = vi.fn<() => Promise<void>>(async () => {});
		const view = await render(LiveSaleGrid, props({ refresh }));
		const s = await socket();
		// The seller deleted Mewtwo in the editor: the engine's fresh snapshot lacks it.
		s.emit({ type: "snapshot", ...snapshot({ items: [live({ id: "i1", version: 2 })] }) });
		await expect.poll(() => refresh.mock.calls.length).toBe(1);
		// The refetched page shows only Charizard; its snapshot and the next ones refetch no more.
		await view.rerender({ items: [items[0]!], live: snapshot({ items: [live({ id: "i1", version: 2 })] }) });
		s.emit({ type: "snapshot", ...snapshot({ items: [live({ id: "i1", version: 3 })] }) });
		await expect.element(page.getByRole("button", { name: "Claim Charizard" })).toBeVisible();
		expect(refresh).toHaveBeenCalledTimes(1);
	});

	it("[SM-4.4-withdraw-offer] [SM-4.4-leave-backup] offers the buyer's own entry its actions and posts them", async () => {
		fetchMock.mockImplementation(async () => new Response(JSON.stringify({ entry: {} }), { status: 200 }));
		const offer = mine({ id: "o1", kind: "offer", status: "open", position: { kind: "waiting", rank: 1 } });
		const backup = mine({ id: "c2", status: "open", position: { kind: "backup", rank: 2 } });
		await render(
			LiveSaleGrid,
			props({
				live: snapshot({
					items: [live({ id: "i1", mine: [offer] }), live({ id: "i2", freeUnits: 0, mine: [backup] })],
				}),
			}),
		);
		await socket();
		await page.getByRole("button", { name: "Withdraw offer for Charizard" }).click();
		await page.getByRole("button", { name: "Leave the backup queue for Mewtwo" }).click();
		await expect.poll(() => fetchMock.mock.calls.length).toBe(2);
		const sent = fetchMock.mock.calls.map(([url, init]) => [
			url,
			typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : null,
		]);
		expect(sent).toEqual([
			["/api/sales/sale1/entries/o1", { itemId: "i1", action: "withdraw_offer" }],
			["/api/sales/sale1/entries/c2", { itemId: "i2", action: "leave_queue" }],
		]);
	});

	it("[SM-4.4-counter] answers a counter, and a claim the seller is deciding on has no way out", async () => {
		fetchMock.mockImplementation(
			async () =>
				new Response(JSON.stringify({ code: "counter_expired", message: "The counter has expired" }), {
					status: 409,
				}),
		);
		const countered = mine({
			id: "o1",
			kind: "offer",
			status: "countered",
			counterCents: 3500,
			counterExpiresAt: Date.now() + 3_600_000,
			position: { kind: "countered" },
		});
		const deciding = mine({ id: "c1", status: "open", position: { kind: "waiting", rank: 1 } });
		await render(
			LiveSaleGrid,
			props({
				live: snapshot({
					items: [live({ id: "i1", mine: [countered] }), live({ id: "i2", mine: [deciding] })],
				}),
			}),
		);
		await socket();
		await expect.element(page.getByRole("button", { name: "Decline counter for Charizard" })).toBeVisible();
		await page.getByRole("button", { name: "Accept $35.00 for Charizard" }).click();
		await expect.poll(() => fetchMock.mock.calls.length).toBe(1);
		const [url, init] = fetchMock.mock.calls[0]!;
		expect([url, typeof init?.body === "string" && JSON.parse(init.body)]).toEqual([
			"/api/sales/sale1/entries/o1",
			{ itemId: "i1", action: "accept_counter" },
		]);
		await expect.element(page.getByTestId("live-announcement")).toHaveTextContent("The counter has expired");
		expect(page.getByRole("button", { name: /Leave the backup queue for Mewtwo/ }).elements()).toHaveLength(
			0,
		);
	});

	it("[LIVE-broadcast] refetches after the seller's edit, but not on a reconnect's snapshot", async () => {
		const refresh = vi.fn<() => Promise<void>>(async () => {});
		await render(LiveSaleGrid, props({ refresh }));
		const s = await socket();
		s.emit({ type: "snapshot", ...snapshot() });
		s.emit({ type: "snapshot", edited: true, ...snapshot() });
		await expect.poll(() => refresh.mock.calls.length).toBe(1);
	});

	it("filters by status, game and price", async () => {
		await render(
			LiveSaleGrid,
			props({
				live: snapshot({ items: [live({ id: "i1", state: "sold_out", freeUnits: 0 }), live({ id: "i2" })] }),
			}),
		);
		await expect.element(page.getByTestId("live-item")).toHaveLength(2);
		const show = page.getByRole("group", { name: "Show" });
		await show.getByText("Sold out", { exact: true }).click();
		await expect.element(page.getByTestId("live-item")).toHaveLength(1);
		await expect
			.element(page.getByTestId("live-item").getByRole("link", { name: "Charizard" }))
			.toBeVisible();
		await show.getByText("All", { exact: true }).click();
		await page.getByLabelText("Game").selectOptions("mtg");
		await expect.element(page.getByTestId("live-item").getByRole("link", { name: "Mewtwo" })).toBeVisible();
		await page.getByLabelText("Game").selectOptions("");
		await userEvent.fill(page.getByLabelText("Max $").element(), "20");
		await userEvent.tab();
		await expect.element(page.getByTestId("live-item")).toHaveLength(1);
		await expect.element(page.getByTestId("live-item").getByRole("link", { name: "Mewtwo" })).toBeVisible();
		await show.getByText("My items", { exact: true }).click();
		await expect.element(page.getByText("No items match these filters.")).toBeVisible();
	});

	it("shows visitors a sign-in link and the seller no buttons", async () => {
		const screen = await render(LiveSaleGrid, props({ signedIn: false }));
		await expect
			.element(page.getByRole("link", { name: "Sign in to claim" }).first())
			.toHaveAttribute("href", "/login?next=/s/sale");
		await expect.element(page.getByText("My items")).not.toBeInTheDocument();
		await screen.unmount();
		await render(LiveSaleGrid, props({ isSeller: true }));
		await expect.element(page.getByRole("button", { name: /Claim/ })).not.toBeInTheDocument();
	});
});

describe("LiveItemPanel", () => {
	const item = {
		id: "i1",
		title: "Charizard",
		priceCents: 4000,
		state: "available" as const,
		offersEnabled: true,
	};
	const props = (overrides: Record<string, unknown> = {}) => ({
		saleId: "sale1",
		item,
		status: "live" as const,
		live: snapshot(),
		confirmClaims: true,
		signedIn: true,
		isSeller: false,
		signInHref: "/login?next=/s/sale/i/i1",
		refresh: vi.fn<() => Promise<void>>(async () => {}),
		...overrides,
	});
	let fetchMock: Mock<typeof fetch>;

	beforeEach(() => {
		FakeSocket.instances = [];
		vi.stubGlobal("WebSocket", FakeSocket);
		fetchMock = vi.fn<typeof fetch>(async () => new Response("{}", { status: 201 }));
		vi.stubGlobal("fetch", fetchMock);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("[LIVE-claim-confirm] claims from the item page and follows only this item", async () => {
		const refresh = vi.fn<() => Promise<void>>(async () => {});
		await render(LiveItemPanel, props({ refresh }));
		await expect.poll(() => FakeSocket.instances.length).toBe(1);
		await expect.element(page.getByTestId("connection")).toHaveTextContent("Live");
		const s = FakeSocket.instances[0]!;
		await page.getByRole("button", { name: "Claim Charizard" }).click();
		await page.getByRole("button", { name: "Claim for $40.00" }).click();
		await expect.poll(() => fetchMock.mock.calls.length).toBe(1);
		const [url, init] = fetchMock.mock.calls[0]!;
		expect([url, typeof init?.body === "string" && JSON.parse(init.body)]).toEqual([
			"/api/sales/sale1/entries",
			{ itemId: "i1", kind: "claim" },
		]);
		// The socket sends every item of the sale; the others aren't "new" to this page.
		s.emit({
			type: "items",
			items: [live({ id: "i9", version: 4 }), live({ id: "i1", version: 2, claimCount: 2 })],
		});
		await expect.element(page.getByTestId("item-counts")).toHaveTextContent("2 claims waiting · 0 offers");
		s.emit({
			type: "snapshot",
			...snapshot({ items: [live({ id: "i1", version: 3 }), live({ id: "i9" })] }),
		});
		expect(refresh).not.toHaveBeenCalled();
	});

	it("[LIVE-claim-quantity] asks how many on the item page too", async () => {
		const several = live({ id: "i1", quantity: 3, freeUnits: 3, perBuyerLimit: 3 });
		await render(LiveItemPanel, props({ live: snapshot({ items: [several] }) }));
		await expect.element(page.getByTestId("connection")).toHaveTextContent("Live");
		await page.getByRole("button", { name: "Claim Charizard" }).click();
		await page.getByRole("button", { name: "One more" }).click();
		await page.getByRole("button", { name: "Claim 2 for $80.00" }).click();
		await expect.poll(() => fetchMock.mock.calls.length).toBe(1);
		const init = fetchMock.mock.calls[0]![1];
		expect(typeof init?.body === "string" && JSON.parse(init.body)).toEqual({
			itemId: "i1",
			kind: "claim",
			units: 2,
		});
	});

	it("shows visitors a sign-in link and the seller nothing to press", async () => {
		const visitor = await render(LiveItemPanel, props({ signedIn: false }));
		await expect
			.element(page.getByRole("link", { name: "Sign in to claim" }))
			.toHaveAttribute("href", "/login?next=/s/sale/i/i1");
		await visitor.unmount();
		await render(LiveItemPanel, props({ isSeller: true }));
		expect(page.getByRole("button", { name: /Claim/ }).elements()).toHaveLength(0);
	});
});
