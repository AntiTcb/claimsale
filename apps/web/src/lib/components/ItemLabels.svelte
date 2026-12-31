<script lang="ts">
	/**
	 * The labels a listing must show wherever a buyer can claim it: "Altered", "Repack, not factory sealed".
	 *
	 * @spec TCG-no-code-cards
	 */
	let { labels }: { labels: readonly string[] } = $props();
</script>

{#each labels as label (label)}
	<p
		class="w-fit rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200"
	>
		{label}
	</p>
{/each}
