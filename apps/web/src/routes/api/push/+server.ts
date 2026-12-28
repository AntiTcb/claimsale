import { parsePushSubscription } from "@claimsale/core";
import { error, json, type RequestHandler } from "@sveltejs/kit";
import { env } from "cloudflare:workers";
import { db } from "#lib/server/context.ts";
import { pushPublicKey, removePushDevice, savePushDevice } from "#lib/server/push.ts";
import { consume } from "#lib/server/rate-limit.ts";

/** A JSON body: another site can't send one with the user's cookies (no CORS here). */
async function readJson(request: Request): Promise<unknown> {
	if (!request.headers.get("content-type")?.startsWith("application/json")) error(415, "Send JSON");
	const text = await request.text();
	if (text.length > 4000) error(413, "Too large");
	try {
		return JSON.parse(text);
	} catch {
		return error(400, "Not JSON");
	}
}

/**
 * Turns web push on for this browser (PushToggle.svelte).
 *
 * @spec PUSH-endpoint
 * @spec PUSH-off
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.user || !locals.session) error(401, "Sign in first");
	const keys = parsePushSubscription(await readJson(request));
	if (!keys) error(400, "This browser's push service isn't supported");
	if ((await pushPublicKey(env.ENGINE)) === null) error(404, "Push isn't available");
	if (!(await consume(db(), `push:${locals.user.id}`, { windowMs: 3_600_000, max: 30 }, Date.now())))
		error(429, "Try again later");
	const owner = { userId: locals.user.id, sessionId: locals.session.id };
	if (!(await savePushDevice(db(), owner, keys, Date.now()))) error(401, "Sign in again");
	return json({ on: true });
};

/** Turns it off for one of the user's browsers. */
export const DELETE: RequestHandler = async ({ request, locals }) => {
	if (!locals.user) error(401, "Sign in first");
	const body = await readJson(request);
	const endpoint = typeof body === "object" && body !== null && "endpoint" in body ? body.endpoint : null;
	if (typeof endpoint !== "string") error(400, "Which browser?");
	await removePushDevice(db(), locals.user.id, endpoint);
	return json({ on: false });
};
