<script lang="ts">
	import { DISCORD_EVENT_LABELS, DISCORD_EVENTS } from "@claimsale/core";
	import { enhance } from "$app/forms";
	import SubmitButton from "#lib/components/SubmitButton.svelte";
	import TextField from "#lib/components/TextField.svelte";
	import { useDates } from "#lib/time-zone.svelte.ts";
	import type { PageProps } from "./$types";

	let { data, form }: PageProps = $props();
	const dates = useDates();
	const error = $derived(form && "error" in form ? form : null);
	const chosen = $derived(new Set<string>(data.settings?.events ?? DISCORD_EVENTS));
	let testing = $state(false);
</script>

<svelte:head>
	<title>Discord · ClaimSale</title>
</svelte:head>

<section class="mx-auto max-w-2xl px-4 py-10">
	<p class="text-sm"><a href="/sell" class="underline">Your sales</a></p>
	<h1 class="mt-2 text-2xl font-bold tracking-tight">Discord</h1>
	<p class="mt-2 text-zinc-600 dark:text-zinc-400">
		Post news about your sales to a channel of your own server. You choose which sales on each sale's page.
		Posts never name buyers, and a private sale's posts show only its title and link.
	</p>
	{#if form && "message" in form}
		<p
			role="status"
			class="mt-4 rounded-md bg-green-50 p-3 text-green-800 dark:bg-green-950 dark:text-green-200"
		>
			{form.message}
		</p>
	{:else if error && error.code !== "invalid_webhook"}
		<p role="alert" class="mt-4 rounded-md bg-red-50 p-3 text-red-800 dark:bg-red-950 dark:text-red-200">
			{error.error}
		</p>
	{/if}

	{#if data.settings}
		<div
			class="mt-6 flex flex-wrap items-center justify-between gap-3 border-y border-zinc-200 py-4 dark:border-zinc-800"
		>
			<p>
				Connected to the webhook ending in {data.settings.hint}.
				{#if data.settings.brokenAt}
					<span class="block text-red-700 dark:text-red-400"
						>Discord refused it on {dates(data.settings.brokenAt, "date")}, so nothing is being posted.</span
					>
				{:else if !data.pro}
					<span class="block text-zinc-600 dark:text-zinc-400"
						>Posting is paused, because it's part of Seller Pro.</span
					>
				{/if}
			</p>
			<div class="flex items-center gap-4">
				{#if data.pro}
					<form
						method="POST"
						action="?/test"
						use:enhance={() => {
							testing = true;
							return async ({ update }) => {
								await update();
								testing = false;
							};
						}}
					>
						<SubmitButton variant="secondary" pending={testing} pendingLabel="Posting…"
							>Send a test post</SubmitButton
						>
					</form>
				{/if}
				<form method="POST" action="?/remove" use:enhance>
					<button type="submit" class="cursor-pointer text-sm underline">Disconnect</button>
				</form>
			</div>
		</div>
	{/if}

	{#if data.pro}
		<form method="POST" action="?/save" use:enhance class="mt-6 flex flex-col gap-5">
			<TextField
				label={data.settings ? "New webhook URL (optional)" : "Webhook URL"}
				name="url"
				type="url"
				required={!data.settings}
				maxlength={400}
				autocomplete="off"
				error={error?.code === "invalid_webhook" ? error.error : undefined}
				hint="In Discord: Server settings, Integrations, Webhooks, New webhook, then Copy webhook URL. Keep it private: anyone who has it can post to your channel."
			/>
			<fieldset class="flex flex-col gap-2">
				<legend class="text-sm font-medium">Post when</legend>
				{#each DISCORD_EVENTS as event (event)}
					<label class="flex items-center gap-2">
						<input type="checkbox" name="events" value={event} checked={chosen.has(event)} />
						{DISCORD_EVENT_LABELS[event]}
					</label>
				{/each}
			</fieldset>
			<SubmitButton class="self-start">{data.settings ? "Save" : "Connect"}</SubmitButton>
		</form>
	{:else if !data.settings}
		<p class="mt-6">Discord posts are part of Seller Pro.</p>
	{/if}
</section>
