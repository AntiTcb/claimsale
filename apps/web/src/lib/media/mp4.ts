/**
 * Takes the personal data out of an MP4 or QuickTime video without re-encoding it. Phones write
 * the place a video was filmed into it (`udta`/`meta` boxes, timed metadata tracks). Every box
 * that isn't needed to play the video is overwritten in place as an empty `free` box, so nothing
 * moves and the offsets into the media data stay right. No I/O: the browser runs `prepareMp4`
 * before uploading, and the Worker runs `Mp4Scrubber` over the upload as it streams through.
 *
 * @spec QA-media-privacy
 */

export interface VideoInfo {
	readonly durationMs: number;
	/** As shown, so after the rotation phones store for portrait videos. */
	readonly width: number;
	readonly height: number;
}

export class Mp4Error extends Error {
	override readonly name = "Mp4Error";
}

const unreadable = () => new Mp4Error("This video couldn't be read. Try an MP4 or MOV from your phone.");

/** The index (`moov`) of a one-minute video is well under 1 MB. */
const MAX_MOOV = 8 * 1024 * 1024;
const KEEP_MOOV = new Set(["mvhd", "trak", "iods"]);
const KEEP_TRAK = new Set(["tkhd", "edts", "mdia", "tref", "tapt", "load"]);
const KEEP_MDIA = new Set(["mdhd", "hdlr", "minf", "elng"]);
const DROP_MINF = new Set(["udta", "meta", "uuid"]);

interface Box {
	readonly type: string;
	readonly start: number;
	readonly body: number;
	readonly end: number;
}

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const typeAt = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at, at + 4));

function boxes(b: Uint8Array, from: number, to: number): Box[] {
	const v = view(b);
	const out: Box[] = [];
	let at = from;
	while (at + 8 <= to) {
		let size = v.getUint32(at);
		let header = 8;
		if (size === 1) {
			if (at + 16 > to) throw unreadable();
			size = Number(v.getBigUint64(at + 8));
			header = 16;
		} else if (size === 0) size = to - at;
		if (size < header || at + size > to) throw unreadable();
		out.push({ type: typeAt(b, at + 4), start: at, body: at + header, end: at + size });
		at += size;
	}
	return out;
}

const FREE = [0x66, 0x72, 0x65, 0x65];
function blank(b: Uint8Array, box: Box): void {
	b.set(FREE, box.start + 4);
	b.fill(0, box.body, box.end);
}

function keepOnly(b: Uint8Array, box: Box, keep: ReadonlySet<string>): Box[] {
	return boxes(b, box.body, box.end).filter((child) => {
		if (keep.has(child.type)) return true;
		blank(b, child);
		return false;
	});
}

/** Which kind of track it is: `vide`, `soun`, or something else (timed metadata, time codes…). */
function handlerOf(b: Uint8Array, trak: Box): string {
	const mdia = boxes(b, trak.body, trak.end).find((x) => x.type === "mdia");
	const hdlr = mdia && boxes(b, mdia.body, mdia.end).find((x) => x.type === "hdlr");
	return hdlr && hdlr.end - hdlr.body >= 12 ? typeAt(b, hdlr.body + 8) : "";
}

const plays = (handler: string) => handler === "vide" || handler === "soun";

/** Cleans a `moov` box in place and reads what we need from it. */
function scrubMoov(b: Uint8Array, moov: Box): VideoInfo {
	const v = view(b);
	let durationMs = 0;
	let size: { width: number; height: number } | null = null;
	for (const child of keepOnly(b, moov, KEEP_MOOV)) {
		if (child.type === "mvhd") {
			const long = b[child.body] === 1;
			if (child.end - child.body < (long ? 32 : 20)) throw unreadable();
			const scale = v.getUint32(child.body + (long ? 20 : 12));
			const length = long ? Number(v.getBigUint64(child.body + 24)) : v.getUint32(child.body + 16);
			durationMs = scale === 0 ? 0 : Math.round((length / scale) * 1000);
		}
		if (child.type !== "trak") continue;
		const handler = handlerOf(b, child);
		if (!plays(handler)) throw new Mp4Error("This video has extra data tracks. Try another copy of it.");
		for (const part of keepOnly(b, child, KEEP_TRAK)) {
			if (part.type === "tkhd" && handler === "vide" && size === null) {
				if (part.end - part.body < 84) throw unreadable();
				const width = v.getUint32(part.end - 8) >>> 16;
				const height = v.getUint32(part.end - 4) >>> 16;
				// The matrix's first number is 0 when the video is shown turned by 90 or 270 degrees.
				size = v.getInt32(part.end - 44) === 0 ? { width: height, height: width } : { width, height };
			}
			if (part.type !== "mdia") continue;
			for (const inner of keepOnly(b, part, KEEP_MDIA)) {
				if (inner.type !== "minf") continue;
				for (const x of boxes(b, inner.body, inner.end)) if (DROP_MINF.has(x.type)) blank(b, x);
			}
		}
	}
	if (durationMs <= 0 || !size || size.width === 0 || size.height === 0) throw unreadable();
	return { durationMs, ...size };
}

/** Overwrites the samples of a track in the media data. */
function blankSamples(b: Uint8Array, trak: Box): void {
	const v = view(b);
	const down = (box: Box | undefined, type: string) =>
		box && boxes(b, box.body, box.end).find((x) => x.type === type);
	const stbl = down(down(down(trak, "mdia"), "minf"), "stbl");
	const stsz = down(stbl, "stsz");
	const stsc = down(stbl, "stsc");
	const stco = down(stbl, "stco");
	const co64 = down(stbl, "co64");
	const offsets = stco ?? co64;
	if (!stsz || !stsc || !offsets) return;
	const table = (box: Box, head: number, width: number) => {
		const count = v.getUint32(box.body + head - 4);
		if (box.body + head + count * width > box.end) throw unreadable();
		return count;
	};
	const chunks = table(offsets, 8, stco ? 4 : 8);
	const runs = table(stsc, 8, 12);
	const fixed = v.getUint32(stsz.body + 4);
	const samples = fixed === 0 ? table(stsz, 12, 4) : v.getUint32(stsz.body + 8);
	let sample = 0;
	let run = 0;
	for (let chunk = 1; chunk <= chunks && sample < samples; chunk++) {
		while (run + 1 < runs && v.getUint32(stsc.body + 8 + (run + 1) * 12) <= chunk) run++;
		const inChunk = Math.min(runs === 0 ? 0 : v.getUint32(stsc.body + 8 + run * 12 + 4), samples - sample);
		const at = offsets.body + 8 + (chunk - 1) * (stco ? 4 : 8);
		const from = stco ? v.getUint32(at) : Number(v.getBigUint64(at));
		let length = fixed * inChunk;
		if (fixed === 0)
			for (let i = 0; i < inChunk; i++) length += v.getUint32(stsz.body + 12 + (sample + i) * 4);
		b.fill(0, from, from + length);
		sample += inChunk;
	}
}

/**
 * The browser's pass over a whole file: also removes the data tracks (an iPhone or action camera
 * can keep GPS there) with their samples, which the streaming pass can't reach.
 */
export function prepareMp4(b: Uint8Array): VideoInfo {
	const top = boxes(b, 0, b.length);
	const moov = top.find((x) => x.type === "moov");
	if (top[0]?.type !== "ftyp" || !moov) throw unreadable();
	for (const trak of boxes(b, moov.body, moov.end)) {
		if (trak.type !== "trak" || plays(handlerOf(b, trak))) continue;
		blankSamples(b, trak);
		blank(b, trak);
	}
	return scrubMoov(b, moov);
}

/**
 * The Worker's pass: takes the upload chunk by chunk and gives back the same number of bytes,
 * cleaned, holding only the index (`moov`) in memory. A video that still has data tracks is refused.
 */
export class Mp4Scrubber {
	readonly #header = new Uint8Array(16);
	#have = 0;
	#mode: "header" | "copy" | "blank" | "moov" = "header";
	#left = 0;
	#first = true;
	#moov: Uint8Array | null = null;
	#filled = 0;
	#info: VideoInfo | null = null;

	push(chunk: Uint8Array): Uint8Array[] {
		const out: Uint8Array[] = [];
		let at = 0;
		while (at < chunk.length) {
			if (this.#mode === "header") {
				const need = this.#have >= 8 && view(this.#header).getUint32(0) === 1 ? 16 : 8;
				const part = chunk.subarray(at, at + need - this.#have);
				this.#header.set(part, this.#have);
				this.#have += part.length;
				at += part.length;
				if (this.#have < need || (need === 8 && view(this.#header).getUint32(0) === 1)) continue;
				this.#open(need, out);
				continue;
			}
			const part = chunk.subarray(at, at + Math.min(this.#left, chunk.length - at));
			at += part.length;
			this.#left -= part.length;
			if (this.#mode === "moov") {
				this.#moov!.set(part, this.#filled);
				this.#filled += part.length;
			} else out.push(this.#mode === "copy" ? part : new Uint8Array(part.length));
			if (this.#left === 0) this.#close(out);
		}
		return out;
	}

	/** What the video is, once all of it went through. */
	finish(): VideoInfo {
		const toTheEnd = this.#left === Infinity;
		if (!this.#info || this.#have > 0 || (this.#mode !== "header" && !toTheEnd)) throw unreadable();
		return this.#info;
	}

	#open(size: number, out: Uint8Array[]): void {
		const head = this.#header.slice(0, size);
		const type = typeAt(head, 4);
		const declared = view(head).getUint32(0);
		const total = size === 16 ? Number(view(head).getBigUint64(8)) : declared;
		this.#have = 0;
		if (this.#first !== (type === "ftyp")) throw unreadable();
		this.#first = false;
		// Size 0 means "to the end of the file", which only the media data may use.
		if (declared === 0 && type !== "mdat") throw unreadable();
		if (declared !== 0 && total < size) throw unreadable();
		this.#left = declared === 0 ? Infinity : total - size;
		if (type === "moov") {
			if (this.#moov || total > MAX_MOOV) throw unreadable();
			this.#mode = "moov";
			this.#moov = new Uint8Array(total);
			this.#moov.set(head);
			this.#filled = size;
		} else {
			this.#mode = type === "ftyp" || type === "mdat" ? "copy" : "blank";
			if (this.#mode === "blank") head.set(FREE, 4);
			out.push(head);
		}
		if (this.#left === 0) this.#close(out);
	}

	#close(out: Uint8Array[]): void {
		if (this.#mode === "moov") {
			const moov = this.#moov!;
			this.#info = scrubMoov(moov, boxes(moov, 0, moov.length)[0]!);
			out.push(moov);
		}
		this.#mode = "header";
	}
}
