<script lang="ts">
	import {
		FREE_ACTIVE_SALE_CAP,
		formatCents,
		isPaidPlan,
		type BillingInterval,
		type PaidPlan,
	} from "@claimsale/core";
	import {
		bundleSaving,
		COMPARISON,
		perMonth,
		PLAN_COPY,
		shortPrice,
		yearlySaving,
		type PlanPrices,
	} from "#lib/plan-copy.ts";
	import { useDates } from "#lib/time-zone.svelte.ts";

	/**
	 * The user's subscription, or the plans they can buy. Every form leaves for Stripe's pages.
	 * The monthly/yearly switch is CSS only, so the price shown is always the price bought,
	 * also before (or without) JavaScript.
	 */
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
		plans: PlanPrices[] | null;
		/** The user's sales scheduled or live now, against the free plan's cap. */
		activeSales?: number;
	}
	let { current, tiers, plans, activeSales = 0 }: Props = $props();
	const dates = useDates();

	/** The bundle sits in the middle on wide screens and comes first on a phone. */
	const ORDER: readonly PaidPlan[] = ["seller_pro", "bundle", "buyer_pro"];
	const shown = $derived(ORDER.flatMap((id) => plans?.find((p) => p.id === id) ?? []));
	const both = $derived(shown.some((p) => p.month !== null) && shown.some((p) => p.year !== null));
	const bestYearly = $derived(
		Math.max(0, ...shown.map((p) => (p.month && p.year ? (yearlySaving(p.month, p.year) ?? 0) : 0))),
	);
	const free = $derived(
		tiers.seller === "pro" && tiers.buyer === "pro"
			? "Seller Pro and Buyer Pro"
			: tiers.seller === "pro"
				? "Seller Pro"
				: tiers.buyer === "pro"
					? "Buyer Pro"
					: null,
	);
	/** Someone who already has a side for free shouldn't be steered to pay for both. */
	const featured = $derived<PaidPlan | null>(
		!free && bundleSaving(plans ?? [], "month") !== null ? "bundle" : null,
	);

	const bundle = $derived(shown.find((p) => p.id === "bundle") ?? null);

	/** What a subscriber would save by switching, both done in Stripe's portal. */
	const owned = $derived(plans?.find((p) => p.id === current?.planId) ?? null);
	const switchSaving = $derived(
		current?.status === "active" && !current.cancelAtPeriodEnd && current.interval === "month"
			? owned?.month && owned.year && yearlySaving(owned.month, owned.year)
				? 12 * owned.month - owned.year
				: null
			: null,
	);

	const FAQ = [
		{
			q: "Can I cancel at any time?",
			a: "Yes, from this page. You keep Pro until the end of the period you paid for, then go back to the free plan.",
		},
		{
			q: "Can I change plans later?",
			a: "Yes. Switch between monthly and yearly, or between plans, from Manage subscription.",
		},
		{
			q: "What if my card fails?",
			a: "Pro stays on for 7 days while you update your card, and we'll tell you.",
		},
		{
			q: "Who handles my card?",
			a: "Stripe does, on its own site. ClaimSale never sees your card number. Tax is added at checkout if it applies.",
		},
	] as const;

	const when = (interval: BillingInterval) =>
		!both
			? ""
			: interval === "year"
				? "hidden group-has-[.pay-year:checked]/plans:block"
				: "group-has-[.pay-year:checked]/plans:hidden";
	const solid =
		"block w-full cursor-pointer rounded-lg bg-zinc-900 px-4 py-3 text-center font-semibold text-white transition-colors hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300";
	const quiet =
		"block w-full cursor-pointer rounded-lg border border-zinc-300 px-4 py-3 text-center font-semibold transition-colors hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";
	const muted = "text-zinc-600 dark:text-zinc-400";
</script>

{#snippet check()}
	<svg
		viewBox="0 0 20 20"
		class="mt-0.5 size-5 shrink-0"
		fill="none"
		stroke="currentColor"
		stroke-width="2"
		aria-hidden="true"
		><path d="m4.5 10.5 3.5 3.5 7.5-8" stroke-linecap="round" stroke-linejoin="round" /></svg
	>
{/snippet}

{#snippet offer(plan: PlanPrices, interval: BillingInterval)}
	{@const amount = plan[interval]}
	{@const top = plan.id === featured}
	{#if amount !== null}
		{@const monthly = interval === "year" ? perMonth(amount) : amount}
		{@const saving = plan.id === "bundle" ? bundleSaving(plans ?? [], interval) : null}
		{@const yearly = interval === "year" && plan.month ? 12 * plan.month - amount : 0}
		<div class={plan.month !== null && plan.year !== null ? when(interval) : ""}>
			<p class="flex items-baseline gap-2">
				{#if yearly > 0 && plan.month}
					<s class="text-xl {muted}"><span class="sr-only">Paid monthly: </span>{shortPrice(plan.month)}</s>
				{/if}
				<span class="text-5xl font-bold tracking-tight">{shortPrice(monthly)}</span>
				<span class={muted}>a month</span>
			</p>
			<p class="mt-2 min-h-10 text-sm {muted}">
				{interval === "year" ? `${shortPrice(amount)} billed once a year.` : "Billed monthly."}
				{#if yearly > 0}
					<strong class="font-semibold text-emerald-700 dark:text-emerald-400"
						>You save {shortPrice(yearly)} a year.</strong
					>
				{/if}
			</p>
			<button type="submit" name="choice" value="{plan.id}:{interval}" class="mt-4 {top ? solid : quiet}"
				>Get {plan.id === "bundle" ? "the " : ""}{PLAN_COPY[plan.id].name}<span class="sr-only">
					for {formatCents(amount)} a {interval}</span
				></button
			>
			{#if saving}
				<p class="mt-3 text-center text-sm font-medium text-emerald-700 dark:text-emerald-400">
					{shortPrice(saving)} less a {interval} than both plans apart
				</p>
			{/if}
		</div>
	{/if}
{/snippet}

{#snippet closing(plan: PlanPrices, interval: BillingInterval, buy: boolean)}
	{@const amount = plan[interval]}
	{#if amount !== null}
		<div class={plan.month !== null && plan.year !== null ? when(interval) : ""}>
			{#if buy}
				<button type="submit" name="choice" value="{plan.id}:{interval}" class={solid}
					>Get {plan.id === "bundle" ? "the " : ""}{PLAN_COPY[plan.id].name}</button
				>
			{:else}
				<p class="mt-1 {muted}">
					{interval === "year"
						? `${shortPrice(perMonth(amount))} a month, ${shortPrice(amount)} billed once a year.`
						: `${shortPrice(amount)} a month, billed monthly.`} Cancel any time.
				</p>
			{/if}
		</div>
	{/if}
{/snippet}

{#snippet cell(value: string | boolean, strong: boolean)}
	{#if value === true}
		<span class="inline-flex text-emerald-700 dark:text-emerald-400">{@render check()}</span><span
			class="sr-only">Yes</span
		>
	{:else if value === false}
		<span class={muted} aria-hidden="true">—</span><span class="sr-only">No</span>
	{:else}<span class={strong ? "font-semibold" : muted}>{value}</span>{/if}
{/snippet}

{#if current}
	<div class="mx-auto max-w-2xl">
		<h1 class="text-2xl font-bold tracking-tight">Your subscription</h1>
		<div class="foil mt-6 rounded-2xl p-0.5" class:foil-off={!current.active}>
			<section class="rounded-[0.9rem] bg-white p-6 sm:p-8 dark:bg-zinc-900" data-testid="subscription">
				<h2 class="text-xl font-semibold">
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
					<p class="mt-1 {muted}">Renews on {dates(current.currentPeriodEnd, "date")}.</p>
				{/if}
				{#if isPaidPlan(current.planId)}
					<ul class="mt-5 grid gap-2 text-sm">
						{#each PLAN_COPY[current.planId].includes as line (line)}
							<li class="flex gap-2">{@render check()}{line}</li>
						{/each}
					</ul>
				{/if}
				{#if switchSaving}
					<p
						class="mt-5 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100"
					>
						<strong class="font-semibold">Save {shortPrice(switchSaving)} a year</strong> by switching to yearly.
					</p>
				{/if}
				<form method="POST" action="?/manage" class="mt-6">
					<button type="submit" class={solid}>Manage subscription</button>
				</form>
				<p class="mt-3 text-sm {muted}">
					Change your card or plan, see invoices, or cancel, on Stripe's site.
				</p>
			</section>
		</div>
	</div>
{:else}
	<header class="mx-auto max-w-2xl text-center">
		<h1 class="text-4xl font-bold tracking-tight text-balance sm:text-5xl">
			Sell without limits. Claim without regrets.
		</h1>
		<p class="mt-4 text-lg text-pretty {muted}">
			Seller Pro lifts the caps on your sales. Buyer Pro lets you take back a win.{featured
				? " The bundle does both, for less."
				: ""}
		</p>
		{#if free}
			<p class="mt-6 rounded-lg bg-zinc-100 p-3 dark:bg-zinc-800">
				You have {free} at no charge. You don't need to buy it.
			</p>
		{:else if activeSales >= FREE_ACTIVE_SALE_CAP}
			<p class="mt-6 rounded-lg bg-amber-100 p-3 text-amber-950 dark:bg-amber-950 dark:text-amber-100">
				You're using all {FREE_ACTIVE_SALE_CAP} of your free sales. Seller Pro lets you schedule the next one now.
			</p>
		{/if}
	</header>

	{#if plans === null}
		<p role="alert" class="mt-10 text-center">We can't load the plans right now. Try again in a minute.</p>
	{:else if shown.length === 0}
		<p class="mt-10 text-center">No plans are for sale right now.</p>
	{:else}
		<div class="group/plans mt-8">
			{#if both}
				<fieldset class="mx-auto flex w-fit rounded-full bg-zinc-100 p-1 dark:bg-zinc-800">
					<legend class="sr-only">How often to pay</legend>
					{#each [["month", "Monthly"], ["year", "Yearly"]] as const as [interval, label] (interval)}
						<label
							class="flex cursor-pointer items-center gap-2 rounded-full px-5 py-2 text-sm font-semibold has-checked:bg-white has-checked:shadow-sm has-focus-visible:outline-2 dark:has-checked:bg-zinc-950"
						>
							<input
								type="radio"
								name="pay"
								value={interval}
								checked={interval === "year"}
								class="sr-only pay-{interval}"
							/>
							{label}
							{#if interval === "year" && bestYearly > 0}
								<span
									class="rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-900 dark:bg-emerald-900 dark:text-emerald-50"
									>Save {bestYearly}%</span
								>
							{/if}
						</label>
					{/each}
				</fieldset>
			{/if}

			<form method="POST" action="?/subscribe" class="mt-10 grid gap-6 lg:grid-cols-3">
				{#each shown as plan (plan.id)}
					{@const copy = PLAN_COPY[plan.id]}
					{@const top = plan.id === featured}
					<div class={top ? "foil order-first rounded-3xl p-1 shadow-2xl lg:order-none lg:-my-5" : ""}>
						<section
							class="flex h-full flex-col p-6 sm:p-8 {top
								? 'rounded-[1.25rem] bg-zinc-950 text-zinc-100 lg:py-12'
								: 'rounded-2xl border border-zinc-200 dark:border-zinc-800 dark:bg-zinc-900/40'}"
							data-theme={top ? "dark" : undefined}
							aria-labelledby="plan-{plan.id}"
						>
							<div class="flex items-center justify-between gap-2">
								<h2 id="plan-{plan.id}" class="text-xl font-semibold">{copy.name}</h2>
								{#if top}
									<span
										class="rounded-full bg-zinc-900 px-3 py-1 text-xs font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900"
										>Best value</span
									>
								{/if}
							</div>
							<p class="mt-1 mb-6 {muted}">{copy.tagline}</p>
							{@render offer(plan, "month")}
							{@render offer(plan, "year")}
							<ul class="mt-6 grid gap-3 border-t border-zinc-200 pt-6 text-sm dark:border-zinc-800">
								{#each copy.includes as line (line)}
									<li class="flex gap-2">{@render check()}<span>{line}</span></li>
								{/each}
							</ul>
						</section>
					</div>
				{/each}
			</form>
			<p class="mt-6 text-center text-sm lg:mt-12 {muted}">
				Renews until you cancel, which you can do at any time. Secure checkout on Stripe; tax is added there
				if it applies.
			</p>

			<section class="mx-auto mt-20 max-w-3xl" aria-labelledby="compare">
				<h2 id="compare" class="text-center text-2xl font-bold tracking-tight">What changes with Pro</h2>
				<table class="mt-8 w-full text-left text-sm">
					<caption class="sr-only">Free and Pro compared</caption>
					{#each COMPARISON as { group, plan, rows } (group)}
						<tbody>
							<tr class="border-b border-zinc-300 dark:border-zinc-700">
								<th scope="col" class="pt-8 pb-3 text-base font-semibold">{group}</th>
								<th scope="col" class="w-1/4 pt-8 pb-3 font-medium {muted}">Free</th>
								<th scope="col" class="w-1/4 pt-8 pb-3 font-semibold">{plan}</th>
							</tr>
							{#each rows as [feature, freeValue, proValue] (feature)}
								<tr class="border-b border-zinc-200 dark:border-zinc-800">
									<th scope="row" class="py-3 pr-4 font-normal">{feature}</th>
									<td class="py-3 pr-2">{@render cell(freeValue, false)}</td>
									<td class="py-3">{@render cell(proValue, true)}</td>
								</tr>
							{/each}
						</tbody>
					{/each}
				</table>
				{#if shown.some((p) => p.id === "bundle")}
					<p class="mt-4 text-center text-sm {muted}">The Pro bundle includes both.</p>
				{/if}
			</section>

			<section class="mx-auto mt-20 max-w-2xl" aria-labelledby="questions">
				<h2 id="questions" class="text-center text-2xl font-bold tracking-tight">Before you decide</h2>
				<dl class="mt-8 grid gap-6 sm:grid-cols-2">
					{#each FAQ as { q, a } (q)}
						<div>
							<dt class="font-semibold">{q}</dt>
							<dd class="mt-1 text-sm {muted}">{a}</dd>
						</div>
					{/each}
				</dl>
			</section>

			{#if bundle && featured}
				<div class="foil mt-20 rounded-3xl p-1">
					<form
						method="POST"
						action="?/subscribe"
						data-theme="dark"
						class="flex flex-wrap items-center justify-between gap-6 rounded-[1.25rem] bg-zinc-950 p-8 text-zinc-100"
					>
						<div>
							<h2 class="text-2xl font-bold tracking-tight">Do both? Take the bundle.</h2>
							{@render closing(bundle, "month", false)}
							{@render closing(bundle, "year", false)}
						</div>
						<div class="w-full sm:w-64">
							{@render closing(bundle, "month", true)}
							{@render closing(bundle, "year", true)}
						</div>
					</form>
				</div>
			{/if}
		</div>
	{/if}
{/if}

<style>
	/* The rainbow edge of a holo card, kept for Pro. */
	.foil {
		background: linear-gradient(115deg, #f0abfc, #93c5fd 20%, #6ee7b7 40%, #fde68a 60%, #fda4af 80%, #c4b5fd);
		background-size: 200% 200%;
		transition: background-position 0.8s ease;
	}
	.foil:hover {
		background-position: 100% 100%;
	}
	.foil-off {
		background: var(--color-zinc-300);
	}
	@media (prefers-reduced-motion: reduce) {
		.foil {
			transition: none;
		}
	}
</style>
