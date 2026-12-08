<script lang="ts">
	import type { Snippet } from "svelte";
	import Spinner from "./Spinner.svelte";

	/**
	 * A form's submit button that shows a spinner and its busy text while the form is on its
	 * way (pages pass `pending` from `use:enhance`). Without JavaScript it is a plain button.
	 */
	interface Props {
		pending?: boolean;
		/** What the button says while pending ("Saving…"). */
		pendingLabel?: string;
		variant?: "primary" | "secondary";
		disabled?: boolean;
		class?: string;
		children: Snippet;
	}

	let {
		pending = false,
		pendingLabel = "Saving…",
		variant = "primary",
		disabled = false,
		class: className = "",
		children,
	}: Props = $props();

	const styles = {
		primary:
			"bg-zinc-900 text-white hover:bg-zinc-700 disabled:hover:bg-zinc-900 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300 dark:disabled:hover:bg-zinc-100",
		secondary:
			"border border-zinc-300 hover:bg-zinc-100 disabled:hover:bg-transparent dark:border-zinc-700 dark:hover:bg-zinc-800",
	};
</script>

<button
	type="submit"
	disabled={disabled || pending}
	aria-busy={pending}
	class="inline-flex items-center justify-center gap-1.5 rounded-md px-4 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 {styles[
		variant
	]} {className}"
>
	{#if pending}<Spinner />{pendingLabel}{:else}{@render children()}{/if}
</button>
