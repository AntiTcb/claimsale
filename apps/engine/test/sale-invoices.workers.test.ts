import { runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	addAddress,
	addressOf,
	addUser,
	auditOf,
	claim,
	DAY,
	db,
	engine,
	entriesOf,
	entryOf,
	HOUR,
	invoicesOf,
	makeSale,
	rejection,
	setClock,
	stubFor,
	uid,
	value,
	writeBehindEngine,
	type SaleSetup,
} from "./sale-fixtures.ts";

let quiet: ReturnType<typeof vi.spyOn>[] = [];
beforeEach(() => {
	quiet = [vi.spyOn(console, "log").mockImplementation(() => {})];
});
afterEach(() => {
	for (const spy of quiet) spy.mockRestore();
});

const SHIPPING = [
	{ id: "pwe", label: "Stamped envelope", priceCents: 100, tracked: false },
	{ id: "ground", label: "Ground Advantage", priceCents: 550, tracked: true },
];

async function closedSaleWithWinner(
	options: { priceCents?: number; terms?: Record<string, unknown>; backup?: boolean } = {},
) {
	const sale = await makeSale({
		items: [{ priceCents: options.priceCents ?? 1500 }],
		shipping: SHIPPING,
		terms: options.terms ?? {},
		closesAt: Date.now() + 10 * DAY,
	});
	const buyer = await addUser();
	await addAddress(buyer);
	const winner = entryOf(await claim(sale, buyer));
	const backup = options.backup ? await addUser() : undefined;
	const backupEntry = backup ? entryOf(await claim(sale, backup)) : undefined;
	value(await engine.closeSale({ saleId: sale.saleId, sellerId: sale.sellerId }));
	const [invoice] = await invoicesOf(sale.saleId);
	return { sale, buyer, winner, backup, backupEntry, invoiceId: invoice!["id"] as string };
}

const ids = (sale: SaleSetup, invoiceId: string) => ({ saleId: sale.saleId, invoiceId });

/** Two wins on one invoice, marked paid; one is rescinded, then the seller says no money came. */
async function notReceivedAfterRescind(terms: Record<string, unknown>) {
	const sale = await makeSale({
		items: [{ priceCents: 1500 }, { priceCents: 700 }],
		shipping: SHIPPING,
		terms,
		closesAt: Date.now() + 10 * DAY,
	});
	const [buyer, backup] = [await addUser(), await addUser()];
	await addAddress(buyer);
	const lost = entryOf(await claim(sale, buyer));
	const kept = entryOf(await claim(sale, buyer, sale.itemIds[1]));
	const next = entryOf(await claim(sale, backup, sale.itemIds[1]));
	value(await engine.closeSale({ saleId: sale.saleId, sellerId: sale.sellerId }));
	const invoiceId = (await invoicesOf(sale.saleId))[0]!["id"] as string;
	const seller = { ...ids(sale, invoiceId), sellerId: sale.sellerId };
	const sentAt = Date.now();
	await setClock(sale.saleId, sentAt);
	value(await engine.sendInvoice(seller));
	value(
		await engine.markInvoicePaid({
			...ids(sale, invoiceId),
			buyerId: buyer,
			addressId: addressOf(buyer),
			shippingOptionId: "ground",
			paymentRef: null,
		}),
	);
	value(
		await engine.sellerRescind({
			saleId: sale.saleId,
			itemId: sale.itemIds[0]!,
			entryId: lost.id,
			sellerId: sale.sellerId,
			reasonCode: "seller_item_unavailable",
			explanation: "The card was damaged while packing it",
			passToNext: false,
			confirmed: true,
		}),
	);
	const back = value(await engine.invoiceNotReceived(seller));
	expect(back.status).toBe("sent");
	expect(back.lines.map((l) => l.entryId)).toEqual([kept.id]);
	await setClock(sale.saleId, sentAt + 48 * HOUR);
	await runDurableObjectAlarm(stubFor(sale.saleId));
	const statusOfEntry = async (id: string) =>
		(await entriesOf(sale.itemIds[1]!)).find((r) => r["id"] === id)?.["status"];
	return { sale, seller, invoiceId, kept, next, statusOfEntry };
}

describe("invoices", () => {
	it("are sent only after the sale closes [SM-6-send-after-close]", async () => {
		const sale = await makeSale({ shipping: SHIPPING });
		await claim(sale, await addUser());
		const [invoice] = await invoicesOf(sale.saleId);
		const input = { saleId: sale.saleId, invoiceId: invoice!["id"] as string, sellerId: sale.sellerId };
		expect(rejection(await engine.sendInvoice(input))).toBe("sale_not_closed");
		value(await engine.closeSale({ saleId: sale.saleId, sellerId: sale.sellerId }));
		expect(value(await engine.sendInvoice(input)).status).toBe("sent");
	});

	it("auto-send at close sends every draft [SM-6-send-after-close]", async () => {
		const { sale } = await closedSaleWithWinner({ terms: { autoSendAtClose: true } });
		const [invoice] = await invoicesOf(sale.saleId);
		expect(invoice).toMatchObject({ status: "sent", due_at: expect.any(Number) });
	});

	it("a win after the invoice was sent goes on a new draft [SM-6-late-wins-new-invoice]", async () => {
		const sale = await makeSale({ items: [{}, {}], shipping: SHIPPING, terms: { reviewEveryClaim: true } });
		const buyer = await addUser();
		const first = entryOf(await claim(sale, buyer));
		const late = entryOf(await claim(sale, buyer, sale.itemIds[1]));
		value(
			await engine.awardEntry({
				saleId: sale.saleId,
				itemId: sale.itemIds[0]!,
				entryId: first.id,
				sellerId: sale.sellerId,
			}),
		);
		value(await engine.closeSale({ saleId: sale.saleId, sellerId: sale.sellerId }));
		expect(value(await engine.sendAllInvoices({ saleId: sale.saleId, sellerId: sale.sellerId }))).toEqual({
			sent: 1,
		});
		value(
			await engine.awardEntry({
				saleId: sale.saleId,
				itemId: sale.itemIds[1]!,
				entryId: late.id,
				sellerId: sale.sellerId,
			}),
		);
		const invoices = await invoicesOf(sale.saleId);
		expect(invoices.map((i) => [i["status"], i.lines.map((l) => l["entry_id"])])).toEqual([
			["sent", [first.id]],
			["draft", [late.id]],
		]);
	});

	it("go buyer_paid → paid (GMV) → shipped (tracking above the threshold) → completed, fulfilling the win [SM-6-paid-flow] [SM-6-gmv]", async () => {
		const { sale, buyer, winner, invoiceId } = await closedSaleWithWinner({ priceCents: 2500 });
		const seller = { ...ids(sale, invoiceId), sellerId: sale.sellerId };
		value(await engine.sendInvoice(seller));
		// $25 is over the free seller's $20 threshold: the envelope isn't offered.
		expect(
			rejection(
				await engine.markInvoicePaid({
					...ids(sale, invoiceId),
					buyerId: buyer,
					addressId: addressOf(buyer),
					shippingOptionId: "pwe",
					paymentRef: null,
				}),
			),
		).toBe("unknown_shipping_option");
		value(
			await engine.markInvoicePaid({
				...ids(sale, invoiceId),
				buyerId: buyer,
				addressId: addressOf(buyer),
				shippingOptionId: "ground",
				paymentRef: "PP-123",
			}),
		);
		expect(value(await engine.confirmInvoicePaid(seller))).toMatchObject({ status: "paid", gmvCents: 3050 });
		expect(rejection(await engine.shipInvoice({ ...seller, tracking: null }))).toBe("tracking_required");
		value(
			await engine.shipInvoice({
				...seller,
				tracking: { carrier: "USPS", number: "9400100000000000000000" },
			}),
		);
		value(await engine.completeInvoice({ ...ids(sale, invoiceId), buyerId: buyer }));
		const [invoice] = await invoicesOf(sale.saleId);
		expect(invoice).toMatchObject({
			status: "completed",
			gmv_cents: 3050,
			total_cents: 3050,
			shipping_cents: 550,
			payment_ref: "PP-123",
			carrier: "USPS",
			paid_at: expect.any(Number),
			buyer_paid_at: expect.any(Number),
		});
		expect((await entriesOf(sale.itemIds[0]!))[0]).toMatchObject({ id: winner.id, status: "fulfilled" });
	});

	it("the seller discounts an invoice; the buyer pays the new total [SM-6-adjustment] [SM-6-free-shipping]", async () => {
		const sale = await makeSale({
			items: [{ priceCents: 3000 }],
			shipping: [{ ...SHIPPING[1]!, freeOverCents: 3000 }],
			closesAt: Date.now() + 10 * DAY,
		});
		const buyer = await addUser();
		await addAddress(buyer);
		await claim(sale, buyer);
		value(await engine.closeSale({ saleId: sale.saleId, sellerId: sale.sellerId }));
		const invoiceId = (await invoicesOf(sale.saleId))[0]!["id"] as string;
		const seller = { ...ids(sale, invoiceId), sellerId: sale.sellerId };
		const discount = { adjustmentCents: -500, reason: "Bundle" };
		expect(rejection(await engine.adjustInvoice({ ...seller, ...discount, sellerId: buyer }))).toBe(
			"not_allowed",
		);
		expect(value(await engine.adjustInvoice({ ...seller, ...discount }))).toMatchObject({
			adjustmentCents: -500,
			adjustmentReason: "Bundle",
		});
		value(await engine.sendInvoice(seller));
		expect(rejection(await engine.adjustInvoice({ ...seller, adjustmentCents: 0, reason: "" }))).toBe(
			"invalid_adjustment",
		);
		value(
			await engine.markInvoicePaid({
				...ids(sale, invoiceId),
				buyerId: buyer,
				addressId: addressOf(buyer),
				shippingOptionId: "ground",
				paymentRef: null,
			}),
		);
		expect((await invoicesOf(sale.saleId))[0]).toMatchObject({
			adjustment_cents: -500,
			adjustment_reason: "Bundle",
			shipping_cents: 0,
			total_cents: 2500,
		});
		const audit = (await auditOf(sale.saleId)).find((a) => a.action === "invoice_adjusted");
		expect(audit).toMatchObject({
			actor_id: sale.sellerId,
			data: { events: [{ type: "invoice_adjusted", fromCents: 0, toCents: -500 }] },
		});
	});

	it("the seller says the payment didn't arrive: back to sent", async () => {
		const { sale, buyer, invoiceId } = await closedSaleWithWinner();
		const seller = { ...ids(sale, invoiceId), sellerId: sale.sellerId };
		value(await engine.sendInvoice(seller));
		value(
			await engine.markInvoicePaid({
				...ids(sale, invoiceId),
				buyerId: buyer,
				addressId: addressOf(buyer),
				shippingOptionId: "pwe",
				paymentRef: null,
			}),
		);
		expect(value(await engine.invoiceNotReceived(seller)).status).toBe("sent");
		// Only the buyer marks paid, only the seller confirms.
		expect(rejection(await engine.confirmInvoicePaid({ ...ids(sale, invoiceId), sellerId: buyer }))).toBe(
			"not_allowed",
		);
	});

	it("a line rescinded while marked paid is dropped when the payment didn't arrive, so auto-rescind still runs [SM-6-rescind-line] [SM-6-payment-deadline]", async () => {
		const { sale, invoiceId, kept, next, statusOfEntry } = await notReceivedAfterRescind({
			autoRescindOverdue: true,
		});
		expect((await invoicesOf(sale.saleId)).find((i) => i["id"] === invoiceId)).toMatchObject({
			status: "cancelled",
			lines: [],
		});
		expect(await statusOfEntry(kept.id)).toBe("rescinded");
		expect(await statusOfEntry(next.id)).toBe("won");
	});

	it("one-click rescind works after such a payment, and on an invoice that still holds the lost line [SM-6-overdue-rescind] [SM-6-rescind-line]", async () => {
		const { sale, seller, invoiceId, kept, next, statusOfEntry } = await notReceivedAfterRescind({});
		// As left by the version that kept the line.
		const lost = (await entriesOf(sale.itemIds[0]!))[0]!["id"];
		await writeBehindEngine(
			sale.saleId,
			"INSERT INTO invoice_lines (id, invoice_id, entry_id, description, amount_cents, refund_owed, created_at) VALUES (?1, ?2, ?3, 'Card', 1500, 1, 1)",
			uid("line"),
			invoiceId,
			lost,
		);
		expect(value(await engine.rescindOverdueInvoice(seller)).status).toBe("cancelled");
		expect(await statusOfEntry(kept.id)).toBe("rescinded");
		expect(await statusOfEntry(next.id)).toBe("won");
	});

	it("auto-completes 14 days after shipping through the alarm [SM-6-autocomplete]", async () => {
		const { sale, buyer, invoiceId } = await closedSaleWithWinner();
		const seller = { ...ids(sale, invoiceId), sellerId: sale.sellerId };
		value(await engine.sendInvoice(seller));
		value(
			await engine.markInvoicePaid({
				...ids(sale, invoiceId),
				buyerId: buyer,
				addressId: addressOf(buyer),
				shippingOptionId: "pwe",
				paymentRef: null,
			}),
		);
		value(await engine.confirmInvoicePaid(seller));
		const shippedAt = Date.now();
		await setClock(sale.saleId, shippedAt);
		value(await engine.shipInvoice({ ...seller, tracking: null }));
		await setClock(sale.saleId, shippedAt + 14 * DAY);
		await runDurableObjectAlarm(stubFor(sale.saleId));
		expect((await invoicesOf(sale.saleId))[0]).toMatchObject({
			status: "completed",
			completed_at: shippedAt + 14 * DAY,
		});
	});

	it("the payment deadline makes it overdue and auto-rescind passes the item on [SM-6-payment-deadline] [SM-6-rescind-line]", async () => {
		const { sale, buyer, winner, backup, backupEntry, invoiceId } = await closedSaleWithWinner({
			terms: { autoRescindOverdue: true },
			backup: true,
		});
		const sentAt = Date.now();
		await setClock(sale.saleId, sentAt);
		const sent = value(await engine.sendInvoice({ ...ids(sale, invoiceId), sellerId: sale.sellerId }));
		expect(sent.dueAt).toBe(sentAt + 48 * HOUR);
		await setClock(sale.saleId, sentAt + 48 * HOUR);
		await runDurableObjectAlarm(stubFor(sale.saleId));

		const rows = await entriesOf(sale.itemIds[0]!);
		expect(rows.find((r) => r["id"] === winner.id)).toMatchObject({ status: "rescinded" });
		expect(rows.find((r) => r["id"] === backupEntry!.id)).toMatchObject({ status: "won" });
		const rescind = await db
			.prepare("SELECT reason_code, fault, buyer_id FROM rescinds WHERE entry_id = ?1")
			.bind(winner.id)
			.first();
		expect(rescind).toEqual({ reason_code: "buyer_nonpayment", fault: "buyer", buyer_id: buyer });
		// The overdue invoice lost its only line; the promoted backup has a new draft.
		const invoices = await invoicesOf(sale.saleId);
		expect(invoices.map((i) => [i["buyer_id"], i["status"], i.lines.length])).toEqual([
			[buyer, "cancelled", 0],
			[backup, "draft", 1],
		]);
	});

	it("with auto-send on too, each promoted buyer is invoiced at once until the queue runs out; other drafts wait [SM-6-promoted-auto-send]", async () => {
		const sale = await makeSale({
			items: [{}, {}],
			shipping: SHIPPING,
			terms: { autoRescindOverdue: true, autoSendAtClose: true, reviewEveryClaim: true },
			closesAt: Date.now() + 10 * DAY,
		});
		const [first, second, third, late] = [await addUser(), await addUser(), await addUser(), await addUser()];
		const [wins] = [entryOf(await claim(sale, first)), await claim(sale, second), await claim(sale, third)];
		const lateWin = entryOf(await claim(sale, late, sale.itemIds[1]));
		const award = (itemId: string, entryId: string) =>
			engine.awardEntry({ saleId: sale.saleId, itemId, entryId, sellerId: sale.sellerId });
		value(await award(sale.itemIds[0]!, wins.id));
		const at = Date.now();
		await setClock(sale.saleId, at);
		value(await engine.closeSale({ saleId: sale.saleId, sellerId: sale.sellerId }));
		// Decided after the close: a draft that the promotions below must leave to the seller.
		value(await award(sale.itemIds[1]!, lateWin.id));
		const summary = async () =>
			new Map(
				(await invoicesOf(sale.saleId)).map((i) => [
					i["buyer_id"],
					i["status"] === "sent" ? i["due_at"] : i["status"],
				]),
			);

		await setClock(sale.saleId, at + 48 * HOUR);
		await runDurableObjectAlarm(stubFor(sale.saleId));
		expect(await summary()).toEqual(
			new Map<unknown, unknown>([
				[first, "cancelled"],
				[late, "draft"],
				[second, at + 96 * HOUR],
			]),
		);

		await setClock(sale.saleId, at + 96 * HOUR);
		await runDurableObjectAlarm(stubFor(sale.saleId));
		expect((await summary()).get(second)).toBe("cancelled");
		expect((await summary()).get(third)).toBe(at + 144 * HOUR);

		await setClock(sale.saleId, at + 144 * HOUR);
		await runDurableObjectAlarm(stubFor(sale.saleId));
		expect((await summary()).get(third)).toBe("cancelled");
		expect((await summary()).get(late)).toBe("draft");
		expect((await entriesOf(sale.itemIds[0]!)).map((e) => e["status"])).toEqual([
			"rescinded",
			"rescinded",
			"rescinded",
		]);
	});

	it("without auto-rescind, overdue only flags the invoice [SM-6-payment-deadline]", async () => {
		const { sale, winner, invoiceId } = await closedSaleWithWinner({ backup: true });
		const sentAt = Date.now();
		await setClock(sale.saleId, sentAt);
		value(await engine.sendInvoice({ ...ids(sale, invoiceId), sellerId: sale.sellerId }));
		await setClock(sale.saleId, sentAt + 48 * HOUR);
		await runDurableObjectAlarm(stubFor(sale.saleId));
		expect((await invoicesOf(sale.saleId))[0]).toMatchObject({ status: "overdue" });
		expect((await entriesOf(sale.itemIds[0]!)).find((r) => r["id"] === winner.id)).toMatchObject({
			status: "won",
		});
	});

	it("a rescind after the buyer paid needs confirmation and keeps the line as refund owed [SM-4.3.1-refund-owed] [SM-6-rescind-line]", async () => {
		const { sale, buyer, winner, invoiceId } = await closedSaleWithWinner();
		value(await engine.sendInvoice({ ...ids(sale, invoiceId), sellerId: sale.sellerId }));
		value(
			await engine.markInvoicePaid({
				...ids(sale, invoiceId),
				buyerId: buyer,
				addressId: addressOf(buyer),
				shippingOptionId: "pwe",
				paymentRef: null,
			}),
		);
		const base = {
			saleId: sale.saleId,
			itemId: sale.itemIds[0]!,
			entryId: winner.id,
			sellerId: sale.sellerId,
			reasonCode: "seller_item_unavailable" as const,
			explanation: "The card was damaged while packing it",
			passToNext: false,
		};
		expect(rejection(await engine.sellerRescind({ ...base, confirmed: false }))).toBe(
			"confirmation_required",
		);
		value(await engine.sellerRescind({ ...base, confirmed: true }));
		const [invoice] = await invoicesOf(sale.saleId);
		expect(invoice).toMatchObject({ status: "buyer_paid" });
		expect(invoice!.lines).toEqual([expect.objectContaining({ entry_id: winner.id, refund_owed: 1 })]);
		expect(
			await db.prepare("SELECT refund_owed, fault FROM rescinds WHERE entry_id = ?1").bind(winner.id).first(),
		).toEqual({
			refund_owed: 1,
			fault: "seller",
		});
	});

	it("backups are lost once every unit is paid [SM-4.5-backups-lost]", async () => {
		const { sale, buyer, backupEntry, invoiceId } = await closedSaleWithWinner({ backup: true });
		const seller = { ...ids(sale, invoiceId), sellerId: sale.sellerId };
		value(await engine.sendInvoice(seller));
		value(
			await engine.markInvoicePaid({
				...ids(sale, invoiceId),
				buyerId: buyer,
				addressId: addressOf(buyer),
				shippingOptionId: "pwe",
				paymentRef: null,
			}),
		);
		expect((await entriesOf(sale.itemIds[0]!)).find((r) => r["id"] === backupEntry!.id)).toMatchObject({
			status: "open",
		});
		value(await engine.confirmInvoicePaid(seller));
		expect((await entriesOf(sale.itemIds[0]!)).find((r) => r["id"] === backupEntry!.id)).toMatchObject({
			status: "lost",
			ended_reason: "units_paid",
		});
	});

	it("a take-back can't be requested once the invoice is marked paid [SM-5-takeback-request]", async () => {
		const { sale, buyer, winner, invoiceId } = await closedSaleWithWinner();
		value(await engine.sendInvoice({ ...ids(sale, invoiceId), sellerId: sale.sellerId }));
		value(
			await engine.markInvoicePaid({
				...ids(sale, invoiceId),
				buyerId: buyer,
				addressId: addressOf(buyer),
				shippingOptionId: "pwe",
				paymentRef: null,
			}),
		);
		expect(
			rejection(
				await engine.requestTakeback({
					saleId: sale.saleId,
					itemId: sale.itemIds[0]!,
					entryId: winner.id,
					buyerId: buyer,
				}),
			),
		).toBe("invoice_paid");
	});

	it("an unknown invoice is not found", async () => {
		const sale = await makeSale();
		expect(
			rejection(
				await engine.sendInvoice({ saleId: sale.saleId, invoiceId: uid("inv"), sellerId: sale.sellerId }),
			),
		).toBe("not_found");
	});
});
