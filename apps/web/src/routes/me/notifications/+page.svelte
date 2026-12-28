<script lang="ts">
	import { enhance } from "$app/forms";
	import NotificationList from "#lib/components/NotificationList.svelte";
	import PushToggle from "#lib/components/PushToggle.svelte";
	import type { PageProps } from "./$types";

	let { data, form }: PageProps = $props();
	const unread = $derived(data.notifications.filter((n) => !n.read).length);
</script>

<svelte:head>
	<title>Notifications · ClaimSale</title>
</svelte:head>

<section class="mx-auto max-w-xl px-4 py-10">
	<div class="flex flex-wrap items-center justify-between gap-2">
		<h1 class="text-2xl font-bold tracking-tight">Notifications</h1>
		{#if unread > 0}
			<form method="POST" action="?/readAll" use:enhance>
				<button type="submit" class="text-sm underline">Mark all as read</button>
			</form>
		{/if}
	</div>
	{#if form?.action === "open" && "message" in form}
		<p role="alert" class="mt-4 text-red-700 dark:text-red-400">{form.message}</p>
	{/if}
	<NotificationList notifications={data.notifications} />

	<p class="mt-8 text-sm">
		<a href="/me/messages" class="underline">Messages</a> ·
		<a href="/me/want-list" class="underline">Want list</a>
	</p>

	{#if data.push}<PushToggle publicKey={data.push.publicKey} endpoint={data.push.endpoint} />{/if}

	<h2 class="mt-10 text-lg font-semibold">{data.push ? "What we send you" : "Email"}</h2>
	<p class="mt-1 text-sm text-zinc-600 dark:text-zinc-300">
		Everything shows here. Choose what we also {data.push
			? "email you or push to your devices"
			: "email you"}.
		{#if !data.emailVerified}<strong>Confirm your email address to get any email.</strong>{/if}
	</p>
	{#if form?.action === "preferences" && "saved" in form}
		<p role="status" class="mt-2 text-green-800 dark:text-green-300">Preferences saved.</p>
	{/if}
	<form
		method="POST"
		action="?/preferences"
		use:enhance={() =>
			({ update }) =>
				update({ reset: false })}
		class="mt-4 flex flex-col gap-4"
	>
		{#if data.push}<input type="hidden" name="pushShown" value="1" />{/if}
		{#each data.categories as category (category.id)}
			<fieldset class="flex items-start justify-between gap-4">
				<legend class="sr-only">{category.label}</legend>
				<div>
					<p class="font-medium" aria-hidden="true">{category.label}</p>
					<p class="text-sm text-zinc-600 dark:text-zinc-300">{category.hint}</p>
				</div>
				<div class="flex shrink-0 gap-4">
					<label class="flex items-center gap-2"
						><input type="checkbox" name="email" value={category.id} checked={category.email} /> Email</label
					>
					{#if data.push}
						<label class="flex items-center gap-2"
							><input type="checkbox" name="push" value={category.id} checked={category.push} /> Push</label
						>
					{/if}
				</div>
			</fieldset>
		{/each}
		<button
			type="submit"
			class="self-start rounded-md bg-zinc-900 px-3 py-1.5 text-white dark:bg-zinc-100 dark:text-zinc-900"
			>Save preferences</button
		>
	</form>
</section>
