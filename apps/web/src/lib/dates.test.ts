import { describe, expect, it } from "vitest";
import { formatDate, formatHours, formatRelative, isTimeZone } from "./dates.ts";

describe("formatDate", () => {
	const at = Date.UTC(2026, 10, 20, 23, 10); // 6:10 PM in New York

	it("formats in the zone it's given, not the runtime's", () => {
		expect(formatDate(at, "dateTime", "America/New_York")).toBe("Nov 20, 2026, 6:10 PM");
		expect(formatDate(at, "dateTime", "UTC")).toBe("Nov 20, 2026, 11:10 PM");
		expect(formatDate(at, "date", "Asia/Tokyo")).toBe("Nov 21, 2026");
	});

	it("has a style for each kind of date on the pages", () => {
		expect(formatDate(at, "fullDateTime", "America/New_York")).toBe("Friday, November 20, 2026 at 6:10 PM");
		expect(formatDate(at, "short", "America/New_York")).toBe("Nov 20, 6:10 PM");
		expect(formatDate(at, "monthYear", "America/New_York")).toBe("November 2026");
	});

	it("uses plain spaces, so the server's and the browser's text match", () => {
		expect(formatDate(at, "dateTime", "UTC")).not.toMatch(/[\u202F\u00A0]/);
	});
});

describe("formatRelative", () => {
	const now = Date.UTC(2026, 10, 20, 23, 10); // Fri Nov 20, 6:10 PM in New York
	const ny = "America/New_York";

	it("says recent times the way people do", () => {
		expect(formatRelative(now - 20_000, now, ny)).toBe("Just now");
		expect(formatRelative(now - 5 * 60_000, now, ny)).toBe("5 min ago");
		expect(formatRelative(now - 3 * 3_600_000, now, ny)).toBe("Today, 3:10 PM");
		expect(formatRelative(now - 20 * 3_600_000, now, ny)).toBe("Yesterday, 10:10 PM");
		expect(formatRelative(now - 3 * 86_400_000, now, ny)).toBe("Tue, 6:10 PM");
	});

	it("falls back to the date for older times, with the year only when it differs", () => {
		expect(formatRelative(now - 30 * 86_400_000, now, ny)).toBe("Oct 21, 7:10 PM");
		expect(formatRelative(Date.UTC(2025, 5, 1, 12), now, ny)).toBe("Jun 1, 2025");
	});

	it("uses the viewer's calendar day for today and yesterday", () => {
		// 1:00 AM Saturday in Tokyo is still Friday in New York.
		const late = Date.UTC(2026, 10, 20, 16);
		expect(formatRelative(late - 3 * 3_600_000, late, "Asia/Tokyo")).toBe("Yesterday, 10:00 PM");
		expect(formatRelative(late - 3 * 3_600_000, late, ny)).toBe("Today, 8:00 AM");
	});
});

describe("formatHours", () => {
	it("says whole days as days", () => {
		expect(formatHours(48)).toBe("2 days");
		expect(formatHours(24)).toBe("1 day");
		expect(formatHours(36)).toBe("36 hours");
		expect(formatHours(1)).toBe("1 hour");
	});
});

describe("isTimeZone", () => {
	it("accepts IANA zones and rejects anything else from the cookie", () => {
		expect(isTimeZone("America/Chicago")).toBe(true);
		expect(isTimeZone("UTC")).toBe(true);
		expect(isTimeZone(undefined)).toBe(false);
		expect(isTimeZone("")).toBe(false);
		expect(isTimeZone("Mars/Olympus_Mons")).toBe(false);
		expect(isTimeZone("x".repeat(65))).toBe(false);
	});
});
