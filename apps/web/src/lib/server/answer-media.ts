import {
	ANSWER_VIDEO_MAX_BYTES,
	ANSWER_VIDEO_MAX_SECONDS,
	ok,
	reject,
	type AnswerMediaKind,
	type Millis,
	type Rejection,
	type Result,
	type SaleGate,
} from "@claimsale/core";
import { and, asc, eq, isNull, type Db } from "@claimsale/db";
import { commentMedia, comments } from "@claimsale/db/messaging";
import { items, sales } from "@claimsale/db/schema";
import { uuidv7 } from "uuidv7";
import { Mp4Error, Mp4Scrubber, type VideoInfo } from "#lib/media/mp4.ts";
import { answerMediaUrl, type AnswerMediaView } from "#lib/questions.ts";
import { sanitizeImage } from "./image-sanitize.ts";
import type { ImageStore } from "./images.ts";
import { consume, type Limit } from "./rate-limit.ts";

/**
 * Photos and videos on the seller's Q&A answers (QA-media). Each file is uploaded on its own
 * before the answer is posted, then `postComment` ties it to the answer. Callers have checked
 * that the uploader is the item's seller.
 */

/** Uploads per seller per hour: ten answers with as much as one can hold. */
export const ANSWER_MEDIA_LIMIT: Limit = { windowMs: 3_600_000, max: 150 };

export type AnswerMediaRejection = Rejection<"rate_limited" | "too_large" | "too_long" | "unreadable">;
type Uploaded = Result<{ id: string; kind: AnswerMediaKind }, AnswerMediaRejection>;

interface Upload {
	readonly itemId: string;
	readonly uploaderId: string;
}

const limited = () => reject("rate_limited", "You've uploaded a lot. Try again later.");
const allowed = (db: Db, uploaderId: string, now: Millis) =>
	consume(db, `answer-media:${uploaderId}`, ANSWER_MEDIA_LIMIT, now);

async function record(
	db: Db,
	store: ImageStore,
	row: Omit<typeof commentMedia.$inferInsert, "commentId">,
): Promise<Uploaded> {
	try {
		await db.insert(commentMedia).values(row);
	} catch (error) {
		await store.delete(row.r2Key);
		throw error;
	}
	return ok({ id: row.id, kind: row.kind });
}

/** @spec QA-media-privacy — EXIF and GPS are removed here too, whatever the browser sent. */
export async function addAnswerPhoto(
	db: Db,
	store: ImageStore,
	upload: Upload,
	bytes: Uint8Array,
	now: Millis,
): Promise<Uploaded> {
	const clean = sanitizeImage(bytes);
	if (!clean.ok) {
		return clean.error === "too_large"
			? reject("too_large", "Photos can be up to 5 MB")
			: reject("unreadable", "Add JPEG or WebP photos");
	}
	if (!(await allowed(db, upload.uploaderId, now))) return limited();
	const { type, width, height } = clean.value;
	const id = uuidv7();
	const r2Key = `answers/${upload.itemId}/${id}.${type === "image/webp" ? "webp" : "jpg"}`;
	await store.put(r2Key, clean.value.bytes, { httpMetadata: { contentType: type } });
	return record(db, store, {
		id,
		...upload,
		kind: "photo",
		r2Key,
		contentType: type,
		bytes: clean.value.bytes.byteLength,
		width,
		height,
		createdAt: now,
	});
}

/** R2 only takes streams of a known length; Node (the unit tests) has no such class. */
const sized = (stream: ReadableStream<Uint8Array>, length: number): ReadableStream<Uint8Array> =>
	typeof FixedLengthStream === "undefined" ? stream : stream.pipeThrough(new FixedLengthStream(length));

/**
 * Streams a video into R2, so its size never matters to the Worker's memory. What it is (length,
 * size on screen) is only known at the end, because phones write the index last.
 *
 * @spec QA-media-privacy — cleaned on the way through.
 * @spec QA-media — at most ANSWER_VIDEO_MAX_SECONDS and ANSWER_VIDEO_MAX_BYTES.
 */
export async function addAnswerVideo(
	db: Db,
	store: ImageStore,
	upload: Upload,
	body: ReadableStream<Uint8Array>,
	length: number,
	now: Millis,
): Promise<Uploaded> {
	if (!Number.isSafeInteger(length) || length <= 0)
		return reject("unreadable", "This video couldn't be read. Try again.");
	if (length > ANSWER_VIDEO_MAX_BYTES)
		return reject("too_large", `Videos can be up to ${ANSWER_VIDEO_MAX_BYTES / 1_000_000} MB`);
	if (!(await allowed(db, upload.uploaderId, now))) return limited();

	const scrubber = new Mp4Scrubber();
	let info: VideoInfo | null = null;
	let failed: Mp4Error | null = null;
	const guard = <A>(work: () => A): A => {
		try {
			return work();
		} catch (error) {
			if (error instanceof Mp4Error) failed = error;
			throw error;
		}
	};
	const cleaned = body.pipeThrough(
		new TransformStream<Uint8Array, Uint8Array>({
			transform: (chunk, controller) => {
				for (const part of guard(() => scrubber.push(chunk))) controller.enqueue(part);
			},
			flush: () => {
				info = guard(() => scrubber.finish());
			},
		}),
	);
	const id = uuidv7();
	const r2Key = `answers/${upload.itemId}/${id}.mp4`;
	// MOV files from phones hold the same streams; browsers only play them when called MP4.
	const contentType = "video/mp4";
	try {
		await store.put(r2Key, sized(cleaned, length), { httpMetadata: { contentType } });
	} catch (error) {
		// Read through a function: TypeScript doesn't see the assignments in the callbacks.
		const reason = ((): Mp4Error | null => failed)();
		if (reason) return reject("unreadable", reason.message);
		throw error;
	}
	const video = ((): VideoInfo | null => info)();
	// A second of slack: phones round, and stop a little late.
	if (!video || video.durationMs > (ANSWER_VIDEO_MAX_SECONDS + 1) * 1000) {
		await store.delete(r2Key);
		return video
			? reject("too_long", `Videos can be up to ${ANSWER_VIDEO_MAX_SECONDS} seconds`)
			: reject("unreadable", "This video couldn't be read. Try again.");
	}
	return record(db, store, {
		id,
		...upload,
		kind: "video",
		r2Key,
		contentType,
		bytes: length,
		width: video.width,
		height: video.height,
		durationMs: video.durationMs,
		createdAt: now,
	});
}

/** The photos and videos of an item's shown answers, by comment. */
export async function mediaByComment(db: Db, itemId: string): Promise<Map<string, AnswerMediaView[]>> {
	const rows = await db
		.select({
			id: commentMedia.id,
			commentId: commentMedia.commentId,
			kind: commentMedia.kind,
			width: commentMedia.width,
			height: commentMedia.height,
		})
		.from(commentMedia)
		.innerJoin(comments, eq(comments.id, commentMedia.commentId))
		.where(and(eq(commentMedia.itemId, itemId), isNull(comments.deletedAt)))
		.orderBy(asc(commentMedia.id))
		.all();
	return groupMedia(rows);
}

export function groupMedia(
	rows: ReadonlyArray<Omit<AnswerMediaView, "url"> & { commentId: string | null }>,
): Map<string, AnswerMediaView[]> {
	const out = new Map<string, AnswerMediaView[]>();
	for (const { commentId, ...m } of rows) {
		if (commentId === null) continue;
		out.set(commentId, [...(out.get(commentId) ?? []), { ...m, url: answerMediaUrl(m.id) }]);
	}
	return out;
}

export interface StoredAnswerMedia {
	readonly r2Key: string;
	readonly contentType: string;
	readonly bytes: number;
	readonly uploaderId: string;
	/** On an answer that is still shown. */
	readonly shown: boolean;
	/** Uploaded, but its answer isn't posted yet. */
	readonly unposted: boolean;
	readonly sale: Pick<SaleGate, "status" | "visibility" | "sellerId"> & { readonly id: string };
}

export async function findAnswerMedia(db: Db, mediaId: string): Promise<StoredAnswerMedia | undefined> {
	const row = await db
		.select({
			r2Key: commentMedia.r2Key,
			contentType: commentMedia.contentType,
			bytes: commentMedia.bytes,
			uploaderId: commentMedia.uploaderId,
			commentId: commentMedia.commentId,
			deletedAt: comments.deletedAt,
			saleId: sales.id,
			sellerId: sales.sellerId,
			status: sales.status,
			visibility: sales.visibility,
		})
		.from(commentMedia)
		.innerJoin(items, eq(items.id, commentMedia.itemId))
		.innerJoin(sales, eq(sales.id, items.saleId))
		.leftJoin(comments, eq(comments.id, commentMedia.commentId))
		.where(eq(commentMedia.id, mediaId))
		.get();
	if (!row) return undefined;
	const { saleId, sellerId, status, visibility, commentId, deletedAt, ...media } = row;
	return {
		...media,
		shown: commentId !== null && deletedAt === null,
		unposted: commentId === null,
		sale: { id: saleId, sellerId, status, visibility },
	};
}

/** The files a seller uploaded for this item and hasn't posted yet, out of `ids`. */
export async function unpostedMedia(
	db: Db,
	upload: Upload,
	ids: readonly string[],
): Promise<Array<{ id: string; kind: AnswerMediaKind }>> {
	const rows = await db
		.select({ id: commentMedia.id, kind: commentMedia.kind })
		.from(commentMedia)
		.where(
			and(
				eq(commentMedia.itemId, upload.itemId),
				eq(commentMedia.uploaderId, upload.uploaderId),
				isNull(commentMedia.commentId),
			),
		)
		.all();
	return rows.filter((r) => ids.includes(r.id));
}

/**
 * The part of a file a `Range` header asks for: null for all of it (no header, or one we don't
 * serve in parts), or "unsatisfiable". Safari plays a video only from a server that does this.
 */
export function byteRange(
	header: string | null,
	size: number,
): { offset: number; length: number } | "unsatisfiable" | null {
	const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? "");
	if (!match || (match[1] === "" && match[2] === "")) return null;
	const [first, last] = [match[1]!, match[2]!];
	if (first === "") {
		const length = Math.min(Number(last), size);
		return length === 0 ? "unsatisfiable" : { offset: size - length, length };
	}
	const offset = Number(first);
	const end = last === "" ? size - 1 : Math.min(Number(last), size - 1);
	if (last !== "" && Number(last) < offset) return null;
	return offset >= size ? "unsatisfiable" : { offset, length: end - offset + 1 };
}
