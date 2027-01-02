import { createDb, eq, type Db } from "@claimsale/db";
import { authAccounts, sessions, users } from "@claimsale/db/schema";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testD1 } from "../../../test/d1.ts";

const ORIGIN = "http://localhost:8787";
const EMAIL = "ash@example.test";

const context = vi.hoisted(() => ({ auth: undefined as unknown, db: undefined as unknown }));
vi.mock("#lib/server/context.ts", () => ({
	auth: () => context.auth,
	db: () => context.db,
	discordConfigured: () => true,
	stagingOwner: () => undefined,
	billing: () => undefined,
}));

const { createAuth } = await import("./auth.ts");
const login = await import("../../routes/login/+page.server.ts");
const forgot = await import("../../routes/forgot-password/+page.server.ts");
const settings = await import("../../routes/me/settings/+page.server.ts");

let db: Db;
let sent: string[];

beforeEach(async () => {
	db = createDb(testD1());
	sent = [];
	context.db = db;
	context.auth = createAuth({
		db,
		mailer: { mode: "capture", send: async (mail) => void sent.push(mail.subject) },
		origin: ORIGIN,
		secret: "s".repeat(32),
		discord: { clientId: "id", clientSecret: "secret" },
	});
});
afterEach(() => vi.unstubAllGlobals());

async function addUser(emailVerified: boolean) {
	const now = new Date();
	await db
		.insert(users)
		.values({ id: "ash", email: EMAIL, emailVerified, displayName: "Ash", createdAt: now, updatedAt: now });
}

/** Submits a form action `times` times from one address and returns each result. */
async function submit(action: unknown, fields: Record<string, string>, times: number) {
	const results: unknown[] = [];
	for (let i = 0; i < times; i++) {
		const body = new FormData();
		for (const [name, value] of Object.entries(fields)) body.set(name, value);
		const event = {
			request: new Request(`${ORIGIN}/form`, {
				method: "POST",
				headers: { "cf-connecting-ip": "203.0.113.7" },
				body,
			}),
			url: new URL(`${ORIGIN}/form`),
			cookies: { set: vi.fn<() => void>() },
			locals: { user: { id: "ash", email: EMAIL } },
		};
		// oxlint-disable-next-line no-await-in-loop -- attempts are sequential on purpose
		results.push(await (action as (e: typeof event) => Promise<unknown>)(event));
	}
	return results;
}

const TOO_MANY = "Too many attempts. Wait a minute and try again.";

describe("account forms", () => {
	it("[AUTH-form-rate-limit] stops password guesses after 5 a minute", async () => {
		const results = await submit(login.actions["password"], { email: EMAIL, password: "wrong-password" }, 6);
		expect(results[4]).toMatchObject({ data: { message: "That email and password don't match." } });
		expect(results[5]).toMatchObject({ data: { message: TOO_MANY } });
	});

	it("[AUTH-form-rate-limit] sends at most 3 magic links a minute", async () => {
		const results = await submit(login.actions["magic"], { email: EMAIL }, 4);
		expect(results[2]).toMatchObject({ sent: true });
		expect(results[3]).toMatchObject({ data: { message: TOO_MANY } });
		expect(sent).toHaveLength(3);
	});

	it("[AUTH-form-rate-limit] takes at most 3 reset requests a minute", async () => {
		const results = await submit(forgot.actions["default"], { email: EMAIL }, 4);
		expect(results[2]).toMatchObject({ sent: true });
		expect(results[3]).toMatchObject({ status: 429, data: { message: TOO_MANY } });
	});

	it("[AUTH-form-rate-limit] sends at most 3 verification emails a minute", async () => {
		await addUser(false);
		const results = await submit(settings.actions["verify"], {}, 4);
		expect(results[2]).toMatchObject({ sent: true });
		expect(results[3]).toMatchObject({ data: { message: TOO_MANY } });
		expect(sent).toHaveLength(3);
	});
});

async function signInWithDiscord(verified: boolean) {
	vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
		const url = input instanceof Request ? input.url : String(input);
		if (url.includes("/oauth2/token")) return Response.json({ access_token: "t", token_type: "Bearer" });
		return Response.json({
			id: "80351110224678912",
			username: "someone",
			discriminator: "0",
			avatar: null,
			email: EMAIL,
			verified,
		});
	});
	const auth = context.auth as ReturnType<typeof createAuth>;
	const start = await auth.api.signInSocial({
		body: { provider: "discord", callbackURL: "/" },
		returnHeaders: true,
	});
	const state = new URL(start.response.url ?? "").searchParams.get("state");
	const cookie = start.headers
		.getSetCookie()
		.map((c) => c.split(";")[0])
		.join("; ");
	await auth.handler(
		new Request(`${ORIGIN}/api/auth/callback/discord?code=c&state=${state}`, { headers: { cookie } }),
	);
	return {
		linked: (await db.select().from(authAccounts).where(eq(authAccounts.userId, "ash")).all()).length,
		sessions: (await db.select().from(sessions).all()).length,
	};
}

describe("Discord sign-in with the email of an existing account", () => {
	it("[AUTH-discord-link-verified] is refused when Discord hasn't verified the email", async () => {
		await addUser(true);
		expect(await signInWithDiscord(false)).toEqual({ linked: 0, sessions: 0 });
	});

	it("[AUTH-discord-link-verified] links and signs in when Discord has verified it", async () => {
		await addUser(true);
		expect(await signInWithDiscord(true)).toEqual({ linked: 1, sessions: 1 });
	});
});
