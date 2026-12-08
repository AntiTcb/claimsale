import { redirect } from "@sveltejs/kit";
import { parseTheme, THEME_COOKIE } from "#lib/theme.ts";
import type { RequestHandler } from "./$types";

/**
 * The theme switcher without JavaScript: saves the choice and goes back to the page. With
 * JavaScript the switcher applies it in place (lib/theme.ts) and never posts here.
 */
export const POST: RequestHandler = async ({ request, cookies }) => {
	const data = await request.formData();
	const picked = data.get("theme");
	const theme = parseTheme(typeof picked === "string" ? picked : null);
	cookies.set(THEME_COOKIE, theme, { path: "/", maxAge: 31_536_000, sameSite: "lax", httpOnly: false });
	const field = data.get("back");
	const back = typeof field === "string" ? field : "/";
	// Only a path on this site, never another origin.
	redirect(303, back.startsWith("/") && !back.startsWith("//") ? back : "/");
};
