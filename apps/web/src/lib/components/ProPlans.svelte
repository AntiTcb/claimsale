<script lang="ts">
	import { formatCents, isPaidPlan, type PaidPlan } from "@claimsale/core";
	import { PLAN_COPY, yearlySaving } from "#lib/plan-copy.ts";
	import { useDates } from "#lib/time-zone.svelte.ts";

	/** The user's subscription, or the plans they can buy. Both forms leave for Stripe's pages. */
	interface Props {
		current: {
			planId: string;
			interval: "month" | "year";
			status: string;
			currentPeriodEnd: number;
			cancelAtPeriodEnd: boolean;
			proUntil: number;
			active: boolean;
		} | null;
		tiers: { seller: "free" | "pro"; buyer: "free" | "pro" };
		plans: Array<{ id: PaidPlan; month: number | null; year: number | null }> | null;
	}
	let { current, tiers, plans }: Props = $props();
	const dates = useDates();

	const button =
		"cursor-pointer rounded-md px-4 py-2 text-sm font-medium bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900";
	const free = $derived(
		current
			? null
			: tiers.seller === "pro" && tiers.buyer === "pro"
				? "Seller Pro and Buyer Pro"
				: tiers.seller === "pro"
					? "Seller Pro"
					: tiers.buyer === "pro"
						? "Buyer Pro"
						: null,
	);
</script>

{#if current}
	<section class="mt-6 rounded-xl border border-zinc-200 p-5 dark:border-zinc-800" data-testid="subscription">
		<h2 class="text-lg font-semibold">
			{isPaidPlan(current.planId) ? PLAN_COPY[current.planId].name : "Pro"}, {current.interval === "year"
				? "yearly"
				: "monthly"}
		</h2>
		{#if current.status === "past_due" || current.status === "unpaid"}
			<p class="mt-1 text-red-700 dark:text-red-400">
				The last payment didn't go through. {current.active
					? `Update your card by ${dates(current.proUntil, "date")} to keep Pro.`
					: "Pro is off until you update your card."}
			</p>
		{:else if current.status === "paused"}
			<p class="mt-1">Paused, so Pro is off.</p>
		{:else if current.cancelAtPeriodEnd}
			<p class="mt-1">Cancelled. You keep Pro until {dates(current.currentPeriodEnd, "date")}.</p>
		{:else}
			<p class="mt-1">Renews on {dates(current.currentPeriodEnd, "date")}.</p>
		{/if}
		<form method="POST" action="?/manage" class="mt-4">
			<button type="submit" class={button}>Manage subscription</button>
		</form>
		<p class="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
			Change your card or plan, see invoices, or cancel, on Stripe's site.
		</p>
	</section>
{:else}
	{#if free}
		<p class="mt-6">You have {free} at no charge. You don't need to buy it.</p>
	{/if}
	{#if plans === null}
		<p role="alert" class="mt-6">We can't load the plans right now. Try again in a minute.</p>
	{:else if plans.length === 0}
		<p class="mt-6">No plans are for sale right now.</p>
	{:else}
		<form method="POST" action="?/subscribe" class="mt-6 flex flex-col gap-4">
			{#each plans as plan (plan.id)}
				{@const copy = PLAN_COPY[plan.id]}
				{@const saving = plan.month && plan.year ? yearlySaving(plan.month, plan.year) : null}
				<section
					class="rounded-xl border border-zinc-200 p-5 dark:border-zinc-800"
					aria-labelledby="plan-{plan.id}"
				>
					<h2 id="plan-{plan.id}" class="text-lg font-semibold">{copy.name}</h2>
					<ul class="mt-2 list-inside list-disc text-sm">
						{#each copy.includes as line (line)}<li>{line}</li>{/each}
					</ul>
					<div class="mt-4 flex flex-wrap items-center gap-3">
						{#if plan.month !== null}
							<button type="submit" name="choice" value="{plan.id}:month" class={button}
								><span class="sr-only">{copy.name}: </span>{formatCents(plan.month)} a month</button
							>
						{/if}
						{#if plan.year !== null}
							<button type="submit" name="choice" value="{plan.id}:year" class={button}
								><span class="sr-only">{copy.name}: </span>{formatCents(plan.year)} a year</button
							>
						{/if}
						{#if saving}<span class="text-sm">Save {saving}% by the year</span>{/if}
					</div>
				</section>
			{/each}
			<p class="text-sm text-zinc-600 dark:text-zinc-400">
				You pay on Stripe's site, where tax is added if it applies. It renews until you cancel, which you can
				do at any time.
			</p>
		</form>
	{/if}
{/if}
