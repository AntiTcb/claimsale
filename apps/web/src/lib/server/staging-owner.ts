import { HANDLE_MAX, PASSWORD_MAX, PASSWORD_MIN, validateHandle } from "@claimsale/core";
import { and, eq, type Db } from "@claimsale/db";
import { authAccounts, users } from "@claimsale/db/schema";
import { uuidv7 } from "uuidv7";

/**
 * The owner's always-available sign-in on staging (TECH_STACK S44). Staging sits behind
 * Cloudflare Access, and its data can be rewound (D1 Time Travel) or cleaned up, so the
 * owner's account is put back whenever that address signs in with the configured password:
 * created if missing, verified, 18+, admin, not banned, with that password.
 *
 * Only where the data is staging's (`staging` and its Worker Previews), and only when both
 * `STAGING_OWNER_EMAIL` and `STAGING_OWNER_PASSWORD` are set. Never in production.
 */

export interface StagingOwner {
	readonly email: string;
	readonly password: string;
}

/** The environments that share staging's data. */
const STAGING_ENVS = new Set(["staging", "preview"]);

/** The owner login for this environment, or undefined where it doesn't apply. */
export function stagingOwnerConfig(
	appEnv: string,
	email: string | undefined,
	password: string | undefined,
): StagingOwner | undefined {
	if (!STAGING_ENVS.has(appEnv) || !email || !password) return undefined;
	// Better Auth would refuse it at sign-in anyway; ignoring it keeps everyone else's sign-in working.
	if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) return undefined;
	return { email: email.trim().toLowerCase(), password };
}

export interface PasswordHasher {
	hash(password: string): Promise<string>;
	verify(input: { hash: string; password: string }): Promise<boolean>;
}

/**
 * Before a password sign-in: if it is the owner's address and password, make sure the
 * account is there and usable. Any other address or password is left alone, so a wrong
 * password still fails as usual and never changes the stored one.
 *
 * @spec AUTH-staging-owner
 */
export async function ensureStagingOwner(
	db: Db,
	owner: StagingOwner | undefined,
	attempt: { email: string; password: string },
	hasher: PasswordHasher,
	now: number = Date.now(),
): Promise<boolean> {
	if (!owner || attempt.email.trim().toLowerCase() !== owner.email || attempt.password !== owner.password) {
		return false;
	}
	const at = new Date(now);
	let user = await db.select().from(users).where(eq(users.email, owner.email)).get();
	if (!user) {
		const id = uuidv7();
		await db.insert(users).values({
			id,
			email: owner.email,
			emailVerified: true,
			displayName: "Owner",
			handle: await freeHandle(db, owner.email),
			ageAttested: "18+",
			ageAttestedAt: at,
			role: "admin",
			createdAt: at,
			updatedAt: at,
		});
		user = await db.select().from(users).where(eq(users.id, id)).get();
		if (!user) throw new Error("staging owner was not created");
	} else if (
		!user.emailVerified ||
		user.ageAttested !== "18+" ||
		user.role !== "admin" ||
		user.bannedAt !== null
	) {
		await db
			.update(users)
			.set({
				emailVerified: true,
				ageAttested: "18+",
				ageAttestedAt: user.ageAttested === "18+" ? user.ageAttestedAt : at,
				role: "admin",
				bannedAt: null,
				bannedReason: null,
				bannedBy: null,
				updatedAt: at,
			})
			.where(eq(users.id, user.id));
	}

	const credential = await db
		.select()
		.from(authAccounts)
		.where(and(eq(authAccounts.userId, user.id), eq(authAccounts.providerId, "credential")))
		.get();
	if (!credential) {
		await db.insert(authAccounts).values({
			id: uuidv7(),
			userId: user.id,
			accountId: user.id,
			providerId: "credential",
			password: await hasher.hash(owner.password),
			createdAt: at,
			updatedAt: at,
		});
	} else if (
		!credential.password ||
		!(await hasher.verify({ hash: credential.password, password: owner.password }))
	) {
		await db
			.update(authAccounts)
			.set({ password: await hasher.hash(owner.password), updatedAt: at })
			.where(eq(authAccounts.id, credential.id));
	}
	return true;
}

/** A handle from the address's local part, if valid and free; otherwise none (onboarding asks). */
async function freeHandle(db: Db, email: string): Promise<string | null> {
	const local = (email.split("@")[0] ?? "").replace(/[^a-z0-9_]/g, "_").slice(0, HANDLE_MAX);
	const checked = validateHandle(local);
	if (!checked.ok) return null;
	const taken = await db.select({ id: users.id }).from(users).where(eq(users.handle, checked.value)).get();
	return taken ? null : checked.value;
}
