<script lang="ts">
	import { HISTORY_LABELS, type HistoryEvent } from "#lib/buyer-history.ts";
	import { useDates } from "#lib/time-zone.svelte.ts";

	/** What went wrong with a buyer in this seller's own sales, newest first (REP-seller-history). */
	let { events }: { events: readonly HistoryEvent[] } = $props();
	const dates = useDates();
</script>

<ul class="flex flex-col gap-1 text-sm" data-testid="buyer-history">
	{#each events as event, i (i)}
		<li>
			<strong>{HISTORY_LABELS[event.kind]}</strong>: {event.itemTitle}, {event.saleTitle}
			<span class="text-zinc-600 dark:text-zinc-400">· {dates(event.at, "date")}</span>
		</li>
	{/each}
</ul>
