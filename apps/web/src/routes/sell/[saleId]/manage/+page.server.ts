import { fail, type RequestEvent } from "@sveltejs/kit";
import { env } from "cloudflare:workers";
import { blockUser, unblockUser } from "#lib/server/blocks.ts";
import { db, notifyRpc } from "#lib/server/context.ts";
import { field } from "#lib/server/forms.ts";
import { loadControlRoom, runControlAction, type ControlAction } from "#lib/server/control-room.ts";
import { buyerStandingChanged } from "#lib/server/notify-rpc.ts";
import { runExit } from "#lib/server/runtime.ts";
import { requireOwnSale, requireSeller } from "#lib/server/sell.ts";
import type { Actions, PageServerLoad } from "./$types";

/**
 * The seller's control room (PLAN §7): per-item queues, deciding countdowns, award /
 * decline / counter, reorder, rescind with a reason, the take-back inbox and buyer
 * records. Data loads on the server; the page refreshes after each action (live
 * updates over the sale's socket can come later, WS-H).
 */
export const load: PageServerLoad = async (event) => {
	const seller = await requireSeller(event);
	const sale = await requireOwnSale(seller.id, event.params.saleId);
	return { room: await loadControlRoom(db(), sale.id, seller.id), now: Date.now() };
};

async function act(event: RequestEvent<{ saleId: string }>, action: ControlAction) {
	const seller = await requireSeller(event);
	const sale = await requireOwnSale(seller.id, event.params.saleId);
	const data = await event.request.formData();
	const result = await runControlAction(
		db(),
		env.ENGINE,
		{ saleId: sale.id, sellerId: seller.id },
		action,
		data,
	);
	const target = { action, entryId: field(data, "entryId") || field(data, "requestId") };
	if (!result.ok) {
		const status = result.error.code === "engine_unavailable" ? 503 : 400;
		return fail(status, { ...target, code: result.error.code, message: result.error.message });
	}
	return { ...target, message: result.value };
}

/** @spec BLOCK-seller-list — block or unblock a claimant; the engine learns about it at once. */
async function setBlocked(event: RequestEvent<{ saleId: string }>, blocked: boolean) {
	const seller = await requireSeller(event);
	await requireOwnSale(seller.id, event.params.saleId);
	const buyerId = field(await event.request.formData(), "buyerId");
	const target = { action: blocked ? "block" : "unblock", entryId: "" };
	if (blocked) {
		const result = await blockUser(db(), seller.id, buyerId, "", Date.now());
		if (!result.ok) return fail(400, { ...target, code: result.error.code, message: result.error.message });
	} else await unblockUser(db(), seller.id, buyerId);
	await runExit("web.engine.buyer_changed", buyerStandingChanged(notifyRpc(), buyerId, seller.id));
	return { ...target, message: blocked ? "Blocked. They can't claim or message you." : "Unblocked." };
}

export const actions: Actions = {
	block: (event) => setBlocked(event, true),
	unblock: (event) => setBlocked(event, false),
	award: (event) => act(event, "award"),
	decline: (event) => act(event, "decline"),
	counter: (event) => act(event, "counter"),
	moveBackup: (event) => act(event, "moveBackup"),
	rescind: (event) => act(event, "rescind"),
	approveTakeback: (event) => act(event, "approveTakeback"),
	denyTakeback: (event) => act(event, "denyTakeback"),
	withdrawItem: (event) => act(event, "withdrawItem"),
};
