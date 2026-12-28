import {
	canUseVisibility,
	FREE_ITEM_CAP,
	ok,
	photoCap,
	reject,
	type Millis,
	type Rejection,
	type Result,
} from "@claimsale/core";
import { and, eq, getTableColumns, ne, sql, type Db, type SQL, type SQLiteTable } from "@claimsale/db";
import { itemAttributes, itemImages, items, saleAccess, saleAllowlist, sales } from "@claimsale/db/schema";
import { uuidv7 } from "uuidv7";
import { sellerWindow } from "./decision-window.ts";
import { findSellerSale, newSlug, type SaleRow, type Seller } from "./sales.ts";

/**
 * Selling again from an earlier sale (PLAN §4 Phase 2, STATE_MACHINES §4.5): duplicate a
 * whole sale, or relist only what didn't sell. Both make a new draft with copies of the
 * items and their approved photos; nothing about the first sale changes.
 *
 * @spec SM-4.5-relist
 * @spec IMG-own-reuse — each photo goes to the copy of its own item, in another sale.
 */

export type CopyScope = "all" | "unsold";

export type RelistRejection = Rejection<"not_found" | "nothing_to_copy" | "not_closed" | "item_cap_reached">;

interface Mapping {
	/** The original's ID and the copy's. */
	readonly f: string;
	readonly t: string;
}

const OPEN_ENTRY = sql`EXISTS (SELECT 1 FROM entries e WHERE e.item_id = ${items.id} AND e.status IN ('open', 'countered'))`;

/**
 * What a copy of the sale would hold. `unsold`: items with units nobody won and no claim or
 * offer still waiting (the seller, or a buyer, may yet decide those). Withdrawn items are
 * never copied.
 */
function copyFilter(saleId: string, scope: CopyScope) {
	return and(
		eq(items.saleId, saleId),
		ne(items.state, "withdrawn"),
		scope === "unsold" ? sql`${items.quantity} > ${items.unitsWon} AND NOT ${OPEN_ENTRY}` : undefined,
	);
}

/** How many items "Relist unsold" would copy; 0 unless the sale has closed. */
export async function countUnsold(db: Db, sale: Pick<SaleRow, "id" | "status">): Promise<number> {
	if (sale.status !== "closed" && sale.status !== "archived") return 0;
	const row = await db
		.select({ n: sql<number>`count(*)` })
		.from(items)
		.where(copyFilter(sale.id, "unsold"))
		.get();
	return row?.n ?? 0;
}

/** Settings a free seller can't have fall back, as the terms form and publishing would insist. */
function copiedTerms(sale: SaleRow, seller: Seller, windowCapHours: number): Record<string, unknown> {
	const terms = { ...sale.terms };
	if (seller.tier !== "pro") {
		if (terms["paymentDeadlineHours"] === 24) terms["paymentDeadlineHours"] = 48;
		terms["decisionWindowHours"] = null;
	} else if (typeof terms["decisionWindowHours"] === "number")
		terms["decisionWindowHours"] = Math.min(terms["decisionWindowHours"], windowCapHours);
	return terms;
}

/**
 * Copies rows of a table as they are (`src`), except the columns given. Each row of `src` is
 * paired by `on` with an entry `m` of the ID map. Copying by the schema's own columns means a
 * column added later is carried over too.
 */
function copyRows<T extends SQLiteTable>(
	db: Db,
	table: T,
	map: string,
	on: SQL,
	changed: { readonly [K in keyof T["_"]["columns"]]?: SQL },
) {
	const columns = Object.entries(getTableColumns(table)).map(
		([key, column]) => changed[key] ?? sql`src.${sql.identifier(column.name)}`,
	);
	return db
		.insert(table)
		.select(sql`SELECT ${sql.join(columns, sql`, `)} FROM json_each(${map}) m JOIN ${table} src ON ${on}`);
}

/**
 * Creates the new draft. Photos start `pending`; the caller asks the engine to copy the files
 * (`requestPhotoCopies`), which approves each one with its original's verdict.
 */
export async function copySale(
	db: Db,
	seller: Seller,
	saleId: string,
	scope: CopyScope,
	now: Millis,
): Promise<Result<{ saleId: string; items: number; photos: number }, RelistRejection>> {
	const sale = await findSellerSale(db, seller.id, saleId);
	if (!sale) return reject("not_found", "No such sale");
	if (scope === "unsold" && sale.status !== "closed" && sale.status !== "archived")
		return reject("not_closed", "Relist unsold items after the sale closes");
	const originals = await db
		.select({ id: items.id })
		.from(items)
		.where(copyFilter(sale.id, scope))
		.orderBy(items.sortOrder, items.id)
		.all();
	if (originals.length === 0)
		return reject("nothing_to_copy", scope === "unsold" ? "Every item sold" : "This sale has no items");
	if (seller.tier !== "pro" && originals.length > FREE_ITEM_CAP)
		return reject(
			"item_cap_reached",
			`Free sales can have up to ${FREE_ITEM_CAP} items, and this would have ${originals.length}`,
		);
	const itemMap: Mapping[] = originals.map((row) => ({ f: row.id, t: uuidv7() }));
	const photos = await db
		.select({ id: itemImages.id, itemId: itemImages.itemId, r2Key: itemImages.r2Key })
		.from(itemImages)
		.innerJoin(items, eq(items.id, itemImages.itemId))
		.where(and(copyFilter(sale.id, scope), eq(itemImages.status, "approved")))
		.orderBy(itemImages.sortOrder, itemImages.id)
		.all();
	const newId = uuidv7();
	const newItem = new Map(itemMap.map((m) => [m.f, m.t]));
	const perItem = new Map<string, number>();
	const photoMap: Array<Mapping & { item: string; key: string }> = [];
	for (const photo of photos) {
		const item = newItem.get(photo.itemId ?? "");
		if (!item) continue;
		const taken = perItem.get(item) ?? 0;
		// SM-2-photo-cap: a seller who left Pro keeps the first ones.
		if (taken >= photoCap(seller.tier)) continue;
		perItem.set(item, taken + 1);
		const id = uuidv7();
		photoMap.push({
			f: photo.id,
			t: id,
			item,
			key: `sales/${newId}/items/${item}/${id}.${photo.r2Key.split(".").at(-1)}`,
		});
	}
	const visibility = canUseVisibility(seller.tier, sale.visibility).ok ? sale.visibility : "unlisted";
	const window = await sellerWindow(db, seller.id);
	const units = scope === "unsold" ? sql`src.quantity - src.units_won` : sql`src.quantity`;
	const map = JSON.stringify(itemMap);
	const saleMap = JSON.stringify([{ f: sale.id, t: newId }]);
	// One statement per table, whatever the number of items: the ID maps are one JSON parameter each.
	await db.batch([
		db.insert(sales).values({
			id: newId,
			sellerId: seller.id,
			slug: newSlug(sale.title),
			title: sale.title,
			descriptionMd: sale.descriptionMd,
			visibility,
			status: "draft",
			currency: sale.currency,
			rules: sale.rules,
			shipping: sale.shipping,
			terms: copiedTerms(sale, seller, window.capHours),
			termsMd: sale.termsMd,
			// DISCORD-per-sale: a copy posts like its original did.
			discordPosts: sale.discordPosts,
			createdAt: now,
			updatedAt: now,
		}),
		copyRows(db, items, map, sql`src.id = m.value->>'f'`, {
			id: sql`m.value->>'t'`,
			saleId: sql`${newId}`,
			quantity: units,
			perBuyerLimit: sql`min(src.per_buyer_limit, ${units})`,
			...(seller.tier !== "pro" && {
				offersMode: sql`CASE src.offers_mode WHEN 'on_min' THEN 'on' ELSE src.offers_mode END`,
				minOfferCents: sql`NULL`,
			}),
			state: sql`'available'`,
			withdrawnAt: sql`NULL`,
			decisionDeadline: sql`NULL`,
			offersLapseAt: sql`NULL`,
			unitsWon: sql`0`,
			version: sql`0`,
			createdAt: sql`${now}`,
			updatedAt: sql`${now}`,
		}),
		copyRows(db, itemAttributes, map, sql`src.item_id = m.value->>'f'`, { itemId: sql`m.value->>'t'` }),
		copyRows(db, itemImages, JSON.stringify(photoMap), sql`src.id = m.value->>'f'`, {
			id: sql`m.value->>'t'`,
			saleId: sql`${newId}`,
			itemId: sql`m.value->>'item'`,
			r2Key: sql`m.value->>'key'`,
			status: sql`'pending'`,
			copiedFromImageId: sql`src.id`,
			matchImageId: sql`NULL`,
			matchDistance: sql`NULL`,
			verifiedAt: sql`NULL`,
			createdAt: sql`${now}`,
		}),
		// A private copy keeps its password and invite list; nobody is invited until it is published.
		...(visibility === "private"
			? [
					copyRows(db, saleAccess, saleMap, sql`src.sale_id = m.value->>'f'`, {
						saleId: sql`${newId}`,
						updatedAt: sql`${now}`,
					}),
					copyRows(db, saleAllowlist, saleMap, sql`src.sale_id = m.value->>'f'`, {
						saleId: sql`${newId}`,
						invitedAt: sql`NULL`,
						createdAt: sql`${now}`,
					}),
				]
			: []),
	]);
	return ok({ saleId: newId, items: itemMap.length, photos: photoMap.length });
}
