import { error, json, type RequestHandler } from "@sveltejs/kit";
import { announceSync, attemptBilling } from "#lib/server/billing-run.ts";
import { syncCustomer, webhookCustomer } from "#lib/server/billing.ts";
import { billing, db, notifyRpc } from "#lib/server/context.ts";
import { runExit } from "#lib/server/runtime.ts";

/**
 * Stripe's webhooks (owner setup: TECH_STACK §11). A failure answers 500, so Stripe tries again.
 *
 * @spec BILL-webhook
 */
export const POST: RequestHandler = async ({ request }) => {
	const stripe = billing();
	if (!stripe) error(404, "Not Found");
	// Verified on the exact bytes Stripe signed.
	const customer = await webhookCustomer(
		stripe,
		await request.text(),
		request.headers.get("stripe-signature"),
	);
	if (customer === undefined) error(400, "Bad signature");
	if (customer === null) return json({ received: true });
	const exit = await runExit(
		"web.billing.webhook",
		attemptBilling("webhook sync", async () => ({
			result: await syncCustomer(db(), stripe, customer, Date.now()),
		})),
	);
	if (exit._tag !== "Success" || exit.value === null) error(500, "Try again");
	const { result } = exit.value;
	if (result) await runExit("web.billing.announce", announceSync(notifyRpc(), result));
	return json({ received: true });
};
