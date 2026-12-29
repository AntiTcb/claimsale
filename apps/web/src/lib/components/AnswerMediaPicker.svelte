<script lang="ts">
	import {
		ANSWER_MAX_PHOTOS,
		ANSWER_MAX_VIDEOS,
		ANSWER_VIDEO_MAX_BYTES,
		ANSWER_VIDEO_MAX_SECONDS,
	} from "@claimsale/core";
	import { onDestroy } from "svelte";
	import { PhotoError } from "#lib/images/resize.ts";
	import { Mp4Error } from "#lib/media/mp4.ts";
	import { kindOf, MediaError, uploadAnswerFile } from "#lib/media/upload.ts";

	/**
	 * Adds photos and videos to the seller's answer (QA-media). Each file uploads as soon as it is
	 * picked; the form then sends only their IDs. Needs JavaScript, like the other photo uploads.
	 */
	interface Props {
		saleId: string;
		itemId: string;
		/** A file is on its way, so the answer can't be posted yet. */
		uploading?: boolean;
		/** Files that are uploaded. */
		count?: number;
		upload?: typeof uploadAnswerFile;
	}
	interface Picked {
		readonly key: number;
		readonly name: string;
		readonly kind: "photo" | "video";
		readonly preview: string;
		id: string | null;
		percent: number;
	}

	let {
		saleId,
		itemId,
		uploading = $bindable(false),
		count = $bindable(0),
		upload = uploadAnswerFile,
	}: Props = $props();
	let picked = $state<Picked[]>([]);
	let problems = $state<string[]>([]);
	let nextKey = 0;

	const LIMIT = { photo: ANSWER_MAX_PHOTOS, video: ANSWER_MAX_VIDEOS };
	const full = $derived(picked.length >= ANSWER_MAX_PHOTOS + ANSWER_MAX_VIDEOS);
	const sync = () => {
		count = picked.filter((p) => p.id !== null).length;
		uploading = picked.some((p) => p.id === null);
	};

	async function add(event: Event & { currentTarget: HTMLInputElement }) {
		const files = [...(event.currentTarget.files ?? [])];
		event.currentTarget.value = "";
		problems = [];
		const queue: Array<{ file: File; key: number }> = [];
		for (const file of files) {
			const kind = kindOf(file);
			if (picked.filter((p) => p.kind === kind).length >= LIMIT[kind]) {
				problems = [...problems, `${file.name}: add at most ${LIMIT[kind]} ${kind}s per answer.`];
				continue;
			}
			const key = nextKey++;
			picked.push({ key, name: file.name, kind, preview: URL.createObjectURL(file), id: null, percent: 0 });
			queue.push({ file, key });
		}
		sync();
		// One at a time, so they keep the order they were picked in.
		for (const { file, key } of queue) {
			const entry = () => picked.find((p) => p.key === key);
			if (!entry()) continue;
			try {
				const id = await upload({ saleId, itemId }, file, (percent) => {
					const p = entry();
					if (p) p.percent = percent;
				});
				const p = entry();
				if (p) p.id = id;
			} catch (cause) {
				const known = cause instanceof MediaError || cause instanceof PhotoError || cause instanceof Mp4Error;
				problems = [...problems, `${file.name}: ${known ? cause.message : "The upload failed. Try again."}`];
				remove(key);
			}
			sync();
		}
	}

	/** A file that was uploaded but taken out again is deleted by the engine's cron. */
	function remove(key: number) {
		const gone = picked.find((p) => p.key === key);
		if (gone) URL.revokeObjectURL(gone.preview);
		picked = picked.filter((p) => p.key !== key);
		sync();
	}
	onDestroy(() => {
		for (const p of picked) URL.revokeObjectURL(p.preview);
	});
</script>

<div class="flex w-full flex-col gap-2">
	{#if picked.length > 0}
		<ul class="flex flex-wrap gap-3" aria-label="Photos and videos to post">
			{#each picked as p (p.key)}
				<li class="flex w-28 flex-col gap-1 text-sm" data-testid="picked-media">
					{#if p.id !== null}<input type="hidden" name="mediaId" value={p.id} />{/if}
					<div class="relative h-28 w-28 overflow-hidden rounded-md bg-zinc-200 dark:bg-zinc-800">
						{#if p.kind === "photo"}
							<img src={p.preview} alt="" class="h-full w-full object-cover" />
						{:else}
							<video
								src="{p.preview}#t=0.1"
								muted
								playsinline
								preload="metadata"
								class="h-full w-full object-cover"
							></video>
							<span class="absolute bottom-1 left-1 rounded bg-black/75 px-1.5 text-xs text-white">Video</span
							>
						{/if}
						{#if p.id === null}
							<div class="absolute inset-x-0 bottom-0 bg-black/75 p-1.5">
								<progress
									max="100"
									value={p.percent}
									class="block h-1.5 w-full"
									aria-label="Uploading {p.name}"
								></progress>
							</div>
						{/if}
					</div>
					<button type="button" class="cursor-pointer self-start underline" onclick={() => remove(p.key)}
						>Remove<span class="sr-only"> {p.name}</span></button
					>
				</li>
			{/each}
		</ul>
	{/if}
	{#if !full}
		<label class="text-sm">
			<span class="block font-medium">Photos or videos</span>
			<span class="block text-zinc-600 dark:text-zinc-400">
				Up to {ANSWER_MAX_PHOTOS} photos, and {ANSWER_MAX_VIDEOS} videos of {ANSWER_VIDEO_MAX_SECONDS} seconds and
				{ANSWER_VIDEO_MAX_BYTES / 1_000_000} MB each. We remove the location from all of them.
			</span>
			<input
				type="file"
				accept="image/*,video/mp4,video/quicktime,.mov"
				multiple
				onchange={add}
				class="mt-1 block w-full file:mr-3 file:cursor-pointer file:rounded-md file:border file:border-solid file:border-zinc-300 file:bg-transparent file:px-3 file:py-1.5 file:text-sm file:font-medium hover:file:bg-zinc-100 dark:file:border-zinc-700 dark:hover:file:bg-zinc-800"
			/>
		</label>
	{/if}
	{#each problems as problem, i (i)}
		<p role="alert" class="text-sm text-red-700 dark:text-red-400">{problem}</p>
	{/each}
	<p class="sr-only" role="status">{uploading ? "Uploading…" : count > 0 ? `${count} ready to post` : ""}</p>
</div>
