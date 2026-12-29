<script lang="ts">
	import type { AnswerMediaView } from "#lib/questions.ts";

	/** The photos and videos of a seller's answer (QA-media). A photo opens at full size. */
	let { media }: { media: readonly AnswerMediaView[] } = $props();
	const photos = $derived(media.filter((m) => m.kind === "photo"));
	const videos = $derived(media.filter((m) => m.kind === "video"));
	let unplayable = $state<string[]>([]);
</script>

{#each videos as video (video.id)}
	<!-- Sellers film cards; there are no captions to offer. -->
	<!-- svelte-ignore a11y_media_has_caption -->
	<video
		src="{video.url}#t=0.1"
		controls
		playsinline
		preload="metadata"
		aria-label="Video from the seller"
		style="aspect-ratio: {video.width} / {video.height}; width: min(100%, {(
			(24 * video.width) /
			video.height
		).toFixed(2)}rem)"
		class="mt-3 rounded-lg bg-black"
		onerror={() => (unplayable = [...unplayable, video.id])}
	></video>
	{#if unplayable.includes(video.id)}
		<p class="mt-1 text-sm">
			Your browser can't play this video.
			<a href={video.url} download="answer.mp4" class="underline">Download it</a>
		</p>
	{/if}
{/each}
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
