import { PAID_PLANS } from "@claimsale/core";
import { error, fail, redirect } from "@sveltejs/kit";
import { announceSync, attemptBilling } from "#lib/server/billing-run.ts";
import {
	currentSubscription,
	listOffers,
	openPortal,
	startCheckout,
	syncUser,
	type Billing,
} from "#lib/server/billing.ts";
import { billing, db, notifyRpc } from "#lib/server/context.ts";
import { entitlements } from "#lib/server/entitlements.ts";
import { field } from "#lib/server/forms.ts";
import { consume } from "#lib/server/rate-limit.ts";
import { runExit } from "#lib/server/runtime.ts";
import { countActiveSales } from "#lib/server/sales.ts";
import { requireUser } from "#lib/server/sell.ts";
import type { Actions, PageServerLoad } from "./$types";

const TRY_AGAIN = "Stripe didn't answer. Nothing was charged; try again in a minute.";

/** @spec BILL-off */
function requireBilling(): Billing {
	return billing() ?? error(404, "Not Found");
}

async function attempt<A>(what: string, work: () => Promise<A>): Promise<A | null> {
	const exit = await runExit(`web.billing.${what}`, attemptBilling(what, work));
	return exit._tag === "Success" ? exit.value : null;
}

/** Buying and managing Pro (PLAN §3a, D36). Cards and prices are Stripe's. */
export const load: PageServerLoad = async (event) => {
	const user = requireUser(event);
	const stripe = requireBilling();
	const now = Date.now();
	if (event.url.searchParams.has("done")) {
		const synced = await attempt("sync", () => syncUser(db(), stripe, user.id, now));
		if (synced) await runExit("web.billing.announce", announceSync(notifyRpc(), synced));
	}
	const [current, tiers, activeSales, offers] = await Promise.all([
		currentSubscription(db(), user.id),
		entitlements(db(), user.id, now),
		countActiveSales(db(), user.id),
		attempt("offers", () => listOffers(stripe, now)),
	]);
	return {
		current: current && { ...current, active: current.proUntil > now },
		tiers,
		activeSales,
		/** Null when Stripe can't be reached. */
		plans:
			offers &&
			PAID_PLANS.map((id) => ({
				id,
				month: offers.find((o) => o.planId === id && o.interval === "month")?.amountCents ?? null,
				year: offers.find((o) => o.planId === id && o.interval === "year")?.amountCents ?? null,
			})).filter((p) => p.month !== null || p.year !== null),
	};
};

export const actions: Actions = {
	subscribe: async (event) => {
		const user = requireUser(event);
		const stripe = requireBilling();
		const [planId = "", interval = ""] = field(await event.request.formData(), "choice").split(":");
		if (!(await consume(db(), `checkout:${user.id}`, { windowMs: 600_000, max: 10 }, Date.now())))
			return fail(429, { message: "Wait a few minutes before trying again." });
		const url = await attempt("checkout", () =>
			startCheckout(db(), stripe, user, { planId, interval }, event.url.origin, Date.now()),
		);
		if (!url) return fail(502, { message: TRY_AGAIN });
		if (!url.ok) return fail(400, { message: url.error.message });
		return redirect(303, url.value);
	},

	manage: async (event) => {
		const user = requireUser(event);
		const stripe = requireBilling();
		const url = await attempt("portal", () => openPortal(db(), stripe, user.id, event.url.origin));
		if (!url) return fail(502, { message: TRY_AGAIN });
		if (!url.ok) return fail(400, { message: url.error.message });
		return redirect(303, url.value);
	},
};
