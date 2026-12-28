import { fail } from "@sveltejs/kit";
import { env } from "cloudflare:workers";
import { db } from "#lib/server/context.ts";
import { discordSettings, removeDiscord, saveDiscord, testDiscordPost } from "#lib/server/discord.ts";
import { field } from "#lib/server/forms.ts";
import { consume } from "#lib/server/rate-limit.ts";
import { runExit } from "#lib/server/runtime.ts";
import { requireSeller } from "#lib/server/sell.ts";
import type { Actions, PageServerLoad } from "./$types";

/** The seller's Discord webhook (D19, DISCORD-pro). Removing it works on any plan. */
export const load: PageServerLoad = async (event) => {
	const seller = await requireSeller(event);
	return { pro: seller.tier === "pro", settings: await discordSettings(db(), seller.id) };
};

const TEST_MESSAGES = {
	sent: "Posted. Look in your Discord channel.",
	gone: "Discord doesn't accept this webhook any more. Create a new one and paste its URL.",
	failed: "Discord didn't answer. Try again in a minute.",
	not_set: "Save a webhook first.",
};

export const actions: Actions = {
	save: async (event) => {
		const seller = await requireSeller(event);
		const data = await event.request.formData();
		const events = data.getAll("events").filter((v) => typeof v === "string");
		const saved = await saveDiscord(db(), seller, { url: field(data, "url"), events }, Date.now());
		// The URL isn't sent back: it holds the token.
		if (!saved.ok) return fail(400, { error: saved.error.message, code: saved.error.code });
		return { message: "Saved." };
	},
	test: async (event) => {
		const seller = await requireSeller(event);
		if (!(await consume(db(), `discord-test:${seller.id}`, { windowMs: 600_000, max: 5 }, Date.now())))
			return fail(429, { error: "Wait a few minutes before the next test.", code: "rate_limited" });
		const exit = await runExit("web.discord.test", testDiscordPost(env.ENGINE, seller.id));
		const result = exit._tag === "Success" ? exit.value : "failed";
		if (result !== "sent") return fail(400, { error: TEST_MESSAGES[result], code: result });
		return { message: TEST_MESSAGES.sent };
	},
	remove: async (event) => {
		const seller = await requireSeller(event);
		await removeDiscord(db(), seller.id);
		return { message: "Disconnected. Nothing more is posted." };
	},
};
