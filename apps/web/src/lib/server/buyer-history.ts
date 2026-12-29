import { fromStored, recordEffects, type BuyerMark, type Millis } from "@claimsale/core";
import { and, desc, eq, inList, isNotNull, sql, type Db } from "@claimsale/db";
import { entries, invoices, items, rescinds, sales, takebackRequests } from "@claimsale/db/schema";
import type { BuyerHistory, HistoryEvent, HistoryEventKind } from "#lib/buyer-history.ts";

/**
 * What a buyer did in one seller's own sales (PLAN §4 Phase 2: "flake history visible only
 * to that seller"). Every query is keyed by the seller, so it never shows another seller's
 * dealings; the marketplace-wide counts are `buyerSummaries` (REP-buyer-record).
 *
 * @spec REP-seller-history — only this seller's sales; only final rescinds count, by their
 * resolved fault.
 */

const MARK_KIND: Readonly<Record<BuyerMark, HistoryEventKind>> = {
	non_pay: "non_pay",
	payment_reversed: "payment_reversed",
	takeback: "takeback",
	violation: "violation",
};

/** By buyer ID; a buyer with no history in this seller's sales is left out. */
export async function sellerBuyerHistory(
	db: Db,
	sellerId: string,
	buyerIds: readonly string[],
): Promise<Record<string, BuyerHistory>> {
	const ids = [...new Set(buyerIds)];
	if (ids.length === 0) return {};
	const where = { itemTitle: items.title, saleTitle: sales.title };
	const [completed, rescindRows, takebacks, proRescinds] = await Promise.all([
		db
			.select({ buyerId: invoices.buyerId, n: sql<number>`count(*)` })
			.from(invoices)
			.where(
				and(eq(invoices.sellerId, sellerId), inList(invoices.buyerId, ids), eq(invoices.status, "completed")),
			)
			.groupBy(invoices.buyerId)
			.all(),
		db
			.select({ rescind: rescinds, ...where })
			.from(rescinds)
			.innerJoin(entries, eq(entries.id, rescinds.entryId))
			.innerJoin(items, eq(items.id, entries.itemId))
			.innerJoin(sales, eq(sales.id, items.saleId))
			.where(and(eq(rescinds.sellerId, sellerId), inList(rescinds.buyerId, ids)))
			.all(),
		db
			.select({
				buyerId: takebackRequests.buyerId,
				at: sql<Millis>`coalesce(${takebackRequests.decidedAt}, ${takebackRequests.createdAt})`,
				...where,
			})
			.from(takebackRequests)
			.innerJoin(entries, eq(entries.id, takebackRequests.entryId))
			.innerJoin(items, eq(items.id, entries.itemId))
			.innerJoin(sales, eq(sales.id, items.saleId))
			.where(
				and(
					eq(sales.sellerId, sellerId),
					inList(takebackRequests.buyerId, ids),
					eq(takebackRequests.status, "approved"),
				),
			)
			.all(),
		db
			.select({ buyerId: entries.userId, at: entries.endedAt, ...where })
			.from(entries)
			.innerJoin(items, eq(items.id, entries.itemId))
			.innerJoin(sales, eq(sales.id, items.saleId))
			.where(
				and(
					eq(sales.sellerId, sellerId),
					inList(entries.userId, ids),
					eq(entries.endedReason, "buyer_rescind"),
					isNotNull(entries.endedAt),
				),
			)
			.orderBy(desc(entries.endedAt))
			.all(),
	]);
	const events = new Map<string, HistoryEvent[]>();
	const add = (buyerId: string, event: HistoryEvent) =>
		events.set(buyerId, [...(events.get(buyerId) ?? []), event]);
	for (const { rescind: row, itemTitle, saleTitle } of rescindRows) {
		const rescind = fromStored(row);
		const mark = rescind ? recordEffects(rescind).buyer : null;
		if (mark !== null) add(row.buyerId, { kind: MARK_KIND[mark], itemTitle, saleTitle, at: row.createdAt });
	}
	for (const { buyerId, ...event } of takebacks) add(buyerId, { kind: "takeback", ...event });
	for (const { buyerId, at, ...event } of proRescinds)
		add(buyerId, { kind: "pro_rescind", ...event, at: at ?? 0 });

	const out: Record<string, BuyerHistory> = {};
	for (const id of ids) {
		const done = completed.find((c) => c.buyerId === id)?.n ?? 0;
		const list = events.get(id) ?? [];
		if (done === 0 && list.length === 0) continue;
		out[id] = { completed: done, events: list.toSorted((a, b) => b.at - a.at) };
	}
	return out;
}
