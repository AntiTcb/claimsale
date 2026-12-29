import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GPS_MARKER, mp4Bytes, VIDEO_SAMPLES } from "../../../test/fixtures.ts";
import { Mp4Error, Mp4Scrubber, prepareMp4 } from "./mp4.ts";

const text = (b: Uint8Array) => Buffer.from(b).toString("latin1");
const real = () => new Uint8Array(readFileSync(new URL("../../../e2e/answer-clip.mp4", import.meta.url)));

/** Runs a file through the streaming pass in chunks of `size` bytes. */
function stream(file: Uint8Array, size: number) {
	const scrubber = new Mp4Scrubber();
	const out: Uint8Array[] = [];
	for (let at = 0; at < file.length; at += size) out.push(...scrubber.push(file.slice(at, at + size)));
	const info = scrubber.finish();
	return { info, bytes: new Uint8Array(Buffer.concat(out)) };
}

describe("cleaning a video", () => {
	it.each([1, 7, 64, 100_000])(
		"[QA-media-privacy] the Worker's pass removes the location in chunks of %i bytes and moves nothing",
		(size) => {
			const file = mp4Bytes({ gps: true });
			expect(text(file)).toContain(GPS_MARKER);
			const cleaned = stream(file, size);
			expect(cleaned.bytes.length).toBe(file.length);
			expect(text(cleaned.bytes)).not.toContain(GPS_MARKER);
			expect(text(cleaned.bytes).indexOf(VIDEO_SAMPLES)).toBe(text(file).indexOf(VIDEO_SAMPLES));
			expect(cleaned.info).toEqual({ durationMs: 5000, width: 1920, height: 1080 });
		},
	);

	it("[QA-media-privacy] the browser's pass removes a GPS track with its samples, which the Worker refuses", () => {
		const file = mp4Bytes({ dataTrack: true });
		expect(() => stream(file, 50)).toThrow(/extra data tracks/);
		prepareMp4(file);
		expect(text(file)).not.toContain(GPS_MARKER);
		expect(text(file)).toContain(VIDEO_SAMPLES);
		expect(stream(file, 50).info.durationMs).toBe(5000);
	});

	it("[QA-media-privacy] cleans a real file, leaving picture and sound as they were", () => {
		const file = real();
		expect(text(file)).toContain("47.6062");
		const cleaned = stream(file, 1000);
		expect(text(cleaned.bytes)).not.toContain("47.6062");
		expect(cleaned.info).toMatchObject({ width: 360, height: 640 });
		const mdat = (b: Uint8Array) => {
			const at = text(b).indexOf("mdat") - 4;
			return text(b.subarray(at, at + new DataView(b.buffer, b.byteOffset).getUint32(at)));
		};
		expect(mdat(cleaned.bytes)).toBe(mdat(file));
	});

	it("[QA-media] gives a portrait video's size as it is shown", () => {
		expect(prepareMp4(mp4Bytes({ portrait: true }))).toMatchObject({ width: 1080, height: 1920 });
	});

	it("[QA-media] refuses what isn't a whole MP4", () => {
		const file = mp4Bytes();
		const bad = [
			new Uint8Array(0),
			new TextEncoder().encode("<html>not a video</html>"),
			file.slice(0, -10),
			file.slice(20),
			mp4Bytes({ seconds: 0 }),
		];
		for (const b of bad) {
			expect(() => stream(b.slice(), 16)).toThrow(Mp4Error);
			expect(() => prepareMp4(b.slice())).toThrow(Mp4Error);
		}
	});
});
