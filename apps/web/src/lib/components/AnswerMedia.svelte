<script lang="ts">
	import type { AnswerMediaView } from "#lib/questions.ts";

	/** The photos and videos of a seller's answer (QA-media). A photo opens at full size. */
	let { media }: { media: readonly AnswerMediaView[] } = $props();
	const photos = $derived(media.filter((m) => m.kind === "photo"));
	const videos = $derived(media.filter((m) => m.kind === "video"));
	/** In rem. Several videos are smaller, so they fit side by side. */
	const height = $derived(videos.length > 1 ? 18 : 24);
	let unplayable = $state<string[]>([]);
</script>

{#if videos.length > 0}
	<ul class="mt-3 flex flex-wrap gap-2">
		{#each videos as video, i (video.id)}
			<li style="width: min(100%, {((height * video.width) / video.height).toFixed(2)}rem)">
				<!-- Sellers film cards; there are no captions to offer. -->
				<!-- svelte-ignore a11y_media_has_caption -->
				<video
					src="{video.url}#t=0.1"
					controls
					playsinline
					preload="metadata"
					aria-label={videos.length > 1
						? `Video ${i + 1} of ${videos.length} from the seller`
						: "Video from the seller"}
					style="aspect-ratio: {video.width} / {video.height}"
					class="w-full rounded-lg bg-black"
					onerror={() => (unplayable = [...unplayable, video.id])}
				></video>
				{#if unplayable.includes(video.id)}
					<p class="mt-1 text-sm">
						Your browser can't play this video.
						<a href={video.url} download="answer.mp4" class="underline">Download it</a>
					</p>
				{/if}
			</li>
		{/each}
	</ul>
{/if}
{#if photos.length > 0}
	<ul class="mt-3 flex flex-wrap gap-2">
		{#each photos as photo, i (photo.id)}
			<li>
				<a href={photo.url} target="_blank" rel="noopener" title="Open the full-size photo" class="block">
					<img
						src={photo.url}
						alt="Photo {i + 1} of {photos.length} from the seller"
						width={photo.width}
						height={photo.height}
						loading="lazy"
						class="h-40 w-auto max-w-full rounded-lg bg-zinc-100 object-cover dark:bg-zinc-900"
					/>
				</a>
			</li>
		{/each}
	</ul>
{/if}
