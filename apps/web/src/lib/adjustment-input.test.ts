import { describe, expect, it } from "vitest";
import { adjustmentFrom } from "./adjustment-input.ts";

const from = (kind: string, amount: string) => adjustmentFrom({ kind, amount, reason: "Bundle" });

describe("the invoice adjustment form", () => {
	it("[SM-6-adjustment] signs the amount by kind and refuses nonsense", () => {
		expect(from("discount", "$5.50")).toEqual({
			ok: true,
			value: { adjustmentCents: -550, reason: "Bundle" },
		});
		expect(from("charge", "2")).toEqual({ ok: true, value: { adjustmentCents: 200, reason: "Bundle" } });
		expect(from("none", "ignored")).toEqual({ ok: true, value: { adjustmentCents: 0, reason: "" } });
		expect(from("discount", "0").ok).toBe(false);
		expect(from("discount", "-3").ok).toBe(false);
		expect(from("refund", "3").ok).toBe(false);
	});
});
