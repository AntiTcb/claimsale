/**
 * The viewer's colour theme: "system" follows the operating system, "light" and "dark" pin
 * it. Kept in a cookie so the server renders the page in it (no flash of the wrong theme);
 * app.css turns `data-theme` on <html> into Tailwind's `dark:` variant.
 */

export const THEME_COOKIE = "theme";
export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_LABELS: Readonly<Record<Theme, string>> = {
	system: "System",
	light: "Light",
	dark: "Dark",
};

/** A theme from a cookie or a form (so untrusted); "system" for anything else. */
export function parseTheme(value: string | null | undefined): Theme {
	return THEMES.find((theme) => theme === value) ?? "system";
}

/** The `<meta name="color-scheme">` content for a theme. */
export const colorScheme = (theme: Theme): string => (theme === "system" ? "light dark" : theme);

/** Switches the open page to `theme` and remembers it for a year (see theme-choice.svelte.ts). */
export function applyTheme(theme: Theme): void {
	document.documentElement.dataset["theme"] = theme;
	document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", colorScheme(theme));
	document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=31536000; samesite=lax`;
}
