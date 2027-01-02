import { PASSWORD_MAX, PASSWORD_MIN } from "@claimsale/core";
import { eq, type Db } from "@claimsale/db";
import { authAccounts, rateLimits, sessions, users, verifications } from "@claimsale/db/schema";
import type { Cookies } from "@sveltejs/kit";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { captcha } from "better-auth/plugins/captcha";
import { magicLink } from "better-auth/plugins/magic-link";
import { uuidv7 } from "uuidv7";
import { magicLinkEmail, passwordResetEmail, verificationEmail } from "./emails.ts";
import type { Mailer } from "./mailer.ts";

/**
 * Better Auth for the web Worker (TECH_STACK S8/S9): email + password with email
 * verification, magic links, password reset, and Discord when its credentials are
 * set. Users and sessions live in D1 (packages/db schema).
 */

export interface AuthDeps {
	readonly db: Db;
	readonly mailer: Mailer;
	/** The site origin, e.g. https://staging.claimsale.net. */
	readonly origin: string;
	readonly secret: string;
	readonly discord?: { readonly clientId: string; readonly clientSecret: string } | undefined;
	/** Turnstile on email sign-up (S41). Without it, email sign-up is off. */
	readonly captcha?: { readonly secretKey: string; readonly siteVerifyUrl?: string } | undefined;
	/**
	 * Throwaway data (local, tests, isolated PR pairs): E2E signs up many accounts from
	 * one address, so the per-address limits are raised there. Never on shared data.
	 */
	readonly throwawayData?: boolean;
}

/** How long a session's cookie copy is trusted before D1 is read again. */
export const SESSION_CACHE_SECONDS = 60;

const COOKIE_PREFIX = "cs";

/** The cookie holding Better Auth's cached session (`session.cookieCache`). */
export function sessionCacheCookieName(origin: string): string {
	return `${origin.startsWith("https://") ? "__Secure-" : ""}${COOKIE_PREFIX}.session_data`;
}

/**
 * Drops the cached session after a write to the user's own profile (handle, age, Facebook…),
 * so the next request reads the user from D1 and caches the new values.
 *
 * @spec AUTH-session-cookie-cache
 */
export function dropSessionCache(origin: string, cookies: Pick<Cookies, "delete">): void {
	cookies.delete(sessionCacheCookieName(origin), { path: "/" });
}

/** Better Auth endpoints that need a Turnstile token in `x-captcha-response`. */
export const CAPTCHA_ENDPOINTS = ["/sign-up/email"];

/** Fields Better Auth may never set from a request body: they go through our own validated forms. */
const text = { type: "string", required: false, input: false } as const;
const date = { type: "date", required: false, input: false } as const;

export function createAuth(deps: AuthDeps) {
	const perMinute = (max: number) => ({ window: 60, max: deps.throwawayData ? 200 : max });
	const send = (mail: Parameters<Mailer["send"]>[0]) => deps.mailer.send(mail);
	return betterAuth({
		appName: "ClaimSale",
		baseURL: deps.origin,
		basePath: "/api/auth",
		secret: deps.secret,
		trustedOrigins: [deps.origin],
		database: drizzleAdapter(deps.db, {
			provider: "sqlite",
			schema: {
				user: users,
				session: sessions,
				account: authAccounts,
				verification: verifications,
				rateLimit: rateLimits,
			},
		}),
		user: {
			fields: { name: "displayName" },
			additionalFields: {
				handle: text,
				ageAttested: text,
				ageAttestedAt: date,
				fbProfileUrl: text,
				country: text,
				// "admin" opens /admin (#lib/server/admin.ts); set with SQL only, never from a request.
				role: text,
			},
		},
		/**
		 * A signed copy of the session and user in a cookie for a minute, so most requests
		 * (and every claim at a go-live rush) skip D1 (WS-N). Our own profile writes drop
		 * the copy with `dropSessionCache`, so the next request reads D1 again.
		 *
		 * @spec AUTH-session-cookie-cache
		 */
		session: {
			cookieCache: { enabled: true, maxAge: SESSION_CACHE_SECONDS },
		},
		account: {
			/**
			 * No `trustedProviders`: a trusted provider may link by an address it never verified,
			 * which would let anyone sign in as the account with that address.
			 *
			 * @spec AUTH-discord-link-verified
			 */
			accountLinking: { enabled: true },
		},
		databaseHooks: {
			session: {
				create: {
					/** @spec ADMIN-ban — a banned account can't start a session by any sign-in method. */
					before: async (session) => {
						const row = await deps.db
							.select({ bannedAt: users.bannedAt })
							.from(users)
							.where(eq(users.id, session.userId))
							.get();
						if (row?.bannedAt) {
							throw new APIError("FORBIDDEN", { code: "ACCOUNT_SUSPENDED", message: "Account suspended" });
						}
					},
				},
			},
		},
		emailAndPassword: {
			enabled: true,
			// @spec AUTH-signup-captcha — no Turnstile configured, no email sign-up (fail closed).
			disableSignUp: deps.captcha === undefined,
			minPasswordLength: PASSWORD_MIN,
			maxPasswordLength: PASSWORD_MAX,
			// D20: verification is needed to claim, not to sign in.
			requireEmailVerification: false,
			revokeSessionsOnPasswordReset: true,
			sendResetPassword: ({ user, url }) => send(passwordResetEmail(user.email, url)),
		},
		emailVerification: {
			sendOnSignUp: true,
			autoSignInAfterVerification: true,
			sendVerificationEmail: ({ user, url }) => send(verificationEmail(user.email, url)),
		},
		socialProviders: deps.discord
			? { discord: { clientId: deps.discord.clientId, clientSecret: deps.discord.clientSecret } }
			: {},
		plugins: [
			magicLink({
				expiresIn: 5 * 60,
				sendMagicLink: ({ email, url }) => send(magicLinkEmail(email, url)),
			}),
			// Runs in the router (auth.handler), so the sign-up form goes through signUpWithCaptcha.
			...(deps.captcha
				? [
						captcha({
							provider: "cloudflare-turnstile",
							secretKey: deps.captcha.secretKey,
							endpoints: CAPTCHA_ENDPOINTS,
							...(deps.captcha.siteVerifyUrl ? { siteVerifyURLOverride: deps.captcha.siteVerifyUrl } : {}),
						}),
					]
				: []),
		],
		rateLimit: {
			enabled: true,
			storage: "database",
			window: 60,
			max: 100,
			customRules: {
				"/sign-in/email": perMinute(5),
				"/sign-up/email": perMinute(5),
				"/sign-in/magic-link": perMinute(3),
				"/request-password-reset": perMinute(3),
				"/send-verification-email": perMinute(3),
			},
		},
		advanced: {
			cookiePrefix: COOKIE_PREFIX,
			useSecureCookies: deps.origin.startsWith("https://"),
			database: { generateId: () => uuidv7() },
			// Workers see the client address in this header.
			ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
		},
		telemetry: { enabled: false },
	});
}

/** Only for environments with throwaway data; staging and production must set the secret. */
const LOCAL_SECRET = "claimsale-local-development-secret-not-for-deployed-workers";

export function authSecret(appEnv: string, secret: string | undefined): string {
	if (secret) return secret;
	if (appEnv === "local" || appEnv === "test") return LOCAL_SECRET;
	throw new Error("BETTER_AUTH_SECRET is not set");
}

export type Auth = ReturnType<typeof createAuth>;
export type SessionUser = Auth["$Infer"]["Session"]["user"];
