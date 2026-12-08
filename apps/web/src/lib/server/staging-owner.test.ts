import { createDb, eq, type Db } from "@claimsale/db";
import { authAccounts, users } from "@claimsale/db/schema";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { testD1 } from "../../../test/d1.ts";
import { createAuth, type Auth } from "./auth.ts";
import type { Mailer } from "./mailer.ts";
import {
	ensureStagingOwner,
	stagingOwnerConfig,
	type PasswordHasher,
	type StagingOwner,
} from "./staging-owner.ts";

const OWNER: StagingOwner = { email: "owner@example.test", password: "owner-password" };
const mailer: Mailer = { mode: "capture", send: vi.fn<Mailer["send"]>(async () => undefined) };

let db: Db;
let auth: Auth;
let hasher: PasswordHasher;

beforeEach(async () => {
	db = createDb(testD1());
	auth = createAuth({ db, mailer, origin: "https://staging.example.test", secret: "s".repeat(32) });
	hasher = (await auth.$context).password;
});

const signIn = (email: string, password: string) =>
	auth.api.signInEmail({ body: { email, password }, headers: new Headers() });

const owner = () => db.select().from(users).where(eq(users.email, OWNER.email)).get();

describe("stagingOwnerConfig", () => {
	it("[AUTH-staging-owner] applies only on staging data, with both secrets and a valid password", () => {
		expect(stagingOwnerConfig("staging", " Owner@Example.test ", "owner-password")).toEqual(OWNER);
		expect(stagingOwnerConfig("preview", OWNER.email, OWNER.password)).toEqual(OWNER);
		expect(stagingOwnerConfig("production", OWNER.email, OWNER.password)).toBeUndefined();
		expect(stagingOwnerConfig("local", OWNER.email, OWNER.password)).toBeUndefined();
		expect(stagingOwnerConfig("staging", undefined, OWNER.password)).toBeUndefined();
		expect(stagingOwnerConfig("staging", OWNER.email, undefined)).toBeUndefined();
		expect(stagingOwnerConfig("staging", OWNER.email, "short")).toBeUndefined();
	});
});

describe("ensureStagingOwner", () => {
	it("[AUTH-staging-owner] creates a verified 18+ admin account that Better Auth signs in", async () => {
		await expect(signIn(OWNER.email, OWNER.password)).rejects.toThrow("Invalid email or password");

		expect(
			await ensureStagingOwner(db, OWNER, { email: "OWNER@example.test", password: OWNER.password }, hasher),
		).toBe(true);

		const user = await owner();
		expect(user).toMatchObject({
			emailVerified: true,
			ageAttested: "18+",
			role: "admin",
			handle: "owner",
			bannedAt: null,
		});
		const result = await signIn(OWNER.email, OWNER.password);
		expect(result.user.email).toBe(OWNER.email);
	});

	it("[AUTH-staging-owner] puts back a changed password, a ban and a lost admin role", async () => {
		await ensureStagingOwner(db, OWNER, OWNER, hasher);
		const user = await owner();
		if (!user) throw new Error("no owner");
		await db
			.update(users)
			.set({ role: "user", emailVerified: false, bannedAt: new Date(), bannedReason: "x" })
			.where(eq(users.id, user.id));
		await db
			.update(authAccounts)
			.set({ password: await hasher.hash("someone-elses-password") })
			.where(eq(authAccounts.userId, user.id));

		await ensureStagingOwner(db, OWNER, OWNER, hasher);

		expect(await owner()).toMatchObject({
			role: "admin",
			emailVerified: true,
			bannedAt: null,
			bannedReason: null,
		});
		expect((await signIn(OWNER.email, OWNER.password)).user.id).toBe(user.id);
		const accounts = await db.select().from(authAccounts).where(eq(authAccounts.userId, user.id)).all();
		expect(accounts).toHaveLength(1);
	});

	it("[AUTH-staging-owner] adds a password to an owner who signed up another way, keeping a taken handle free", async () => {
		const at = new Date();
		await db.insert(users).values({
			id: "other",
			email: "x@example.test",
			displayName: "X",
			handle: "owner",
			createdAt: at,
			updatedAt: at,
		});

		await ensureStagingOwner(db, OWNER, OWNER, hasher);
		expect((await owner())?.handle).toBeNull();

		// Existing account without a credential (e.g. a magic-link sign-up).
		await db.delete(authAccounts);
		await ensureStagingOwner(db, OWNER, OWNER, hasher);
		expect((await signIn(OWNER.email, OWNER.password)).user.email).toBe(OWNER.email);
	});

	it("[AUTH-staging-owner] leaves other addresses, wrong passwords and production alone", async () => {
		expect(
			await ensureStagingOwner(db, OWNER, { email: OWNER.email, password: "wrong-password" }, hasher),
		).toBe(false);
		expect(
			await ensureStagingOwner(db, OWNER, { email: "x@example.test", password: OWNER.password }, hasher),
		).toBe(false);
		expect(await ensureStagingOwner(db, undefined, OWNER, hasher)).toBe(false);
		expect(await owner()).toBeUndefined();

		// A wrong password never replaces the stored one.
		await ensureStagingOwner(db, OWNER, OWNER, hasher);
		await ensureStagingOwner(db, OWNER, { email: OWNER.email, password: "wrong-password" }, hasher);
		expect((await signIn(OWNER.email, OWNER.password)).user.email).toBe(OWNER.email);
	});
});
