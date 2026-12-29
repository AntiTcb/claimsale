<script lang="ts">
	import { enhance } from "$app/forms";
	import { describeHistory } from "#lib/buyer-history.ts";
	import BuyerHistoryList from "#lib/components/BuyerHistoryList.svelte";
	import SubmitButton from "#lib/components/SubmitButton.svelte";
	import TextField from "#lib/components/TextField.svelte";
	import { useDates } from "#lib/time-zone.svelte.ts";
	import type { PageProps } from "./$types";

	let { data, form }: PageProps = $props();
	const dates = useDates();
	const rejected = $derived(form && "error" in form && form.values ? form : null);
</script>

<svelte:head>
	<title>Blocked buyers · ClaimSale</title>
</svelte:head>

<section class="mx-auto max-w-2xl px-4 py-10">
	<p class="text-sm"><a href="/sell" class="underline">Your sales</a></p>
	<h1 class="mt-2 text-2xl font-bold tracking-tight">Blocked buyers</h1>
	<p class="mt-2 text-zinc-600 dark:text-zinc-400">
		Someone you block still sees your sales, but can't claim, offer or message you. Claims they already made
		stay as they are. They aren't told, and only you see this list.
	</p>
	{#if form && "message" in form}
		<p
			role="status"
			class="mt-4 rounded-md bg-green-50 p-3 text-green-800 dark:bg-green-950 dark:text-green-200"
		>
			{form.message}
		</p>
	{/if}

	<form method="POST" action="?/block" use:enhance class="mt-6 flex flex-col gap-3">
		<TextField
			label="Handle"
			name="handle"
			required
			maxlength={21}
			autocomplete="off"
			value={rejected?.values.handle}
			error={rejected && rejected.code !== "invalid_note" ? rejected.error : undefined}
			hint="Their @name, as shown on their profile."
		/>
		<TextField
			label="Note (optional)"
			name="note"
			maxlength={300}
			autocomplete="off"
			value={rejected?.values.note}
			error={rejected?.code === "invalid_note" ? rejected.error : undefined}
			hint="Only you see it."
		/>
		<SubmitButton class="self-start">Block</SubmitButton>
	</form>

	{#if data.blocked.length === 0}
		<p class="mt-8">You haven't blocked anyone.</p>
	{:else}
		<ul class="mt-8 divide-y divide-zinc-200 dark:divide-zinc-800" aria-label="Blocked buyers">
			{#each data.blocked as user (user.userId)}
				{@const name = user.handle ? `@${user.handle}` : user.displayName}
				<li class="flex items-start justify-between gap-4 py-4" data-testid="blocked-user">
					<div class="flex min-w-0 flex-col gap-1">
						<p>
							{#if user.handle}<a href="/u/{user.handle}" class="font-medium underline">{name}</a
								>{:else}<strong>{name}</strong>{/if}
							<span class="text-sm text-zinc-600 dark:text-zinc-400"
								>· blocked {dates(user.blockedAt, "date")}{user.fromMessages ? " from messages" : ""}</span
							>
						</p>
						{#if user.note}<p class="text-sm break-words">{user.note}</p>{/if}
						{#if user.history}
							<p class="text-sm text-zinc-600 dark:text-zinc-400">{describeHistory(user.history)}</p>
							{#if user.history.events.length > 0}<BuyerHistoryList events={user.history.events} />{/if}
						{/if}
					</div>
					<form method="POST" action="?/unblock" use:enhance>
						<input type="hidden" name="userId" value={user.userId} />
						<button type="submit" class="text-sm underline"
							>Unblock<span class="sr-only"> {name}</span></button
						>
					</form>
				</li>
			{/each}
		</ul>
	{/if}
</section>
