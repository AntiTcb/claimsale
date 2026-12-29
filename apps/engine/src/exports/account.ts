import type { Millis } from "@claimsale/core";
import { strToU8, zipSync } from "fflate";
import { rowsOf } from "../sale/rows.ts";
import { parseJson } from "../sale/settings.ts";

/**
 * The account export (PLAN §3c.2): a ZIP of JSON files with the user's sales, items, entries,
 * invoices, messages and feedback, both as a seller and as a buyer.
 *
 * Columns are named one by one. Other people appear by handle, and a buyer of the user's also by
 * display name and the address they gave for that invoice; never by email, phone or internal ID.
 * Other claimants' notes, and the seller's hidden minimum offer on items the user only claimed,
 * are left out.
 *
 * @spec IO-export-account
 * @spec IO-export-privacy
 */

type Row = Record<string, unknown>;

/** Rows read per query; a big account is read in pages to stay under D1's response limit. */
const PAGE = 1000;

/** JSON columns, parsed so the file holds structures instead of strings of JSON. */
const JSON_COLUMNS = new Set(["rules", "shipping", "terms", "attributes", "shipping_address"]);
const FLAG_COLUMNS = new Set(["refund_owed"]);

const FILES: ReadonlyArray<{ readonly name: string; readonly sql: string }> = [
	{
		name: "profile",
		sql: "SELECT u.id, u.handle, u.display_name, u.email, u.created_at FROM users u WHERE u.id = ?1 ORDER BY u.id",
	},
	{
		name: "sales",
		sql: `SELECT s.id, s.slug, s.title, s.description_md, s.visibility, s.status, s.currency, s.live_at, s.closes_at,
				s.published_at, s.rules, s.shipping, s.terms, s.terms_md, s.created_at, s.updated_at
			FROM sales s WHERE s.seller_id = ?1 ORDER BY s.id`,
	},
	{
		name: "items",
		sql: `SELECT it.id, it.sale_id, it.sort_order, it.game_id, it.kind, it.title, it.description_md, it.sku,
				it.condition, it.finish, it.language, it.grader, it.grade, it.cert_number, it.attributes,
				it.price_cents, it.quantity, it.per_buyer_limit, it.offers_mode, it.min_offer_cents,
				it.shipping_override_cents, it.state, it.units_won, it.withdrawn_at, it.created_at
			FROM items it JOIN sales s ON s.id = it.sale_id WHERE s.seller_id = ?1 ORDER BY it.id`,
	},
	{
		name: "entries_received",
		sql: `SELECT e.id, e.item_id, it.sale_id, u.handle AS buyer_handle, e.kind, e.amount_cents, e.status,
				e.counter_cents, e.won_at, e.ended_at, e.ended_reason, e.created_at
			FROM entries e JOIN items it ON it.id = e.item_id JOIN sales s ON s.id = it.sale_id
				JOIN users u ON u.id = e.user_id
			WHERE s.seller_id = ?1 ORDER BY e.id`,
	},
	{
		name: "entries_made",
		sql: `SELECT e.id, e.item_id, it.title AS item_title, it.sale_id, s.title AS sale_title,
				u.handle AS seller_handle, e.kind, e.amount_cents, e.note, e.status, e.counter_cents, e.won_at,
				e.ended_at, e.ended_reason, e.created_at
			FROM entries e JOIN items it ON it.id = e.item_id JOIN sales s ON s.id = it.sale_id
				JOIN users u ON u.id = s.seller_id
			WHERE e.user_id = ?1 ORDER BY e.id`,
	},
	{
		name: "invoices",
		sql: `SELECT i.id, i.sale_id, i.invoice_number, CASE WHEN i.seller_id = ?1 THEN 'seller' ELSE 'buyer' END AS role,
				sl.handle AS seller_handle, b.handle AS buyer_handle, b.display_name AS buyer_display_name, i.status,
				i.currency, i.subtotal_cents, i.shipping_cents, i.adjustment_cents, i.adjustment_reason, i.total_cents,
				i.shipping_option_label, i.shipping_address, i.payment_ref, i.carrier, i.tracking_number, i.sent_at,
				i.due_at, i.buyer_paid_at, i.paid_at, i.shipped_at, i.completed_at, i.created_at
			FROM invoices i JOIN users b ON b.id = i.buyer_id JOIN users sl ON sl.id = i.seller_id
			WHERE i.seller_id = ?1 OR i.buyer_id = ?1 ORDER BY i.id`,
	},
	{
		name: "invoice_lines",
		sql: `SELECT l.id, l.invoice_id, l.entry_id, l.description, l.amount_cents, l.refund_owed, l.created_at
			FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
			WHERE i.seller_id = ?1 OR i.buyer_id = ?1 ORDER BY l.id`,
	},
	{
		name: "messages",
		sql: `SELECT m.id, m.conversation_id, c.sale_id, u.handle AS sender_handle, m.body, m.created_at
			FROM messages m JOIN conversations c ON c.id = m.conversation_id JOIN users u ON u.id = m.sender_id
			WHERE c.seller_id = ?1 OR c.buyer_id = ?1 ORDER BY m.id`,
	},
	{
		name: "feedback",
		sql: `SELECT f.id, f.invoice_id, a.handle AS from_handle, r.handle AS to_handle, f.from_role, f.rating,
				f.comment, f.created_at
			FROM feedback f JOIN users a ON a.id = f.from_user_id JOIN users r ON r.id = f.to_user_id
			WHERE f.from_user_id = ?1 OR f.to_user_id = ?1 ORDER BY f.id`,
	},
];

const clean = (row: Row): Row =>
	Object.fromEntries(
		Object.entries(row).map(([key, value]) => [
			key,
			JSON_COLUMNS.has(key) ? parseJson(value) : FLAG_COLUMNS.has(key) ? value === 1 : value,
		]),
	);

async function readAll(db: D1Database, sql: string, userId: string): Promise<Row[]> {
	const rows: Row[] = [];
	for (;;) {
		const page = rowsOf<Row>(
			await db.prepare(`${sql} LIMIT ${PAGE} OFFSET ?2`).bind(userId, rows.length).all(),
		);
		rows.push(...page.map(clean));
		if (page.length < PAGE) return rows;
	}
}

/** Builds the ZIP; `rows` counts the records in it. */
export async function accountExport(
	db: D1Database,
	userId: string,
	now: Millis,
): Promise<{ readonly zip: Uint8Array; readonly rows: number }> {
	const files: Record<string, Uint8Array> = {};
	const counts: Record<string, number> = {};
	let rows = 0;
	for (const file of FILES) {
		const records = await readAll(db, file.sql, userId);
		files[`${file.name}.json`] = strToU8(JSON.stringify(records, null, 2));
		counts[file.name] = records.length;
		rows += records.length;
	}
	files["manifest.json"] = strToU8(
		JSON.stringify(
			{ format: "claimsale-account-export", version: 1, exported_at: new Date(now).toISOString(), counts },
			null,
			2,
		),
	);
	return { zip: zipSync(files), rows };
}
