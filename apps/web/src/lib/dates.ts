/**
 * Dates on pages, in the viewer's time zone.
 *
 * Pages render on the server first, where the Worker's clock is UTC, and Svelte keeps
 * the server's text when the page hydrates. So every date is formatted with an explicit
 * time zone: the one the browser reported in the `tz` cookie, or UTC until it has.
 * The locale is fixed so the server and the browser produce the same text.
 */

export const TIME_ZONE_COOKIE = "tz";
export const FALLBACK_TIME_ZONE = "UTC";
const LOCALE = "en-US";

const STYLES = {
	/** "Nov 20, 2026, 6:09 PM" */
	dateTime: { dateStyle: "medium", timeStyle: "short" },
	/** "Friday, November 20, 2026 at 6:09 PM" */
	fullDateTime: { dateStyle: "full", timeStyle: "short" },
	/** "Nov 20, 2026" */
	date: { dateStyle: "medium" },
	/** "Nov 20, 6:09 PM" */
	short: { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" },
	/** "November 2026" */
	monthYear: { month: "long", year: "numeric" },
	/** "6:09 PM" */
	time: { hour: "numeric", minute: "2-digit" },
	/** "Fri" */
	weekday: { weekday: "short" },
} satisfies Record<string, Intl.DateTimeFormatOptions>;

export type DateStyle = keyof typeof STYLES;

/** Formats server milliseconds in the given IANA time zone. */
export function formatDate(ms: number, style: DateStyle, timeZone: string): string {
	// ICU versions differ on narrow and no-break spaces ("6:10\u202FPM"); plain spaces keep
	// the server's and the browser's text the same.
	return new Date(ms).toLocaleString(LOCALE, { ...STYLES[style], timeZone }).replace(/[\u202F\u00A0]/g, " ");
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The calendar day of `ms` in `timeZone`, as "2026-11-20" (for "today" and "yesterday"). */
const dayOf = (ms: number, timeZone: string): string =>
	new Date(ms).toLocaleDateString("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });

/**
 * A timestamp as people say it, relative to `now`: "Just now", "5 min ago", "Today, 6:09 PM",
 * "Yesterday, 6:09 PM", "Mon, 6:09 PM" within the week, "Nov 20, 6:09 PM" this year, else
 * "Nov 20, 2025". Messages and notifications use it; the full date goes in a tooltip.
 */
export function formatRelative(ms: number, now: number, timeZone: string): string {
	const ago = now - ms;
	if (ago >= 0 && ago < MINUTE) return "Just now";
	if (ago >= 0 && ago < HOUR) return `${Math.floor(ago / MINUTE)} min ago`;
	const time = formatDate(ms, "time", timeZone);
	const day = dayOf(ms, timeZone);
	if (day === dayOf(now, timeZone)) return `Today, ${time}`;
	if (day === dayOf(now - DAY, timeZone)) return `Yesterday, ${time}`;
	if (ago > 0 && ago < 6 * DAY) return `${formatDate(ms, "weekday", timeZone)}, ${time}`;
	if (day.slice(0, 4) === dayOf(now, timeZone).slice(0, 4)) return formatDate(ms, "short", timeZone);
	return formatDate(ms, "date", timeZone);
}

/** A span of hours as people say it: "12 hours", "1 day", "2 days", "36 hours". */
export function formatHours(hours: number): string {
	if (hours >= 24 && hours % 24 === 0) {
		const days = hours / 24;
		return `${days} day${days === 1 ? "" : "s"}`;
	}
	return `${hours} hour${hours === 1 ? "" : "s"}`;
}

/** Whether a value (from a cookie, so untrusted) names a time zone Intl knows. */
export function isTimeZone(value: string | undefined): value is string {
	if (!value || value.length > 64) return false;
	try {
		return new Intl.DateTimeFormat(LOCALE, { timeZone: value }).resolvedOptions().timeZone !== "";
	} catch {
		return false;
	}
}

/** The browser's own time zone. */
export const browserTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;
