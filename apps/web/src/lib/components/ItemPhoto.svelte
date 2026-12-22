<script lang="ts">
	/**
	 * An item's photo on a grid card. The whole photo shows in a card-shaped (3:4) box, never
	 * cropped, and never larger than its own pixels, so small photos stay sharp.
	 */
	let { photoUrl }: { photoUrl: string | null } = $props();
</script>

{#if photoUrl}
	<img
		src={photoUrl}
		alt=""
		class="aspect-[3/4] w-full bg-zinc-100 object-scale-down dark:bg-zinc-900"
		loading="lazy"
	/>
{:else}
	<div
		class="flex aspect-[3/4] w-full items-center justify-center bg-zinc-100 text-sm text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400"
	>
		No photo yet
	</div>
{/if}
