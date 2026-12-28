<script lang="ts">
	import type { SaleStatus } from "@claimsale/core";
	import Countdown from "./Countdown.svelte";
	import { useDates } from "#lib/time-zone.svelte.ts";

	/** The sale page's banner: when claims open, that they're open and until when, or that they closed. */
	interface Props {
		status: SaleStatus;
		liveAt: number | null;
		closesAt: number | null;
		/** The server's clock when these values were read. */
		serverNow: number;
	}

	let { status, liveAt, closesAt, serverNow }: Props = $props();
	const dates = useDates();
	const fmt = (ms: number) => dates(ms, "fullDateTime");
</script>

{#if status === "scheduled" && liveAt}
	<p class="mt-6 rounded-md bg-sky-50 p-3 text-sky-950 dark:bg-sky-950 dark:text-sky-100" role="status">
		Preview. Claims open {fmt(liveAt)}.
	</p>
{:else if status === "live" && closesAt}
	<!-- The countdown stays outside the status, so it isn't read out every second. -->
	<div class="mt-6 rounded-md bg-green-50 p-3 text-green-950 dark:bg-green-950 dark:text-green-100">
		<span role="status">Live now. Closes {fmt(closesAt)}</span>
		{#key closesAt}(<Countdown
				deadline={closesAt}
				{serverNow}
				label="in"
				endedLabel="closing now"
				seconds
			/>){/key}
	</div>
{:else if status === "closed"}
	<p class="mt-6 rounded-md bg-zinc-100 p-3 text-zinc-800 dark:bg-zinc-900 dark:text-zinc-200" role="status">
		This sale has closed.
	</p>
{/if}
