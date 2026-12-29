import { ANSWER_MAX_VIDEOS, ANSWER_VIDEO_MAX_BYTES } from "@claimsale/core";
import { createDb, eq, type Db } from "@claimsale/db";
import { commentMedia, comments } from "@claimsale/db/messaging";
import { items, sales } from "@claimsale/db/schema";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { testD1 } from "../../../test/d1.ts";
import { addUser, GPS_MARKER, jpegBytes, memoryStore, mp4Bytes } from "../../../test/fixtures.ts";
import { addAnswerPhoto, addAnswerVideo, ANSWER_MEDIA_LIMIT, byteRange } from "./answer-media.ts";
import { openReports } from "./moderation.ts";
import { itemQuestions, postComment, removeComment, reportComment } from "./questions.ts";

let db: Db;
let store: ReturnType<typeof memoryStore>;
vi.mock("#lib/server/context.ts", () => ({
	db: () => db,
	imageStore: () => store,
	cookieSecret: () => "secret",
}));
const { POST } = await import("../../routes/api/answer-media/+server.ts");
const { GET } = await import("../../routes/api/answer-media/[mediaId]/+server.ts");

const T = 1_800_000_000_000;
const item = { id: "i1", sellerId: "seller" };
const upload = { itemId: "i1", uploaderId: "seller" };
const seller = { id: "seller", emailVerified: true };
const ash = { id: "ash", emailVerified: true };

beforeEach(async () => {
	db = createDb(testD1());
	store = memoryStore();
	for (const name of ["seller", "ash", "misty", "admin"]) await addUser(db, name);
	await db.insert(sales).values({
		id: "s1",
		sellerId: "seller",
		slug: "s1",
		title: "Sale",
		status: "live",
		visibility: "public",
		createdAt: T,
		updatedAt: T,
	});
	for (const id of ["i1", "i2"]) {
		await db.insert(items).values({
			id,
			saleId: "s1",
			sortOrder: 0,
			gameId: "pokemon",
			title: "Charizard",
			priceCents: 100,
			quantity: 1,
			createdAt: T,
			updatedAt: T,
		});
	}
});

const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? "ok" : r.error!.code);
const streamOf = (b: Uint8Array) => new Blob([b as Uint8Array<ArrayBuffer>]).stream();
const video = (b: Uint8Array, length = b.length, now = T) =>
	addAnswerVideo(db, store, upload, streamOf(b), length, now);
async function idOf(result: ReturnType<typeof video>): Promise<string> {
	const r = await result;
	if (!r.ok) throw new Error(r.error.message);
	return r.value.id;
}
const photo = () => idOf(addAnswerPhoto(db, store, upload, jpegBytes(800, 600, { exif: true }), T));
async function question(): Promise<string> {
	const q = await postComment(db, { item, saleStatus: "live", questionId: null }, ash, "The back?", T);
	if (!q.ok) throw new Error(q.error.message);
	return q.value.id;
}
const answer = (who: typeof seller, questionId: string, media: string[], body = "", on = item) =>
	postComment(db, { item: on, saleStatus: "live", questionId }, who, body, T + 1, media);

describe("uploading", () => {
	it("[QA-media-privacy] stores photos and videos without their location", async () => {
		await photo();
		await idOf(video(mp4Bytes({ gps: true })));
		expect(store.objects.size).toBe(2);
		for (const { body } of store.objects.values())
			expect(Buffer.from(body).toString("latin1")).not.toContain(GPS_MARKER);
		const rows = await db.select().from(commentMedia).orderBy(commentMedia.id).all();
		expect(rows).toMatchObject([
			{ kind: "photo", width: 800, height: 600, contentType: "image/jpeg", commentId: null },
			{ kind: "video", width: 1920, height: 1080, contentType: "video/mp4", durationMs: 5000 },
		]);
	});

	it("[QA-media] refuses long, large and unreadable videos and keeps nothing of them", async () => {
		expect(code(await video(mp4Bytes({ seconds: 62 })))).toBe("too_long");
		expect(code(await video(mp4Bytes(), ANSWER_VIDEO_MAX_BYTES + 1))).toBe("too_large");
		expect(code(await video(mp4Bytes(), 0))).toBe("unreadable");
		expect(code(await video(new TextEncoder().encode("<script>alert(1)</script>")))).toBe("unreadable");
		expect(code(await video(mp4Bytes({ dataTrack: true })))).toBe("unreadable");
		expect(store.objects.size).toBe(0);
		expect(await db.select().from(commentMedia).all()).toEqual([]);
	});

	it("[QA-media] limits how much a seller uploads in an hour", async () => {
		for (let i = 0; i < ANSWER_MEDIA_LIMIT.max; i++) await photo();
		expect(code(await video(mp4Bytes()))).toBe("rate_limited");
		expect(code(await video(mp4Bytes(), undefined, T + ANSWER_MEDIA_LIMIT.windowMs))).toBe("ok");
	});
});

describe("answering with them", () => {
	it("[QA-media] an answer can be only a photo and a video, in the order they were added", async () => {
		const q = await question();
		const ids = [await photo(), await idOf(video(mp4Bytes()))];
		expect(code(await answer(seller, q, ids))).toBe("ok");
		const [thread] = await itemQuestions(db, item, { id: null, isSeller: false, isAdmin: false });
		expect(thread!.answers[0]).toMatchObject({
			body: "",
			media: [
				{ id: ids[0], kind: "photo", url: `/api/answer-media/${ids[0]}` },
				{ id: ids[1], kind: "video" },
			],
		});
		// A file belongs to one answer.
		expect(code(await answer(seller, q, ids))).toBe("media_missing");
	});

	it("[QA-media] refuses other people's files, another item's, and too many", async () => {
		const q = await question();
		const one = await photo();
		expect(code(await answer(ash, q, [one], "Mine"))).toBe("media_missing");
		const other = { id: "i2", sellerId: "seller" };
		const q2 = await postComment(db, { item: other, saleStatus: "live", questionId: null }, ash, "Hi", T);
		expect(code(await answer(seller, q2.ok ? q2.value.id : "", [one], "", other))).toBe("media_missing");
		const videos: string[] = [];
		for (let i = 0; i <= ANSWER_MAX_VIDEOS; i++) videos.push(await idOf(video(mp4Bytes())));
		expect(code(await answer(seller, q, videos))).toBe("too_much_media");
		expect(await db.select().from(comments).where(eq(comments.userId, "seller")).all()).toEqual([]);
	});
});

type User = { id: string; role: string; emailVerified: boolean } | null;
const user = (name: string | null): User =>
	name === null ? null : { id: name, role: name === "admin" ? "admin" : "user", emailVerified: true };
const send = async (name: string | null, type = "image/jpeg", body = jpegBytes(80, 60)) => {
	const event = {
		url: new URL("http://localhost/api/answer-media?sale=s1&item=i1"),
		request: new Request("http://localhost/x", {
			method: "POST",
			headers: { "content-type": type, "content-length": String(body.length) },
			body: body as Uint8Array<ArrayBuffer>,
		}),
		locals: { user: user(name) },
	};
	return (await POST(event as unknown as Parameters<typeof POST>[0])).status;
};
const get = async (mediaId: string, name: string | null, range?: string): Promise<Response> => {
	const event = {
		params: { mediaId },
		request: new Request("http://localhost/x", range ? { headers: { range } } : {}),
		locals: { user: user(name) },
		cookies: { get: () => undefined },
	};
	try {
		return await GET(event as unknown as Parameters<typeof GET>[0]);
	} catch (e) {
		return new Response(null, { status: (e as { status: number }).status });
	}
};
const statuses = async (mediaId: string) =>
	Promise.all([null, "ash", "seller", "admin"].map(async (n) => (await get(mediaId, n)).status));

describe("serving", () => {
	it("[QA-media-access] is for the seller until it's posted, then everyone, and admins once removed", async () => {
		const q = await question();
		const media = await photo();
		expect(await statuses(media)).toEqual([404, 404, 200, 200]);
		const posted = await answer(seller, q, [media]);
		expect(await statuses(media)).toEqual([200, 200, 200, 200]);
		expect((await get(media, null)).headers.get("cache-control")).toBe("private, no-store");
		const commentId = posted.ok ? posted.value.id : "";
		await reportComment(db, "i1", "ash", { commentId, reason: "scam", details: "" }, T);
		await removeComment(db, commentId, { id: "seller", isSeller: true, isAdmin: false }, T + 2);
		expect(await statuses(media)).toEqual([404, 404, 404, 200]);
		expect((await openReports(db))[0]!.media).toMatchObject([{ id: media, kind: "photo" }]);
	});

	it("[QA-media-access] a private sale's files need the same access as the sale", async () => {
		const q = await question();
		const media = await photo();
		await answer(seller, q, [media]);
		await db.update(sales).set({ visibility: "private" }).where(eq(sales.id, "s1"));
		expect((await statuses(media)).slice(0, 2)).toEqual([404, 404]);
		expect((await get(media, "seller")).status).toBe(200);
	});

	it("[QA-media-access] serves a video in parts", async () => {
		const file = mp4Bytes();
		const media = await idOf(video(file));
		await answer(seller, await question(), [media]);
		const part = await get(media, null, "bytes=0-1");
		expect(part.status).toBe(206);
		expect(part.headers.get("content-range")).toBe(`bytes 0-1/${file.length}`);
		expect(new Uint8Array(await part.arrayBuffer())).toEqual(file.slice(0, 2));
		expect((await get(media, null, `bytes=${file.length}-`)).status).toBe(416);
	});

	it.each([
		[null, null],
		["bytes=0-", { offset: 0, length: 100 }],
		["bytes=90-200", { offset: 90, length: 10 }],
		["bytes=-10", { offset: 90, length: 10 }],
		["bytes=-0", "unsatisfiable"],
		["bytes=100-", "unsatisfiable"],
		["bytes=5-2", null],
		["bytes=0-1,5-6", null],
		["items=0-1", null],
	])("[QA-media-access] reads the range %s of 100 bytes", (header, expected) => {
		expect(byteRange(header, 100)).toEqual(expected);
	});

	it("[QA-media] only the sale's seller can upload, while they can answer", async () => {
		expect(await send(null)).toBe(401);
		expect(await send("ash")).toBe(404);
		expect(await send("seller")).toBe(201);
		expect(await send("seller", "video/mp4", mp4Bytes())).toBe(201);
		expect(await send("seller", "video/mp4", jpegBytes(80, 60))).toBe(400);
		await db.update(sales).set({ status: "archived" }).where(eq(sales.id, "s1"));
		expect(await send("seller")).toBe(409);
	});
});
