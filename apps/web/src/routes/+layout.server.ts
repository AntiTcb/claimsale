import { db } from "#lib/server/context.ts";
import { failedRenewal } from "#lib/server/billing.ts";
import { unreadCount } from "#lib/server/notifications.ts";
import { isTimeZone, TIME_ZONE_COOKIE } from "#lib/dates.ts";
import { parseTheme, THEME_COOKIE } from "#lib/theme.ts";
import type { LayoutServerLoad } from "./$types";

export const load: LayoutServerLoad = async ({ locals, depends, cookies }) => {
	const zone = cookies.get(TIME_ZONE_COOKIE);
	// The bell's count; pages that read notifications invalidate it (WS-K).
	depends("app:notifications");
	const [unreadNotifications, proPayment] = locals.user
		? await Promise.all([unreadCount(db(), locals.user.id), failedRenewal(db(), locals.user.id)])
		: [0, null];
	return {
		user: locals.user
			? {
					handle: locals.user.handle ?? null,
					displayName: locals.user.name,
					emailVerified: locals.user.emailVerified,
				}
			: null,
		unreadNotifications,
		/** Set while a Pro renewal has failed (BILL-grace): when Pro ends unless they update their card. */
		proPayment,
		// The viewer's time zone, so dates render in it on the server (the browser sets the cookie).
		timeZone: isTimeZone(zone) ? zone : null,
		/** The colour theme the page renders in, for the switcher (lib/theme.ts). */
		theme: parseTheme(cookies.get(THEME_COOKIE)),
	};
};
