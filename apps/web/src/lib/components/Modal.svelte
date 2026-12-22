<script lang="ts">
	import type { Snippet } from "svelte";

	/**
	 * A titled modal <dialog>: focus moves into it, the page behind is inert, and Escape or the
	 * close button closes it. A click on the backdrop doesn't, so a half-written form isn't lost;
	 * its content also stays mounted while closed, so reopening shows what was typed.
	 */
	interface Props {
		open: boolean;
		title: string;
		onclose: () => void;
		children: Snippet;
	}

	let { open, title, onclose, children }: Props = $props();

	const titleId = $props.id();
	let dialog: HTMLDialogElement | undefined = $state();

	$effect(() => {
		if (!dialog) return;
		if (open && !dialog.open) dialog.showModal();
		else if (!open && dialog.open) dialog.close();
	});
</script>

<dialog
	bind:this={dialog}
	aria-labelledby={titleId}
	class="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-lg bg-white p-5 text-base text-zinc-900 shadow-xl backdrop:bg-black/50 dark:bg-zinc-900 dark:text-zinc-100"
	{onclose}
>
	<div class="flex items-start justify-between gap-4">
		<h2 id={titleId} class="min-w-0 text-lg font-semibold break-words">{title}</h2>
		<button
			type="button"
			class="-mt-1 -mr-1 inline-flex size-8 shrink-0 items-center justify-center rounded-md text-xl leading-none hover:bg-zinc-100 dark:hover:bg-zinc-800"
			aria-label="Close"
			onclick={() => onclose()}><span aria-hidden="true">×</span></button
		>
	</div>
	{@render children()}
</dialog>
