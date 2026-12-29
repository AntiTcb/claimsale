import { ok, reject, shippingMenuFrom, type Millis, type Rejection, type Result } from "@claimsale/core";
import { and, asc, eq, ne, type Db } from "@claimsale/db";
import { salePresets, sales } from "@claimsale/db/schema";
import { uuidv7 } from "uuidv7";
import { PAYMENT_METHODS, readTerms } from "#lib/listing-input.ts";
import type { PresetSummary } from "#lib/presets.ts";
import { findSellerSale, type SaleRow, type Seller } from "./sales.ts";

/**
 * A seller's saved shipping and payment settings (PLAN §4 Phase 2). A preset is a copy of
 * one sale's shipping menu and payment terms; applying it copies them into another sale, so
 * later changes to the preset never reach a sale. Payment handles aren't in it: the seller
 * has one set for all sales (`seller_profiles.payment_handles`).
 *
 * @spec PRESET-seller — private to the seller; copied, never linked; Pro-only values fall
 * back to the free ones for a free seller.
 */

/** The shipping and payment keys of `sales.terms`; everything else in there stays the sale's own. */
export const PRESET_TERMS = [
	"paymentMethods",
	"paymentDeadlineHours",
	"shipsTo",
	"autoSendAtClose",
	"autoRescindOverdue",
] as const;

export const PRESET_MAX = 20;
export const PRESET_NAME_MAX = 60;

export type PresetRow = typeof salePresets.$inferSelect;
export type PresetRejection = Rejection<
	"not_found" | "invalid_name" | "too_many" | "invalid_status" | "no_menu"
>;

const noPreset = () => reject("not_found", "No such preset");

const pick = (terms: Readonly<Record<string, unknown>>): Record<string, unknown> =>
	Object.fromEntries(PRESET_TERMS.filter((key) => terms[key] !== undefined).map((key) => [key, terms[key]]));

export async function listPresets(db: Db, sellerId: string): Promise<PresetSummary[]> {
	const rows = await db
		.select()
		.from(salePresets)
		.where(eq(salePresets.sellerId, sellerId))
		.orderBy(asc(salePresets.name))
		.all();
	return rows.map((row) => {
		const terms = readTerms(row.terms);
		return {
			id: row.id,
			name: row.name,
			isDefault: row.isDefault,
			shipping: shippingMenuFrom(row.shipping).map((o) => o.label),
			payment: PAYMENT_METHODS.filter((m) => terms.paymentMethods.includes(m.id)).map((m) => m.name),
		};
	});
}

function findPreset(db: Db, sellerId: string, presetId: string): Promise<PresetRow | undefined> {
	return db
		.select()
		.from(salePresets)
		.where(and(eq(salePresets.id, presetId), eq(salePresets.sellerId, sellerId)))
		.get();
}

/** Saves the sale's shipping and payment settings under a name; the same name replaces that preset. */
export async function savePreset(
	db: Db,
	sellerId: string,
	sale: Pick<SaleRow, "shipping" | "terms">,
	nameText: string,
	now: Millis,
): Promise<Result<{ id: string }, PresetRejection>> {
	const name = nameText.trim();
	if (name === "" || name.length > PRESET_NAME_MAX)
		return reject("invalid_name", `Give the preset a name of at most ${PRESET_NAME_MAX} characters`);
	if (shippingMenuFrom(sale.shipping).length === 0)
		return reject("no_menu", "Save this sale's shipping options first");
	const existing = await db
		.select({ id: salePresets.id, name: salePresets.name })
		.from(salePresets)
		.where(eq(salePresets.sellerId, sellerId))
		.all();
	if (!existing.some((p) => p.name === name) && existing.length >= PRESET_MAX)
		return reject("too_many", `You can keep ${PRESET_MAX} presets; delete one first`);
	const values = { shipping: sale.shipping, terms: pick(sale.terms), updatedAt: now };
	const row = await db
		.insert(salePresets)
		.values({ id: uuidv7(), sellerId, name, ...values, createdAt: now })
		.onConflictDoUpdate({ target: [salePresets.sellerId, salePresets.name], set: values })
		.returning({ id: salePresets.id })
		.get();
	return ok(row);
}

export async function deletePreset(db: Db, sellerId: string, presetId: string): Promise<void> {
	await db.delete(salePresets).where(and(eq(salePresets.id, presetId), eq(salePresets.sellerId, sellerId)));
}

/** Makes one preset the start of every new sale, or none (null). */
export async function setDefaultPreset(
	db: Db,
	sellerId: string,
	presetId: string | null,
	now: Millis,
): Promise<Result<true, PresetRejection>> {
	if (presetId === null) {
		await db
			.update(salePresets)
			.set({ isDefault: false, updatedAt: now })
			.where(eq(salePresets.sellerId, sellerId));
		return ok(true);
	}
	if (!(await findPreset(db, sellerId, presetId))) return noPreset();
	await db.batch([
		db
			.update(salePresets)
			.set({ isDefault: false })
			.where(and(eq(salePresets.sellerId, sellerId), ne(salePresets.id, presetId))),
		db
			.update(salePresets)
			.set({ isDefault: true, updatedAt: now })
			.where(and(eq(salePresets.id, presetId), eq(salePresets.sellerId, sellerId))),
	]);
	return ok(true);
}

/** Statuses in which both the shipping menu and the payment terms can still change. */
const APPLIES_TO: ReadonlySet<string> = new Set(["draft", "scheduled", "live"]);

/** Copies a preset's shipping menu and payment terms into one of the seller's sales. */
export async function applyPreset(
	db: Db,
	seller: Seller,
	saleId: string,
	presetId: string,
	now: Millis,
): Promise<Result<{ name: string }, PresetRejection>> {
	const [preset, sale] = await Promise.all([
		findPreset(db, seller.id, presetId),
		findSellerSale(db, seller.id, saleId),
	]);
	if (!preset || !sale) return noPreset();
	if (!APPLIES_TO.has(sale.status)) return reject("invalid_status", "This sale's terms can no longer change");
	const terms = pick(preset.terms);
	// D13: a 24-hour deadline is a Pro feature; the preset may be older than a downgrade.
	if (seller.tier !== "pro" && terms["paymentDeadlineHours"] === 24) terms["paymentDeadlineHours"] = 48;
	await db
		.update(sales)
		.set({
			...(shippingMenuFrom(preset.shipping).length > 0 && { shipping: preset.shipping }),
			terms: { ...sale.terms, ...terms },
			updatedAt: now,
		})
		.where(eq(sales.id, sale.id));
	return ok({ name: preset.name });
}
