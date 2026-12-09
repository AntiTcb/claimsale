import { applyTheme, type Theme } from "./theme.ts";

/**
 * The theme picked on this page so far, shared by every switcher on it (the footer's and the
 * settings page's), so they agree without a reload. Null until the viewer picks one.
 */
const state = $state<{ chosen: Theme | null }>({ chosen: null });

export const themeChoice = {
	get chosen(): Theme | null {
		return state.chosen;
	},
	choose(theme: Theme): void {
		state.chosen = theme;
		applyTheme(theme);
	},
};
