<script lang="ts">
	import { claimableUnits, type ItemState, type LiveItem, type MyEntry } from "@claimsale/core";
	import {
		currentEntry,
		entryActionLabel,
		entryActions,
		pendingLabel,
		positionLabel,
		unitsHeld,
		type EntryAction,
		type PendingRequest,
	} from "#lib/live/state.ts";
	import Spinner from "./Spinner.svelte";

	/**
	 * The buyer's part of one item, on the grid card and the item page (WS-H, WS-M2): their
	 * position, the claim, "claim all" and offer buttons, and what they can do with their own
	 * entry — withdraw an offer, leave the backup queue, or answer a counter.
	 */
	interface Props {
		title: string;
		/** The item's state now (live, else from the page load). */
		state: ItemState;
		offersEnabled: boolean;
		live?: LiveItem | undefined;
		/**
		 * `enter` (claim or offer), `soon` (the sale isn't live yet), `sign_in`, or `none`
		 * (closed, or the viewer is the seller).
		 */
		mode: "enter" | "soon" | "sign_in" | "none";
		signInHref?: string;
		/** The request about this item that is on its way, if any: its button shows a spinner. */
		busy?: PendingRequest | null | undefined;
		/** The server's clock, for a counter's expiry. */
		now: number;
		onclaim?: (() => void) | undefined;
		/** "Claim all": the number of units to claim at once (SM-4.1-claim-units). */
		onclaimall?: ((units: number) => void) | undefined;
		onoffer?: (() => void) | undefined;
		onaction?: ((action: EntryAction, entry: MyEntry) => void) | undefined;
	}

	let {
		title,
		state,
		offersEnabled,
		live,
		mode,
		signInHref = "/login",
		busy = null,
		now,
		onclaim,
		onclaimall,
		onoffer,
		onaction,
	}: Props = $props();

	const mine = $derived(currentEntry(live));
	const held = $derived(unitsHeld(live));
	const pending = $derived(mine?.status === "open" || mine?.status === "countered");
	const closedForEntries = $derived(state === "withdrawn" || state === "unsold");
	/** The buyer holds as many units as the seller allows (D12): another claim would be refused. */
	const atLimit = $derived(live !== undefined && held >= live.perBuyerLimit);
	const actions = $derived(mode === "enter" ? entryActions(mine, now) : []);
	const claimAll = $derived(live && onclaimall ? claimableUnits(live) : 0);
	const working = $derived(busy !== null);
	const badge = $derived(
		mine && held > 1 && mine.position.kind === "won" ? `You have ${held}` : mine && positionLabel(mine),
	);

	const primary =
		"inline-flex items-center justify-center gap-1.5 rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-zinc-900 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300 dark:disabled:hover:bg-zinc-100";
	const secondary =
		"inline-flex items-center justify-center gap-1.5 rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium transition-colors hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent dark:border-zinc-700 dark:hover:bg-zinc-800";
</script>

{#if mine}
	<p
		class="self-start rounded-full px-2.5 py-0.5 text-xs font-semibold {mine.position.kind === 'won'
			? 'bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200'
			: mine.position.kind === 'ended'
				? 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
				: 'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200'}"
		data-testid="my-position"
	>
		{badge}
	</p>
{/if}

{#if mode === "enter" && !closedForEntries && !atLimit}
	<div class="mt-2 flex flex-wrap gap-2" aria-busy={working}>
		<button type="button" class={primary} disabled={working || pending} onclick={() => onclaim?.()}>
			{#if busy === "claim"}<Spinner />{/if}
			{busy === "claim"
				? pendingLabel("claim")
				: state === "sold_out"
					? "Claim as backup"
					: held > 0
						? "Claim another"
						: "Claim"}<span class="sr-only">{` ${title}`}</span>
		</button>
		{#if claimAll > 1}
			<button
				type="button"
				class={secondary}
				disabled={working || pending}
				onclick={() => onclaimall?.(claimAll)}
				data-testid="claim-all"
			>
				{#if busy === "claim_all"}<Spinner />{/if}
				{busy === "claim_all" ? pendingLabel("claim_all") : `Claim all ${claimAll}`}<span class="sr-only"
					>{` of ${title}`}</span
				>
			</button>
		{/if}
		{#if offersEnabled}
			<button type="button" class={secondary} disabled={working || pending} onclick={() => onoffer?.()}>
				{#if busy === "offer"}<Spinner />{/if}
				{busy === "offer" ? pendingLabel("offer") : "Make an offer"}<span class="sr-only"
					>{` on ${title}`}</span
				>
			</button>
		{/if}
	</div>
{:else if mode === "soon"}
	<button
		type="button"
		disabled
		class="mt-2 self-start rounded-md bg-zinc-100 px-3 py-1.5 text-sm text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"
		>Claims open soon<span class="sr-only">{` for ${title}`}</span></button
	>
{:else if mode === "sign_in" && !closedForEntries}
	<a
		href={signInHref}
		class="mt-2 self-start rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
		>Sign in to claim</a
	>
{/if}

{#if mine && actions.length > 0}
	<div class="mt-2 flex flex-wrap gap-2" data-testid="entry-actions">
		{#each actions as action (action)}
			<button
				type="button"
				class="{secondary} {action === 'accept_counter'
					? 'border-green-700 text-green-900 dark:border-green-500 dark:text-green-200'
					: ''}"
				disabled={working}
				onclick={() => onaction?.(action, mine)}
			>
				{#if busy === action}<Spinner />{/if}
				{busy === action ? pendingLabel(action) : entryActionLabel(action, mine)}<span class="sr-only"
					>{` for ${title}`}</span
				>
			</button>
		{/each}
	</div>
{/if}
