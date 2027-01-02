import type { Auth } from "./auth.ts";
import { postAuth } from "./auth-post.ts";
import { authCodeMessage, authErrorMessage, isApiError } from "./forms.ts";

/**
 * Email sign-up from the form action, through the router (see `postAuth`) with the widget's
 * token in `x-captcha-response`. The API endpoint and the form share one check.
 *
 * @spec AUTH-signup-captcha — sign-up through the form needs a passing Turnstile check.
 */

export interface SignUpInput {
	readonly name: string;
	readonly email: string;
	readonly password: string;
	readonly callbackURL: string;
}

export type SignUpResult =
	| { readonly ok: true; readonly userId: string; readonly headers: Headers }
	| { readonly ok: false; readonly message: string };

function prop(value: unknown, key: string): unknown {
	return typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
}

export async function signUpWithCaptcha(
	auth: Pick<Auth, "handler">,
	request: Request,
	origin: string,
	input: SignUpInput,
	captchaToken: string,
): Promise<SignUpResult> {
	try {
		const { headers, body } = await postAuth(
			auth,
			request,
			origin,
			"/sign-up/email",
			input,
			captchaToken ? { "x-captcha-response": captchaToken } : {},
		);
		const userId = prop(body["user"], "id");
		if (typeof userId !== "string") return { ok: false, message: authCodeMessage(500, undefined) };
		return { ok: true, userId, headers };
	} catch (error) {
		if (isApiError(error)) return { ok: false, message: authErrorMessage(error) };
		throw error;
	}
}
