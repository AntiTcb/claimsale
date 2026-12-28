<script lang="ts">
	import ProPlans from "#lib/components/ProPlans.svelte";
	import type { PageProps } from "./$types";

	let { data, form }: PageProps = $props();
</script>

<svelte:head>
	<title>Pro · ClaimSale</title>
</svelte:head>

<section class="mx-auto max-w-2xl px-4 py-10">
	<p class="text-sm"><a href="/me/settings" class="underline">Settings</a></p>
	<h1 class="mt-2 text-2xl font-bold tracking-tight">Pro</h1>
	{#if form?.message}
		<p role="alert" class="mt-4 rounded-md bg-red-50 p-3 text-red-800 dark:bg-red-950 dark:text-red-200">
			{form.message}
		</p>
	{/if}
	<ProPlans current={data.current} tiers={data.tiers} plans={data.plans} />
</section>
