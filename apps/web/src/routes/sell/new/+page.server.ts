import { fail, redirect } from "@sveltejs/kit";
import { db } from "#lib/server/context.ts";
import { field } from "#lib/server/forms.ts";
import { applyPreset, listPresets } from "#lib/server/presets.ts";
import { createDraft, setPrivateAccess } from "#lib/server/sales.ts";
import { readDetailsForm, requireSeller } from "#lib/server/sell.ts";
import type { Actions, PageServerLoad } from "./$types";

/** Step 1 of the new-sale wizard: details. Creates the draft, then goes to terms. */
export const load: PageServerLoad = async (event) => {
	const seller = await requireSeller(event);
	return { canUsePrivate: seller.tier === "pro", presets: await listPresets(db(), seller.id) };
};

export const actions: Actions = {
	default: async (event) => {
		const seller = await requireSeller(event);
		const data = await event.request.formData();
		const presetId = field(data, "presetId");
		const form = await readDetailsForm(data, { hasPassword: false });
		if (!form.ok) return fail(400, { values: form.values, errors: form.errors, presetId });
		const now = Date.now();
		const created = await createDraft(db(), seller, form.details, now);
		if (!created.ok)
			return fail(403, { values: form.values, errors: { visibility: created.error.message }, presetId });
		if (form.access) await setPrivateAccess(db(), created.value.id, form.access, now);
		// A preset deleted in another tab is simply not applied; the terms step shows what the sale has.
		if (presetId) await applyPreset(db(), seller, created.value.id, presetId, now);
		return redirect(303, `/sell/${created.value.id}/terms?wizard=1`);
	},
};
