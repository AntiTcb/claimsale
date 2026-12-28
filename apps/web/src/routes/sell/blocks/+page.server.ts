import { fail } from "@sveltejs/kit";
import { blockByHandle, listBlocks, unblockUser } from "#lib/server/blocks.ts";
import { db, notifyRpc } from "#lib/server/context.ts";
import { field } from "#lib/server/forms.ts";
import { buyerStandingChanged } from "#lib/server/notify-rpc.ts";
import { runExit } from "#lib/server/runtime.ts";
import { requireSeller } from "#lib/server/sell.ts";
import type { Actions, PageServerLoad } from "./$types";

/** The seller's block list (BLOCK-seller-list), with their history with each buyer (REP-seller-history). */
export const load: PageServerLoad = async (event) => {
	const seller = await requireSeller(event);
	return { blocked: await listBlocks(db(), seller.id) };
};

export const actions: Actions = {
	block: async (event) => {
		const seller = await requireSeller(event);
		const data = await event.request.formData();
		const values = { handle: field(data, "handle"), note: field(data, "note") };
		const result = await blockByHandle(db(), seller.id, values.handle, values.note, Date.now());
		if (!result.ok)
			return fail(400, {
				action: "block" as const,
				values,
				code: result.error.code,
				error: result.error.message,
			});
		await runExit(
			"web.engine.buyer_changed",
			buyerStandingChanged(notifyRpc(), result.value.userId, seller.id),
		);
		return { action: "block" as const, message: "Blocked." };
	},

	unblock: async (event) => {
		const seller = await requireSeller(event);
		const userId = field(await event.request.formData(), "userId");
		await unblockUser(db(), seller.id, userId);
		await runExit("web.engine.buyer_changed", buyerStandingChanged(notifyRpc(), userId, seller.id));
		return { action: "unblock" as const, message: "Unblocked." };
	},
};
