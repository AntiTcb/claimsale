import { describe, expect, it } from "vitest";
import { colorScheme, parseTheme } from "./theme.ts";

describe("the colour theme", () => {
	it("reads only the themes it knows from the cookie", () => {
		expect(parseTheme("dark")).toBe("dark");
		expect(parseTheme("light")).toBe("light");
		expect(parseTheme("system")).toBe("system");
		expect(parseTheme(undefined)).toBe("system");
		expect(parseTheme('dark" onload="x')).toBe("system");
	});

	it("tells the browser which schemes the page supports", () => {
		expect(colorScheme("system")).toBe("light dark");
		expect(colorScheme("dark")).toBe("dark");
	});
});
