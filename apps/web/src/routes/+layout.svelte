<script lang="ts">
	import "../app.css";
	import { onMount } from "svelte";
	import { navigating, page } from "$app/state";
	import NavigationProgress from "#lib/components/NavigationProgress.svelte";
	import SiteFooter from "#lib/components/SiteFooter.svelte";
	import SiteHeader from "#lib/components/SiteHeader.svelte";
	import { provideTimeZone, useDates } from "#lib/time-zone.svelte.ts";

	let { children, data } = $props();
	const timeZone = provideTimeZone(() => data.timeZone);
	const dates = useDates();

	// The root layout mounts last, after every component of the first page: from here on its
	// buttons have their handlers. E2E tests wait for this before clicking (waitForRouter).
	onMount(() => {
		// Dates switch to the browser's own time zone (and the cookie remembers it for the server).
		timeZone.mounted();
		document.documentElement.dataset["hydrated"] = "";
	});
</script>

<div class="flex min-h-dvh flex-col bg-page text-zinc-900 dark:bg-page-dark dark:text-zinc-100">
	<SiteHeader user={data.user} unread={data.unreadNotifications} />
	<NavigationProgress active={navigating.to !== null} />
	{#if data.proPayment && page.url.pathname !== "/me/billing"}
		<p
			class="bg-amber-100 px-4 py-2 text-center text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100"
		>
			Your Pro payment didn't go through.
			<a href="/me/billing" class="font-medium underline">Update your card</a>
			{data.proPayment.active
				? `by ${dates(data.proPayment.proUntil, "date")} to keep Pro.`
				: "to get Pro back."}
		</p>
	{/if}
	<main class="flex-1">
		{@render children()}
	</main>
	<SiteFooter theme={data.theme} path={page.url.pathname + page.url.search} />
</div>
