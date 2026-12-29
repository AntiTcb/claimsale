import { createDb, type Db } from "@claimsale/db";
import { env } from "cloudflare:workers";
import { authSecret, createAuth, type Auth } from "./auth.ts";
import { makeBilling, type Billing } from "./billing.ts";
import { rpcEngine, type Engine } from "./engine.ts";
import type { ImageStore } from "./images.ts";
import { invoiceCommands, type InvoiceCommands } from "./invoices.ts";
import { makeMailer, type Mailer } from "./mailer.ts";
import type { NotifyRpc } from "./notify-rpc.ts";
import { stagingOwnerConfig, type StagingOwner } from "./staging-owner.ts";
import { turnstileConfig, type TurnstileConfig } from "./turnstile.ts";

/**
 * Per-isolate services wired to `cloudflare:workers` bindings. Kept thin: the
 * logic lives in auth.ts, mailer.ts and users.ts, which take these as arguments.
 */

type OptionalSecret =
	| "DISCORD_CLIENT_ID"
	| "DISCORD_CLIENT_SECRET"
	| "TURNSTILE_SECRET_KEY"
	| "STRIPE_SECRET_KEY"
	| "STRIPE_WEBHOOK_SECRET"
	| "STAGING_OWNER_EMAIL"
	| "STAGING_OWNER_PASSWORD";

/** Optional secrets, set in `.dev.vars` or as Worker secrets, absent by default. */
function optional(name: OptionalSecret): string | undefined {
	const value: unknown = Reflect.get(env, name);
	return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/** `local`, `test`, `preview`, `staging` or `production`. */
export function appEnv(): string {
	return env.APP_ENV;
}

export function db(): Db {
	return createDb(env.DB);
}

/** Seller photos in R2 (private; served through /api/images/[imageId]). */
export function imageStore(): ImageStore {
	return env.IMAGES;
}

/** The same bucket, for cached share images under `og/` (WS-L2, SHARE-cache-version). */
export function shareImageStore(): R2Bucket {
	return env.IMAGES;
}

/** The sale engine: the SaleEngine Durable Object over the ENGINE service binding (RPC). */
export function engine(): Engine {
	return rpcEngine(env.ENGINE);
}

/** The engine Worker's RPC binding for the catalog type-ahead, item import batches and exports. */
export function engineRpc(): Pick<
	Env["ENGINE"],
	"searchCatalog" | "applyImportBatch" | "requestExport" | "requestAccountExport"
> {
	return env.ENGINE;
}

/** The engine's notification RPC (messages, invite lists; WS-K). */
export function notifyRpc(): NotifyRpc {
	return env.ENGINE;
}

/** Invoice commands through the sale engine (WS-J). */
export function invoiceEngine(): InvoiceCommands {
	return invoiceCommands(env.ENGINE);
}

/** The key for sale unlock cookies (shared with Better Auth's signing secret). */
export function cookieSecret(): string {
	return authSecret(env.APP_ENV, env.BETTER_AUTH_SECRET);
}

export function mailer(): Mailer {
	return makeMailer({ mode: env.MAILER, from: env.MAIL_FROM, binding: env.EMAIL, db: db() });
}

export function turnstile(): TurnstileConfig | undefined {
	return turnstileConfig(env.TURNSTILE_SITE_KEY, optional("TURNSTILE_SECRET_KEY"));
}

/** The owner's always-available staging sign-in (TECH_STACK S44); undefined elsewhere. */
export function stagingOwner(): StagingOwner | undefined {
	return stagingOwnerConfig(env.APP_ENV, optional("STAGING_OWNER_EMAIL"), optional("STAGING_OWNER_PASSWORD"));
}

/** Stripe Billing (S19), or undefined while a key is missing: then Pro can't be bought (BILL-off). */
export function billing(): Billing | undefined {
	billingInstance ??= makeBilling(optional("STRIPE_SECRET_KEY"), optional("STRIPE_WEBHOOK_SECRET"));
	return billingInstance;
}
/** One per isolate, so its copy of the price list is reused. */
let billingInstance: Billing | undefined;

export function discordConfigured(): boolean {
	return optional("DISCORD_CLIENT_ID") !== undefined && optional("DISCORD_CLIENT_SECRET") !== undefined;
}

const instances = new Map<string, Auth>();

/** One Better Auth instance per origin (a Worker can be reached on several hostnames). */
export function auth(origin: string): Auth {
	let instance = instances.get(origin);
	if (!instance) {
		const clientId = optional("DISCORD_CLIENT_ID");
		const clientSecret = optional("DISCORD_CLIENT_SECRET");
		const captcha = turnstile();
		instance = createAuth({
			db: db(),
			mailer: mailer(),
			origin,
			secret: authSecret(env.APP_ENV, env.BETTER_AUTH_SECRET),
			discord: clientId && clientSecret ? { clientId, clientSecret } : undefined,
			captcha: captcha ? { secretKey: captcha.secretKey } : undefined,
			throwawayData: outboxEnabled(),
		});
		instances.set(origin, instance);
	}
	return instance;
}

/** Test endpoints are only on where nothing real is sent and the data is throwaway. */
const sharedData = () => env.APP_ENV === "production" || env.APP_ENV === "staging";

/** Whether the test-only outbox endpoint is on: captured mail, and never on shared data. */
export function outboxEnabled(): boolean {
	return env.MAILER === "capture" && !sharedData();
}
