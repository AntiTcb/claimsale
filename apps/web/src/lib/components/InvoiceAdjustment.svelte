<script lang="ts">
	import { ADJUSTMENT_REASON_MAX, type InvoiceStatus } from "@claimsale/core";
	import { enhance } from "$app/forms";

	/**
	 * The seller's discount or extra charge on an unpaid invoice (SM-6-adjustment). It posts to
	 * the invoice page's `adjust` action.
	 */
	interface Props {
		invoice: {
			readonly status: InvoiceStatus;
			readonly adjustmentCents: number;
			readonly adjustmentReason: string | null;
		};
	}

	let { invoice }: Props = $props();
	const sent = $derived(invoice.status !== "draft");
	const has = $derived(invoice.adjustmentCents !== 0);
	const charge = $derived(invoice.adjustmentCents > 0);
	const fieldClass =
		"rounded-md border border-zinc-300 bg-white px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900";
	const secondary = "rounded-md border border-zinc-300 px-4 py-2 dark:border-zinc-700";
</script>

<details class="mt-4 rounded-md border border-zinc-200 p-3 dark:border-zinc-800">
	<summary class="cursor-pointer font-medium"
		>{has ? "Change the adjustment" : "Add a discount or adjustment"}</summary
	>
	<form method="POST" action="?/adjust" use:enhance class="mt-3 flex flex-col gap-3" novalidate>
		{#if sent}<p class="text-sm text-zinc-600 dark:text-zinc-400">
				The buyer already has this invoice, so its total can only go down. They'll be told.
			</p>{/if}
		<div class="flex flex-wrap gap-3">
			<div class="flex flex-col gap-1">
				<label for="adjustment-kind" class="text-sm font-medium">Type</label>
				<select id="adjustment-kind" name="adjustmentKind" class={fieldClass}>
					<option value="discount" selected={!charge}>Discount</option>
					{#if !sent || charge}<option value="charge" selected={charge}>Extra charge</option>{/if}
				</select>
			</div>
			<div class="flex flex-col gap-1">
				<label for="adjustment-amount" class="text-sm font-medium">Amount ($)</label>
				<input
					id="adjustment-amount"
					name="adjustmentAmount"
					inputmode="decimal"
					value={has ? (Math.abs(invoice.adjustmentCents) / 100).toFixed(2) : ""}
					class="w-28 {fieldClass}"
				/>
			</div>
			<div class="flex grow flex-col gap-1">
				<label for="adjustment-reason" class="text-sm font-medium">Reason (the buyer sees it)</label>
				<input
					id="adjustment-reason"
					name="adjustmentReason"
					maxlength={ADJUSTMENT_REASON_MAX}
					value={invoice.adjustmentReason ?? ""}
					class={fieldClass}
				/>
			</div>
		</div>
		<button type="submit" class="self-start {secondary}">Save adjustment</button>
	</form>
	{#if has && (!sent || charge)}
		<form method="POST" action="?/adjust" use:enhance class="mt-3">
			<input type="hidden" name="adjustmentKind" value="none" />
			<button type="submit" class="text-sm underline">Remove the adjustment</button>
		</form>
	{/if}
</details>
