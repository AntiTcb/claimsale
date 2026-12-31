<script lang="ts">
	import { displayAttributes, formatCents, gameBySlug } from "@claimsale/core";
	import { invalidateAll } from "$app/navigation";
	import ItemGallery from "#lib/components/ItemGallery.svelte";
	import ItemLabels from "#lib/components/ItemLabels.svelte";
	import ItemQuestions from "#lib/components/ItemQuestions.svelte";
	import LiveItemPanel from "#lib/components/LiveItemPanel.svelte";
	import { describeItem } from "#lib/listing-input.ts";
	import type { PageProps } from "./$types";
	import { useDates } from "#lib/time-zone.svelte.ts";

	let { data, form }: PageProps = $props();
	const dates = useDates();
	const item = $derived(data.item);
	const attributes = $derived(displayAttributes(item.kind, gameBySlug(item.gameId) ?? null, item.attributes));
	const STATE_LABELS: Record<string, string> = {
		deciding: "The seller is deciding between claims and offers.",
		sold_out: "Sold out.",
		withdrawn: "Withdrawn by the seller.",
		unsold: "Unsold.",
	};
</script>

<svelte:head>
	<title>{item.title} · {data.header.title} · ClaimSale</title>
	{#if !data.header.indexable}<meta name="robots" content="noindex, nofollow" />{/if}
</svelte:head>

<section class="page-wide py-8">
	<p class="text-sm">
		<a
			href="/s/{data.header.slug}"
			class="text-zinc-600 hover:text-zinc-900 hover:underline dark:text-zinc-400 dark:hover:text-zinc-100"
			>← {data.header.title}</a
		>
	</p>
	<div
		class="mt-4 grid gap-8 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)]"
	>
		<ItemGallery title={item.title} photos={data.photos} />
		<div>
			<h1 class="text-2xl font-bold tracking-tight">{item.title}</h1>
			<p class="mt-1 text-zinc-600 dark:text-zinc-300">
				{describeItem(item.gameId, item.kind, item.condition)}
			</p>
			<div class="mt-2 empty:hidden"><ItemLabels labels={item.labels} /></div>
			<p class="mt-4 text-3xl font-semibold">{formatCents(item.priceCents)}</p>
			{#if item.quantity > 1}<p class="text-sm text-zinc-600 dark:text-zinc-400">
					{item.quantity} available
				</p>{/if}
			{#if STATE_LABELS[item.state]}<p class="mt-2 font-medium">{STATE_LABELS[item.state]}</p>{/if}
			<LiveItemPanel
				saleId={data.saleId}
				{item}
				status={data.header.status}
				live={data.live}
				confirmClaims={data.body.terms.confirmClaims}
				signedIn={data.signedIn}
				isSeller={data.isSeller}
				signInHref="/login?next=/s/{data.header.slug}/i/{item.id}"
				refresh={invalidateAll}
			/>
			{#if data.header.status === "scheduled" && data.body.liveAt}
				<p class="mt-4 rounded-md bg-sky-50 p-3 text-sky-950 dark:bg-sky-950 dark:text-sky-100" role="status">
					Claims open {dates(data.body.liveAt, "fullDateTime")}.
				</p>
			{/if}
			{#if item.descriptionMd}<p class="mt-4 whitespace-pre-line">{item.descriptionMd}</p>{/if}
			{#if attributes.length > 0}
				<dl
					class="mt-6 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 border-t border-zinc-200 pt-4 text-sm dark:border-zinc-800"
					data-testid="item-attributes"
				>
					{#each attributes as row (row.key)}
						<dt class="text-zinc-600 dark:text-zinc-400">{row.label}</dt>
						<dd class="font-medium">{row.value}</dd>
					{/each}
				</dl>
			{/if}
		</div>
	</div>
	<ItemQuestions
		saleId={data.saleId}
		itemId={item.id}
		threads={data.questions}
		signedIn={data.signedIn}
		isSeller={data.isSeller}
		canAsk={data.canAsk}
		canAnswer={data.canAnswer}
		askHint={data.askHint}
		signInHref="/login?next=/s/{data.header.slug}/i/{item.id}"
		result={form}
	/>
</section>
