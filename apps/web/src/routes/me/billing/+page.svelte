<script lang="ts">
	import ProPlans from "#lib/components/ProPlans.svelte";
	import type { PageProps } from "./$types";

	let { data, form }: PageProps = $props();
</script>

<svelte:head>
	<title>Pro · ClaimSale</title>
</svelte:head>

<section class="mx-auto max-w-6xl px-4 py-10">
	<p class="text-sm"><a href="/me/settings" class="underline">Settings</a></p>
	{#if form?.message}
		<p
			role="alert"
			class="mx-auto mt-4 max-w-2xl rounded-md bg-red-50 p-3 text-red-800 dark:bg-red-950 dark:text-red-200"
		>
			{form.message}
		</p>
	{/if}
	<div class="mt-6">
		<ProPlans current={data.current} tiers={data.tiers} plans={data.plans} activeSales={data.activeSales} />
	</div>
</section>
