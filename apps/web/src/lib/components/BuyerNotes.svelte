<script lang="ts">
	import type { Action } from "svelte/action";
	import { describeHistory } from "#lib/buyer-history.ts";
	import { buyerLabel, describeRecord, type BuyerSummary } from "#lib/control-room.ts";
	import BuyerHistoryList from "./BuyerHistoryList.svelte";

	/**
	 * A claimant's record at a glance (REP-buyer-record), this seller's own history with them
	 * (REP-seller-history) and the block switch (BLOCK-seller-list), in the control room.
	 */
	let { buyer, enhance = () => {} }: { buyer: BuyerSummary; enhance?: Action<HTMLFormElement> } = $props();
	const who = $derived(buyerLabel(buyer));
	const history = $derived(describeHistory(buyer.history));
</script>

<p class="text-xs text-zinc-600 dark:text-zinc-400">{describeRecord(buyer.record)}</p>
<details class="mt-1 text-sm">
	<summary class="cursor-pointer underline"
		>{buyer.blocked ? "Blocked · " : ""}{history ?? "No history with you"}<span class="sr-only">
			({who})</span
		></summary
	>
	<div class="mt-2 flex flex-col gap-2">
		{#if buyer.history && buyer.history.events.length > 0}
			<BuyerHistoryList events={buyer.history.events} />
		{/if}
		<form method="POST" action={buyer.blocked ? "?/unblock" : "?/block"} use:enhance>
			<input type="hidden" name="buyerId" value={buyer.id} />
			<button type="submit" class="rounded-md border border-zinc-400 px-2 py-1 text-sm dark:border-zinc-600"
				>{buyer.blocked ? "Unblock" : "Block"} {who}</button
			>
			<p class="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
				A blocked buyer can't claim, offer or message you. Claims they already made stay as they are.
			</p>
		</form>
	</div>
</details>
