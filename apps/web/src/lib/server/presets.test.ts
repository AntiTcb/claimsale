import { createDb, eq, type Db } from "@claimsale/db";
import { sales } from "@claimsale/db/schema";
import { beforeEach, describe, expect, it } from "vitest";
import { testD1 } from "../../../test/d1.ts";
import { addUser } from "../../../test/fixtures.ts";
import { DEFAULT_TERMS } from "#lib/listing-input.ts";
import {
	applyPreset,
	deletePreset,
	listPresets,
	PRESET_MAX,
	savePreset,
	setDefaultPreset,
} from "./presets.ts";
import { createDraft, findSellerSale, type Seller } from "./sales.ts";

let db: Db;
const seller: Seller = { id: "seller", tier: "free" };
const other: Seller = { id: "other", tier: "free" };
const menu = [{ id: "pwe", label: "Envelope", priceCents: 150, tracked: false }];
const source = {
	shipping: menu,
	terms: {
		...DEFAULT_TERMS,
		paymentMethods: ["venmo"],
		paymentDeadlineHours: 24,
		shipsTo: "US and CA",
		rulesMd: "House rules",
		autoSendAtClose: true,
	},
};

beforeEach(async () => {
	db = createDb(testD1());
	for (const id of ["seller", "other"]) await addUser(db, id);
});

async function draft(owner = seller) {
	const details = { title: "Sale", descriptionMd: "", visibility: "unlisted" as const };
	const result = await createDraft(db, owner, details, 1);
	if (!result.ok) throw new Error(result.error.message);
	return result.value;
}
async function saved(name = "Usual", owner = seller) {
	const result = await savePreset(db, owner.id, source, name, 1);
	if (!result.ok) throw new Error(result.error.message);
	return result.value.id;
}

describe("shipping and payment presets", () => {
	it("[PRESET-seller] applying one copies the menu and payment terms, and keeps the sale's other terms", async () => {
		const sale = await draft();
		expect(await applyPreset(db, { ...seller, tier: "pro" }, sale.id, await saved(), 5)).toMatchObject({
			ok: true,
			value: { name: "Usual" },
		});
		const row = await findSellerSale(db, "seller", sale.id);
		expect(row!.shipping).toEqual(menu);
		expect(row!.terms).toEqual({
			...DEFAULT_TERMS,
			paymentMethods: ["venmo"],
			paymentDeadlineHours: 24,
			shipsTo: "US and CA",
			autoSendAtClose: true,
		});
	});

	it("[PRESET-seller] a free seller gets the 48-hour deadline from a preset saved while Pro", async () => {
		const sale = await draft();
		await applyPreset(db, seller, sale.id, await saved(), 5);
		expect((await findSellerSale(db, "seller", sale.id))!.terms["paymentDeadlineHours"]).toBe(48);
	});

	it("[PRESET-seller] is private: another seller can't list, apply, default or delete it", async () => {
		const id = await saved();
		const theirs = await draft(other);
		expect(await listPresets(db, "other")).toEqual([]);
		expect(await applyPreset(db, other, theirs.id, id, 5)).toMatchObject({ error: { code: "not_found" } });
		expect(await applyPreset(db, seller, theirs.id, id, 5)).toMatchObject({ error: { code: "not_found" } });
		expect(await setDefaultPreset(db, "other", id, 5)).toMatchObject({ error: { code: "not_found" } });
		await deletePreset(db, "other", id);
		expect(await listPresets(db, "seller")).toEqual([
			{ id, name: "Usual", isDefault: false, shipping: ["Envelope"], payment: ["Venmo"] },
		]);
		await deletePreset(db, "seller", id);
		expect(await listPresets(db, "seller")).toEqual([]);
	});

	it("[PRESET-seller] keeps one default, and can have none", async () => {
		const [a, b] = [await saved("A"), await saved("B")];
		const defaults = async () =>
			(await listPresets(db, "seller")).filter((p) => p.isDefault).map((p) => p.id);
		await setDefaultPreset(db, "seller", a, 2);
		await setDefaultPreset(db, "seller", b, 3);
		expect(await defaults()).toEqual([b]);
		await setDefaultPreset(db, "seller", null, 4);
		expect(await defaults()).toEqual([]);
	});

	it("[PRESET-seller] the same name replaces a preset; names, menus and the number of presets are checked", async () => {
		const id = await saved();
		const envelope = [{ ...menu[0]!, label: "Bubble mailer" }];
		expect(await savePreset(db, "seller", { ...source, shipping: envelope }, " Usual ", 2)).toEqual({
			ok: true,
			value: { id },
		});
		expect(await listPresets(db, "seller")).toMatchObject([{ id, shipping: ["Bubble mailer"] }]);
		expect(await savePreset(db, "seller", source, "  ", 2)).toMatchObject({
			error: { code: "invalid_name" },
		});
		expect(await savePreset(db, "seller", source, "x".repeat(61), 2)).toMatchObject({
			error: { code: "invalid_name" },
		});
		expect(await savePreset(db, "seller", { ...source, shipping: null }, "New", 2)).toMatchObject({
			error: { code: "no_menu" },
		});
		await Promise.all(Array.from({ length: PRESET_MAX - 1 }, (_, i) => saved(`P${i}`)));
		expect(await savePreset(db, "seller", source, "One more", 2)).toMatchObject({
			error: { code: "too_many" },
		});
		expect(await savePreset(db, "seller", source, "Usual", 2)).toMatchObject({ ok: true });
	});

	it("[PRESET-seller] can't change a closed sale's terms", async () => {
		const sale = await draft();
		await db.update(sales).set({ status: "closed" }).where(eq(sales.id, sale.id));
		expect(await applyPreset(db, seller, sale.id, await saved(), 5)).toMatchObject({
			error: { code: "invalid_status" },
		});
	});
});
