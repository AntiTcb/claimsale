import { expect, it } from "vitest";
import { bundleSaving, perMonth, shortPrice, yearlySaving } from "./plan-copy.ts";

it("a yearly price's saving is rounded down, and never claimed when there is none", () => {
	expect(yearlySaving(800, 7680)).toBe(20);
	expect(yearlySaving(800, 7690)).toBe(19);
	expect(yearlySaving(800, 9600)).toBeNull();
	expect(yearlySaving(800, 10_000)).toBeNull();
});

it("a yearly price per month is never shown lower than it is", () => {
	expect(perMonth(7680)).toBe(640);
	expect(perMonth(10_000)).toBe(834);
	expect(shortPrice(800)).toBe("$8");
	expect(shortPrice(640)).toBe("$6.40");
	expect(shortPrice(120_000)).toBe("$1,200");
});

it("the bundle's saving compares the same way of paying, and is never claimed when there is none", () => {
	const plans = [
		{ id: "seller_pro" as const, month: 800, year: 7680 },
		{ id: "buyer_pro" as const, month: 400, year: null },
		{ id: "bundle" as const, month: 1000, year: 9600 },
	];
	expect(bundleSaving(plans, "month")).toBe(200);
	expect(bundleSaving(plans, "year")).toBeNull();
	expect(bundleSaving([...plans.slice(0, 2), { id: "bundle", month: 1200, year: null }], "month")).toBeNull();
});
