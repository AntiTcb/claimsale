import { MAX_PUSH_DEVICES } from "@claimsale/core";
import { createDb, eq, type Db } from "@claimsale/db";
import { pushSubscriptions } from "@claimsale/db/messaging";
import { sessions } from "@claimsale/db/schema";
import { beforeEach, describe, expect, it } from "vitest";
import { testD1 } from "../../../test/d1.ts";
import { addUser } from "../../../test/fixtures.ts";
import { pushPublicKey, removePushDevice, savePushDevice, sessionEndpoint } from "./push.ts";

const keys = (n: number | string) => ({
	endpoint: `https://web.push.apple.com/${n}`,
	p256dh: "p",
	auth: "a",
});
let db: Db;
const signIn = (id: string, userId: string) =>
	db.insert(sessions).values({
		id,
		userId,
		token: id,
		expiresAt: new Date(9e12),
		createdAt: new Date(1),
		updatedAt: new Date(1),
	});
const devicesOf = (userId: string) =>
	db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId)).all();

beforeEach(async () => {
	db = createDb(testD1());
	for (const id of ["ash", "misty"]) {
		await addUser(db, id);
		await signIn(`s-${id}`, id);
	}
});

describe("a user's push devices", () => {
	it("[PUSH-session] belong to the session, and end with it", async () => {
		expect(await savePushDevice(db, { userId: "ash", sessionId: "s-ash" }, keys(1), 1)).toBe(true);
		expect(await sessionEndpoint(db, "s-ash")).toBe(keys(1).endpoint);
		await db.delete(sessions).where(eq(sessions.id, "s-ash"));
		expect(await devicesOf("ash")).toEqual([]);
	});

	it("[PUSH-session] a browser belongs to the last account that turned push on", async () => {
		await savePushDevice(db, { userId: "ash", sessionId: "s-ash" }, keys(1), 1);
		await savePushDevice(db, { userId: "misty", sessionId: "s-misty" }, keys(1), 2);
		expect(await devicesOf("ash")).toEqual([]);
		expect(await devicesOf("misty")).toHaveLength(1);
	});

	it("[PUSH-session] an ended session, or someone else's, stores nothing", async () => {
		expect(await savePushDevice(db, { userId: "ash", sessionId: "ended" }, keys(1), 1)).toBe(false);
		expect(await savePushDevice(db, { userId: "ash", sessionId: "s-misty" }, keys(1), 1)).toBe(false);
		expect(await devicesOf("ash")).toEqual([]);
	});

	it("[PUSH-session] subscribing again replaces the session's old one; the oldest device goes past the cap", async () => {
		await savePushDevice(db, { userId: "ash", sessionId: "s-ash" }, keys("old"), 1);
		await savePushDevice(db, { userId: "ash", sessionId: "s-ash" }, keys("new"), 2);
		expect((await devicesOf("ash")).map((d) => d.endpoint)).toEqual([keys("new").endpoint]);
		for (let i = 0; i < MAX_PUSH_DEVICES; i++) {
			await signIn(`s${i}`, "ash");
			await savePushDevice(db, { userId: "ash", sessionId: `s${i}` }, keys(i), 10 + i);
		}
		const left = (await devicesOf("ash")).map((d) => d.endpoint);
		expect(left).toHaveLength(MAX_PUSH_DEVICES);
		expect(left).not.toContain(keys("new").endpoint);
	});

	it("only the owner can remove one", async () => {
		await savePushDevice(db, { userId: "ash", sessionId: "s-ash" }, keys(1), 1);
		await removePushDevice(db, "misty", keys(1).endpoint);
		expect(await devicesOf("ash")).toHaveLength(1);
		await removePushDevice(db, "ash", keys(1).endpoint);
		expect(await devicesOf("ash")).toEqual([]);
	});
});

it("[PUSH-off] an engine that can't be reached means push isn't offered", async () => {
	expect(await pushPublicKey({ pushPublicKey: async () => "key" })).toBe("key");
	expect(await pushPublicKey({ pushPublicKey: () => Promise.reject(new Error("down")) })).toBeNull();
});
