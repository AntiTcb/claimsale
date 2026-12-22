<script lang="ts">
	import { formatCents } from "@claimsale/core";
	import { parseDollars } from "#lib/live/state.ts";

	/**
	 * Confirms a claim ("Claims are binding. Claim for $40?", PLAN §3) or takes an offer's
	 * amount. When the buyer could claim several units, it asks how many. A modal <dialog>: focus moves into it and Escape cancels.
	 */
	interface Props {
		/** What's being confirmed; null closes the dialog. */
		request: {
			kind: "claim" | "offer";
			title: string;
			priceCents: number;
			/** A claim for this many units ("claim all"). */
			units?: number;
			/** Without `units`: how many the buyer could claim now; above 1, they pick. */
			maxUnits?: number;
		} | null;
		/** An offer's amount, or the number of units picked for a claim. */
		onconfirm: (amountCents?: number, units?: number) => void;
		oncancel: () => void;
	}

	let { request, onconfirm, oncancel }: Props = $props();

	let dialog: HTMLDialogElement | undefined = $state();
	let amount = $state("");
	let error = $state("");
	/** The number input's value; null while it's empty. */
	let picked: number | null = $state(1);

	const max = $derived(
		request?.kind === "claim" && request.units === undefined ? (request.maxUnits ?? 1) : 1,
	);
	const picking = $derived(max > 1);
	const units = $derived(picking ? picked : (request?.units ?? 1));
	const valid = $derived(units !== null && Number.isInteger(units) && units >= 1);

	const step = (by: number) => (picked = Math.min(max, Math.max(1, Math.trunc(picked ?? 1) + by)));

	$effect(() => {
		if (!dialog) return;
		if (request && !dialog.open) {
			amount = "";
			error = "";
			picked = 1;
			dialog.showModal();
		} else if (!request && dialog.open) {
			dialog.close();
		}
	});

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!request) return;
		if (request.kind === "claim") {
			// The input's own min, max and step have been checked by the browser.
			if (picking) onconfirm(undefined, picked ?? 1);
			else onconfirm();
			return;
		}
		const cents = parseDollars(amount);
		if (cents === undefined) {
			error = "Enter an amount in dollars, like 35 or 35.50";
			return;
		}
		onconfirm(cents);
	}

	const stepper =
		"inline-flex size-10 items-center justify-center rounded-md border border-zinc-300 text-lg hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800";
</script>

<dialog
	bind:this={dialog}
	aria-labelledby="entry-dialog-title"
	class="m-auto w-[calc(100%-2rem)] max-w-sm rounded-lg p-0 shadow-xl backdrop:bg-black/50 dark:bg-zinc-900 dark:text-zinc-100"
	oncancel={(event) => {
		event.preventDefault();
		oncancel();
	}}
>
	{#if request}
		<form class="flex flex-col gap-3 p-5" onsubmit={submit}>
			{#if request.kind === "claim"}
				{#if picking}
					<h2 id="entry-dialog-title" class="text-lg font-semibold">Claim {request.title}?</h2>
					<div class="flex flex-col gap-1">
						<label for="entry-dialog-units" class="text-sm font-medium"
							>How many would you like to claim?</label
						>
						<div class="flex items-center gap-2">
							<button
								type="button"
								class={stepper}
								aria-label="One fewer"
								disabled={(picked ?? 1) <= 1}
								onclick={() => step(-1)}>−</button
							>
							<input
								id="entry-dialog-units"
								type="number"
								inputmode="numeric"
								min="1"
								{max}
								step="1"
								required
								autocomplete="off"
								bind:value={picked}
								aria-describedby="entry-dialog-max"
								class="w-20 rounded-md border border-zinc-300 px-3 py-2 text-center dark:border-zinc-700 dark:bg-zinc-950"
							/>
							<button
								type="button"
								class={stepper}
								aria-label="One more"
								disabled={(picked ?? 1) >= max}
								onclick={() => step(1)}>+</button
							>
							<span id="entry-dialog-max" class="text-sm text-zinc-600 dark:text-zinc-400"
								>You can claim up to {max}.</span
							>
						</div>
					</div>
					<p class="text-sm">Claims are binding. {formatCents(request.priceCents)} each.</p>
				{:else if (request.units ?? 1) > 1}
					<h2 id="entry-dialog-title" class="text-lg font-semibold">
						Claim all {request.units} of {request.title}?
					</h2>
					<p>
						Claims are binding. Claim {request.units} for {formatCents(
							request.priceCents * (request.units ?? 1),
						)} ({formatCents(request.priceCents)} each)?
					</p>
				{:else}
					<h2 id="entry-dialog-title" class="text-lg font-semibold">Claim {request.title}?</h2>
					<p>Claims are binding. Claim for {formatCents(request.priceCents)}?</p>
				{/if}
			{:else}
				<h2 id="entry-dialog-title" class="text-lg font-semibold">Make an offer on {request.title}</h2>
				<p class="text-sm">
					Asking {formatCents(request.priceCents)}. Offers are binding: if the seller accepts, you owe it.
				</p>
				<label class="flex flex-col gap-1">
					<span class="text-sm font-medium">Your offer ($)</span>
					<input
						name="amount"
						inputmode="decimal"
						autocomplete="off"
						required
						bind:value={amount}
						aria-invalid={error ? "true" : undefined}
						aria-describedby={error ? "entry-dialog-error" : undefined}
						class="rounded-md border border-zinc-300 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-950"
					/>
				</label>
				{#if error}<p id="entry-dialog-error" class="text-sm text-red-700 dark:text-red-400">{error}</p>{/if}
			{/if}
			<div class="flex justify-end gap-2">
				<button
					type="button"
					class="rounded-md px-3 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800"
					onclick={() => oncancel()}>Cancel</button
				>
				<button
					type="submit"
					class="rounded-md bg-zinc-900 px-3 py-1.5 font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
					>{request.kind === "offer"
						? "Send offer"
						: !valid || units === null
							? "Claim"
							: units > 1
								? `Claim ${units} for ${formatCents(request.priceCents * units)}`
								: `Claim for ${formatCents(request.priceCents)}`}</button
				>
			</div>
		</form>
	{/if}
</dialog>
