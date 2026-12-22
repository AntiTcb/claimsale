<script lang="ts">
	/**
	 * The photos on the item page. Each fits its column and 70% of the window's height, and is
	 * never enlarged past its own pixels; it links to the full-size photo, so buyers can still
	 * check a card's condition up close.
	 */
	interface Props {
		title: string;
		photos: ReadonlyArray<{ id: string; url: string; width: number | null; height: number | null }>;
	}

	let { title, photos }: Props = $props();

	/** With the size known, the space is reserved before the photo loads. */
	const fit = (width: number | null, height: number | null) =>
		width && height ? `width: min(100%, ${width}px, ${((70 * width) / height).toFixed(2)}dvh)` : undefined;
</script>

<div class="flex flex-col items-start gap-3">
	{#each photos as photo, index (photo.id)}
		<a href={photo.url} target="_blank" rel="noopener" title="Open the full-size photo" class="block w-full">
			<img
				src={photo.url}
				alt="Photo {index + 1} of {photos.length}: {title}"
				width={photo.width ?? undefined}
				height={photo.height ?? undefined}
				style={fit(photo.width, photo.height)}
				class="mx-auto h-auto max-h-[70dvh] max-w-full rounded-lg bg-zinc-100 dark:bg-zinc-900"
				loading={index === 0 ? "eager" : "lazy"}
			/>
		</a>
	{:else}
		<div
			class="flex aspect-[3/4] w-full max-w-xs items-center justify-center self-center rounded-lg bg-zinc-100 text-sm text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400"
		>
			No photo yet
		</div>
	{/each}
</div>
