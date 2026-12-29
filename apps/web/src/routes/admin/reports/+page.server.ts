import { fail, type RequestEvent } from "@sveltejs/kit";
import { requireAdmin } from "#lib/server/admin.ts";
import { db } from "#lib/server/context.ts";
import { field } from "#lib/server/forms.ts";
import { audit, closeReport, openReports } from "#lib/server/moderation.ts";
import { removeComment } from "#lib/server/questions.ts";
import type { Actions, PageServerLoad } from "./$types";

/** Reports of users, sales, items, messages and Q&A comments (ADMIN-report-queue). */
export const load: PageServerLoad = async (event) => {
	requireAdmin(event);
	return { reports: await openReports(db()) };
};

async function close(event: RequestEvent, status: "resolved" | "dismissed") {
	const admin = requireAdmin(event);
	const data = await event.request.formData();
	const result = await closeReport(
		db(),
		{ reportId: field(data, "reportId"), adminId: admin.id, status, note: field(data, "note") },
		Date.now(),
	);
	if (!result.ok) return fail(400, { message: result.error.message });
	return { message: status === "resolved" ? "Report resolved." : "Report dismissed." };
}

export const actions: Actions = {
	/** @spec ADMIN-report-queue */
	resolve: (event) => close(event, "resolved"),
	/** @spec ADMIN-report-queue */
	dismiss: (event) => close(event, "dismissed"),
	/** @spec QA-delete — an admin takes a reported question or answer off the item page. */
	removeComment: async (event) => {
		const admin = requireAdmin(event);
		const commentId = field(await event.request.formData(), "commentId");
		const now = Date.now();
		const result = await removeComment(
			db(),
			commentId,
			{ id: admin.id, isSeller: false, isAdmin: true },
			now,
		);
		if (!result.ok) return fail(400, { message: result.error.message });
		await audit(db(), admin.id, "admin_comment_remove", { commentId }, now);
		return { message: "Removed from the item page." };
	},
};
