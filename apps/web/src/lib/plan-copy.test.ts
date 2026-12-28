import { expect, it } from "vitest";
import { yearlySaving } from "./plan-copy.ts";

it("a yearly price's saving is rounded down, and never claimed when there is none", () => {
	expect(yearlySaving(800, 7680)).toBe(20);
	expect(yearlySaving(800, 7690)).toBe(19);
	expect(yearlySaving(800, 9600)).toBeNull();
	expect(yearlySaving(800, 10_000)).toBeNull();
});
