import { error, json } from "@sveltejs/kit";
import { appEnv, db, engine, imageStore, stagingOwner } from "#lib/server/context.ts";
import { httpArtFetcher, seedAuthorized, seedStagingSales } from "#lib/server/staging-seed.ts";
import type { RequestHandler } from "./$types";

/**
 * Keeps staging's seed sales up (TECH_STACK S45). Staging only, with the owner's staging
 * sign-in as HTTP Basic credentials; 404 everywhere else and for anyone else. Called by
 * the staging deploy and the daily seed workflow. Answers 500 when a slot failed.
 *
 * @spec STAGING-seed-sales
 */
export const POST: RequestHandler = async ({ request }) => {
	if (!seedAuthorized(appEnv(), stagingOwner(), request.headers.get("authorization")))
		error(404, "Not found");
	const report = await seedStagingSales({
		db: db(),
		store: imageStore(),
		engine: engine(),
		fetchArt: httpArtFetcher(),
		now: Date.now,
	});
	const failed = report.slots.some((slot) => slot.action === "failed");
	return json(report, { status: failed ? 500 : 200, headers: { "cache-control": "no-store" } });
};
