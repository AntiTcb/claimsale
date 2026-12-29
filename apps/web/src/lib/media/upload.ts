import { ANSWER_VIDEO_MAX_BYTES, ANSWER_VIDEO_MAX_SECONDS, type AnswerMediaKind } from "@claimsale/core";
import { preparePhoto } from "#lib/images/resize.ts";
import { prepareMp4 } from "./mp4.ts";

/** Prepares and uploads the photos and videos of a seller's answer, in the browser (QA-media). */

export class MediaError extends Error {
	override readonly name = "MediaError";
}

/** Windows reports no type for some `.mov` files, so the name counts too. */
export const kindOf = (file: File): AnswerMediaKind =>
	file.type.startsWith("video/") || /\.(mp4|m4v|mov)$/i.test(file.name) ? "video" : "photo";

/**
 * Checks a video's length and size, and takes the location out before it leaves the device.
 *
 * @spec QA-media-privacy
 */
export async function prepareVideo(file: Blob): Promise<Blob> {
	if (file.size > ANSWER_VIDEO_MAX_BYTES) {
		const mb = ANSWER_VIDEO_MAX_BYTES / 1024 / 1024;
		throw new MediaError(`This video is over ${mb} MB. Film a shorter one, or in 1080p instead of 4K.`);
	}
	const bytes = new Uint8Array(await file.arrayBuffer());
	const { durationMs } = prepareMp4(bytes);
	if (durationMs > (ANSWER_VIDEO_MAX_SECONDS + 1) * 1000)
		throw new MediaError(`Videos can be up to ${ANSWER_VIDEO_MAX_SECONDS} seconds.`);
	return new Blob([bytes], { type: "video/mp4" });
}

const textOf = (body: unknown, key: string): string | undefined => {
	const value: unknown = typeof body === "object" && body !== null ? Reflect.get(body, key) : undefined;
	return typeof value === "string" ? value : undefined;
};

/** Uploads one file and gives back its ID. `fetch` can't report progress, so this uses XHR. */
export async function uploadAnswerFile(
	target: { saleId: string; itemId: string },
	file: File,
	onprogress: (percent: number) => void,
): Promise<string> {
	const body = kindOf(file) === "video" ? await prepareVideo(file) : (await preparePhoto(file)).blob;
	return new Promise((resolve, reject) => {
		const xhr = new XMLHttpRequest();
		const failed = () => reject(new MediaError("The upload failed. Try again."));
		xhr.upload.addEventListener("progress", (e) => {
			if (e.lengthComputable) onprogress(Math.round((e.loaded / e.total) * 100));
		});
		xhr.addEventListener("error", failed);
		xhr.addEventListener("load", () => {
			let reply: unknown = null;
			try {
				reply = JSON.parse(xhr.responseText);
			} catch {
				return failed();
			}
			const id = textOf(reply, "id");
			if (xhr.status === 201 && id) resolve(id);
			else reject(new MediaError(textOf(reply, "message") ?? "The upload failed. Try again."));
		});
		xhr.open(
			"POST",
			`/api/answer-media?${new URLSearchParams({ sale: target.saleId, item: target.itemId })}`,
		);
		xhr.setRequestHeader("content-type", body.type);
		xhr.send(body);
	});
}
