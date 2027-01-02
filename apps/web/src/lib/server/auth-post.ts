import { APIError } from "better-auth/api";
import type { Auth } from "./auth.ts";

/** Request headers worth passing on: the client address (rate limits, Turnstile) and agent. */
const FORWARDED = ["cf-connecting-ip", "user-agent", "accept-language"];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Posts a form to a Better Auth endpoint through its router. The rate limits and the captcha
 * run only there; `auth.api.*` skips both. A refusal throws an APIError, as `auth.api.*` does.
 *
 * @spec AUTH-form-rate-limit
 */
export async function postAuth(
	auth: Pick<Auth, "handler">,
	request: Request,
	origin: string,
	path: string,
	input: object,
	extraHeaders: Record<string, string> = {},
): Promise<{ readonly headers: Headers; readonly body: Record<string, unknown> }> {
	const headers = new Headers({ "content-type": "application/json", origin, ...extraHeaders });
	for (const name of FORWARDED) {
		const value = request.headers.get(name);
		if (value) headers.set(name, value);
	}
	const response = await auth.handler(
		new Request(`${origin}/api/auth${path}`, { method: "POST", headers, body: JSON.stringify(input) }),
	);
	const parsed: unknown = await response.json().catch(() => undefined);
	const body = isRecord(parsed) ? parsed : {};
	if (!response.ok) throw new APIError(undefined, body, {}, response.status);
	return { headers: response.headers, body };
}
