import { attributeFields, formatAttribute, type ItemKind } from "../attributes.ts";
import type { Millis } from "../common.ts";
import { gameBySlug } from "../games.ts";
import type { InvoiceStatus } from "../invoice.ts";
import type { Cents } from "../money.ts";
import { escapeFormula, formatCentsPlain } from "./cells.ts";
import { CORE_COLUMNS, EXPORT_ONLY_COLUMNS } from "./columns.ts";
import type { ExistingItem } from "./import.ts";

/**
 * Export row builders (PLAN §3c.2). Each returns a table of formula-escaped strings
 * (header row first) that `encodeCsv` or an XLSX writer turns into a file.
 */

export interface Table {
	readonly headers: readonly string[];
	readonly rows: readonly (readonly string[])[];
}

/** Only our own amounts look like this; "-5.00" can't run anything in a spreadsheet. */
const NEGATIVE_AMOUNT = /^-\d+\.\d{2}$/;

const escapeTable = (headers: readonly string[], rows: readonly (readonly string[])[]): Table => ({
	headers,
	rows: rows.map((row) => row.map((cell) => (NEGATIVE_AMOUNT.test(cell) ? cell : escapeFormula(cell)))),
});

const money = (cents: Cents | null) => (cents === null ? "" : formatCentsPlain(cents));
/** A discount is negative; a number needs no formula escaping, so it stays one in a spreadsheet. */
const signedMoney = (cents: number) => `${cents < 0 ? "-" : ""}${formatCentsPlain(Math.abs(cents))}`;
const date = (at: Millis | null) => (at === null ? "" : new Date(at).toISOString());

// ---------------------------------------------------------------------------
// Sale items

export interface ExportItem extends ExistingItem {
	readonly status: string;
	readonly winnerHandle: string | null;
	readonly finalPriceCents: Cents | null;
}

/** Attribute columns for a set of items: each item's fields in schema order, deduplicated. */
function attributeColumns(
	items: readonly { readonly kind: ItemKind; readonly game: string | null }[],
): string[] {
	const keys = new Set<string>();
	for (const item of items) {
		const game = item.game === null ? null : (gameBySlug(item.game) ?? null);
		if (game === null && item.kind !== "accessory") continue;
		for (const spec of attributeFields(item.kind, game)) keys.add(spec.key);
	}
	return [...keys];
}

/**
 * The sale items export. It uses the import template's columns plus `item_id`,
 * status, winner handle and final price, so it can be re-imported unchanged.
 * Market prices are never part of it (D64).
 *
 * @spec IO-export-roundtrip — re-importing an unchanged export plans no changes.
 */
export function itemsExport(items: readonly ExportItem[]): Table {
	const attributes = attributeColumns(items);
	const headers = [...EXPORT_ONLY_COLUMNS, ...CORE_COLUMNS.map((c) => c.header), ...attributes];
	const rows = items.map((item) => {
		const core: Record<string, string> = {
			item_id: item.id,
			status: item.status,
			winner_handle: item.winnerHandle ?? "",
			final_price: money(item.finalPriceCents),
			sku: item.sku ?? "",
			game: item.game ?? "",
			kind: item.kind,
			title: item.title,
			description: item.description,
			price: money(item.priceCents),
			quantity: String(item.quantity),
			offers: item.offers,
			min_offer: money(item.minOfferCents),
			shipping_override: money(item.shippingOverrideCents),
			photos: "",
		};
		return headers.map((header) => core[header] ?? formatAttribute(item.attributes[header]));
	});
	return escapeTable(headers, rows);
}

// ---------------------------------------------------------------------------
// Orders and shipping (buyer data: IO-export-privacy)

export interface ShippingAddress {
	readonly name: string;
	readonly line1: string;
	readonly line2: string | null;
	readonly city: string;
	readonly region: string;
	readonly postalCode: string;
	readonly country: string;
}

/**
 * The buyer as the database knows them. Email and phone are here on purpose: the
 * export builders receive whole records and must project them away.
 */
export interface BuyerRecord {
	readonly id: string;
	readonly handle: string;
	readonly displayName: string;
	readonly email?: string | null;
	readonly phone?: string | null;
}

export interface OrderLine {
	readonly title: string;
	readonly sku: string | null;
	readonly amountCents: Cents;
	/** Taken back after payment (SM-6-rescind-line): no longer a won item. */
	readonly refundOwed: boolean;
}

export interface OrderSource {
	readonly invoiceNumber: string;
	readonly status: InvoiceStatus;
	readonly buyer: BuyerRecord;
	/** The address snapshot taken at payment; null before the buyer pays. */
	readonly shippingAddress: ShippingAddress | null;
	readonly lines: readonly OrderLine[];
	readonly shippingOptionLabel: string | null;
	readonly shippingCents: Cents;
	readonly adjustmentCents: number;
	readonly paidAt: Millis | null;
	readonly shippedAt: Millis | null;
	readonly tracking: { readonly carrier: string; readonly number: string } | null;
}

/** The orders export columns. There is deliberately no email or phone column. */
export const ORDER_COLUMNS = [
	"invoice_number",
	"buyer_handle",
	"buyer_display_name",
	"ship_name",
	"ship_line1",
	"ship_line2",
	"ship_city",
	"ship_region",
	"ship_postal_code",
	"ship_country",
	"item",
	"sku",
	"price",
	"shipping_option",
	"shipping",
	"adjustment",
	"invoice_total",
	"status",
	"paid_at",
	"shipped_at",
	"carrier",
	"tracking_number",
] as const;

const wonLines = (order: OrderSource) => order.lines.filter((line) => !line.refundOwed);

const orderTotal = (order: OrderSource) =>
	Math.max(
		0,
		wonLines(order).reduce((sum, line) => sum + line.amountCents, 0) +
			order.shippingCents +
			order.adjustmentCents,
	);

const exportable = (order: OrderSource) => order.status !== "cancelled" && wonLines(order).length > 0;

function addressCells(address: ShippingAddress | null): string[] {
	if (address === null) return ["", "", "", "", "", "", ""];
	return [
		address.name,
		address.line1,
		address.line2 ?? "",
		address.city,
		address.region,
		address.postalCode,
		address.country,
	];
}

/**
 * The orders / buyers export: one row per won invoice line.
 *
 * @spec IO-export-privacy
 *
 * Buyer data is limited to the handle, display name and shipping address. Fields are
 * picked one by one (never spread), so an email or phone on the buyer record can't
 * reach the file. Cancelled invoices and refund-owed lines aren't won items and are
 * left out.
 */
export function ordersExport(orders: readonly OrderSource[]): Table {
	const rows: string[][] = [];
	for (const order of orders.filter(exportable)) {
		for (const line of wonLines(order)) {
			rows.push([
				order.invoiceNumber,
				order.buyer.handle,
				order.buyer.displayName,
				...addressCells(order.shippingAddress),
				line.title,
				line.sku ?? "",
				money(line.amountCents),
				order.shippingOptionLabel ?? "",
				money(order.shippingCents),
				signedMoney(order.adjustmentCents),
				money(orderTotal(order)),
				order.status,
				date(order.paidAt),
				date(order.shippedAt),
				order.tracking?.carrier ?? "",
				order.tracking?.number ?? "",
			]);
		}
	}
	return escapeTable(ORDER_COLUMNS, rows);
}

/** Orders ready for a label: paid, not shipped, with an address. */
const readyToShip = (order: OrderSource) =>
	exportable(order) && order.status === "paid" && order.shippingAddress !== null;

const itemSummary = (order: OrderSource) =>
	wonLines(order)
		.map((line) => line.title)
		.join("; ");

/**
 * Pirate Ship's spreadsheet import layout, one row per shipment. "Order ID" is the
 * invoice number, which Pirate Ship echoes back for the tracking re-import.
 * TODO verify: header names against Pirate Ship's current import template.
 *
 * @spec IO-export-privacy
 */
export function pirateShipExport(orders: readonly OrderSource[]): Table {
	const headers = [
		"Order ID",
		"Name",
		"Company",
		"Address",
		"Address Line 2",
		"City",
		"State",
		"Zipcode",
		"Country",
		"Description",
	];
	const rows = orders.filter(readyToShip).map((order) => {
		const a = order.shippingAddress!;
		return [
			order.invoiceNumber,
			a.name,
			"",
			a.line1,
			a.line2 ?? "",
			a.city,
			a.region,
			a.postalCode,
			a.country,
			itemSummary(order),
		];
	});
	return escapeTable(headers, rows);
}

/**
 * The generic shipping layout for other label tools.
 *
 * @spec IO-export-privacy
 */
export function genericShippingExport(orders: readonly OrderSource[]): Table {
	const headers = [
		"order_reference",
		"name",
		"address_line1",
		"address_line2",
		"city",
		"region",
		"postal_code",
		"country",
		"item_count",
		"items",
		"shipping_option",
	];
	const rows = orders.filter(readyToShip).map((order) => {
		const a = order.shippingAddress!;
		return [
			order.invoiceNumber,
			a.name,
			a.line1,
			a.line2 ?? "",
			a.city,
			a.region,
			a.postalCode,
			a.country,
			String(wonLines(order).length),
			itemSummary(order),
			order.shippingOptionLabel ?? "",
		];
	});
	return escapeTable(headers, rows);
}

/** The table as rows for `encodeCsv`. */
export const tableRows = (table: Table): (readonly string[])[] => [table.headers, ...table.rows];

// ---------------------------------------------------------------------------
// Export jobs (generated on a queue, kept in R2 for 24h)

/** The exports a seller can request for one sale (PLAN §3c.2). */
export const EXPORT_KINDS = ["items", "orders", "pirate_ship", "shipping_generic"] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];

export const EXPORT_KIND_LABELS: Readonly<Record<ExportKind, string>> = {
	items: "Sale items",
	orders: "Orders / buyers",
	pirate_ship: "Pirate Ship labels",
	shipping_generic: "Shipping labels (generic)",
};

/** The file types an export comes in: the shipping layouts are for label tools, which read CSV. */
export const EXPORT_FORMATS = ["csv", "xlsx"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const isExportFormat = (value: string): value is ExportFormat =>
	(EXPORT_FORMATS as readonly string[]).includes(value);

/** @spec IO-export-formats — items and orders come as CSV or XLSX, shipping presets only as CSV. */
export const exportFormatAllowed = (kind: ExportKind, format: ExportFormat): boolean =>
	format === "csv" || kind === "items" || kind === "orders";

export const isExportKind = (value: string): value is ExportKind =>
	(EXPORT_KINDS as readonly string[]).includes(value);

/** How long a finished export can be downloaded. */
export const EXPORT_LINK_TTL: Millis = 24 * 60 * 60 * 1000;

/** When a job finished at `finishedAt` stops being downloadable. */
export const exportExpiresAt = (finishedAt: Millis): Millis => finishedAt + EXPORT_LINK_TTL;

export interface ExportJobState {
	readonly status: string;
	readonly expiresAt: Millis | null;
}

/**
 * Whether an export's download link still works.
 *
 * @spec IO-export-expiry — a finished export can be downloaded for 24h, then never again.
 */
export function exportDownloadable(job: ExportJobState, now: Millis): boolean {
	return job.status === "done" && job.expiresAt !== null && now < job.expiresAt;
}

/** `claimsale-account-2026-11-17.zip` */
export const accountExportFileName = (at: Millis): string =>
	`claimsale-account-${new Date(at).toISOString().slice(0, 10)}.zip`;

/** `claimsale-orders-weekend-ygo-2026-11-17.csv` */
export function exportFileName(
	kind: ExportKind,
	saleSlug: string,
	at: Millis,
	format: ExportFormat = "csv",
): string {
	const day = new Date(at).toISOString().slice(0, 10);
	const slug = saleSlug.replace(/[^a-z0-9-]+/gi, "-").slice(0, 60);
	return `claimsale-${kind.replace("_", "-")}-${slug}-${day}.${format}`;
}

/** The table for an export kind (items exports are built from items, the rest from orders). */
export function shippingExport(
	kind: "pirate_ship" | "shipping_generic",
	orders: readonly OrderSource[],
): Table {
	return kind === "pirate_ship" ? pirateShipExport(orders) : genericShippingExport(orders);
}
