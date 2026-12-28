<script lang="ts">
	import { onMount } from "svelte";
	import { pushState, turnOff, turnOn, type PushState } from "#lib/push-client.ts";

	/** Web push for this browser (PUSH-preferences). Shown only when push is set up (PUSH-off). */
	interface Props {
		publicKey: string;
		/** Where the server sends this session's pushes, or null. */
		endpoint: string | null;
	}
	let { publicKey, endpoint }: Props = $props();

	let push = $state<PushState>("unknown");
	let busy = $state(false);
	let failed = $state(false);

	onMount(async () => {
		push = await pushState(endpoint).catch(() => "unsupported" as const);
	});

	async function toggle() {
		busy = true;
		failed = false;
		try {
			if (push === "on") {
				await turnOff();
				push = "off";
			} else push = (await turnOn(publicKey)).state;
		} catch {
			failed = true;
		} finally {
			busy = false;
		}
	}
</script>

<section class="mt-10" aria-labelledby="push-title">
	<h2 id="push-title" class="text-lg font-semibold">This device</h2>
	{#if push === "unsupported"}
		<p class="mt-1 text-sm text-zinc-600 dark:text-zinc-300">This browser can't show push notifications.</p>
	{:else if push === "needs_install"}
		<p class="mt-1 text-sm text-zinc-600 dark:text-zinc-300">
			To get push notifications here, add ClaimSale to your home screen (Share, then Add to Home Screen) and
			open it from there.
		</p>
	{:else if push === "blocked"}
		<p class="mt-1 text-sm text-zinc-600 dark:text-zinc-300">
			Notifications from ClaimSale are blocked in this browser. Allow them in its site settings, then reload
			this page.
		</p>
	{:else}
		<p class="mt-1 text-sm text-zinc-600 dark:text-zinc-300" role="status">
			{push === "on"
				? "Push notifications are on here until you sign out."
				: "Get a notification on this device even when ClaimSale isn't open."}
		</p>
		<button
			type="button"
			onclick={toggle}
			disabled={busy || push === "unknown"}
			class="mt-3 cursor-pointer rounded-md border border-zinc-400 px-3 py-1.5 disabled:cursor-default disabled:opacity-60 dark:border-zinc-600"
			>{push === "on" ? "Turn off push" : "Turn on push"}</button
		>
	{/if}
	{#if failed}
		<p role="alert" class="mt-2 text-sm text-red-700 dark:text-red-400">That didn't work. Try again.</p>
	{/if}
</section>
