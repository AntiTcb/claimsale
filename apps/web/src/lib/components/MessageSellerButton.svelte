<script lang="ts">
	import type { SubmitFunction } from "$app/forms";
	import { goto } from "$app/navigation";
	import { parseSaleConversation, type SaleConversation } from "#lib/messaging/thread.ts";
	import ConversationThread from "./ConversationThread.svelte";
	import MessageComposer from "./MessageComposer.svelte";
	import Modal from "./Modal.svelte";
	import Spinner from "./Spinner.svelte";

	/**
	 * "Message the seller" on the sale page: the buyer's conversation about this sale in a modal,
	 * so they keep their place in the sale. It is a link to /s/[slug]/message, which still works
	 * without JavaScript, in a new tab, and for signed-out visitors (who sign in first).
	 *
	 * @spec MSG-one-conversation — an existing conversation continues here.
	 */
	interface Props {
		saleId: string;
		slug: string;
		saleTitle: string;
		sellerName: string;
		signedIn: boolean;
	}

	let { saleId, slug, saleTitle, sellerName, signedIn }: Props = $props();

	const href = $derived(`/s/${slug}/message`);
	let open = $state(false);
	let data = $state.raw<SaleConversation | null>(null);
	let loadFailed = $state(false);
	let sending = $state(false);
	let error = $state<string | undefined>();
	let scroller: HTMLElement | undefined = $state();

	async function load(): Promise<void> {
		loadFailed = false;
		try {
			const response = await fetch(`/api/sales/${encodeURIComponent(saleId)}/conversation`, {
				headers: { accept: "application/json" },
			});
			const fresh = response.ok ? parseSaleConversation(await response.json()) : null;
			if (fresh) data = fresh;
			else loadFailed = true;
		} catch {
			loadFailed = true;
		}
	}

	function show(event: MouseEvent) {
		// A new tab or window, and signing in, go to the page itself.
		if (!signedIn || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
		event.preventDefault();
		open = true;
		void load();
	}

	const send: SubmitFunction = () => {
		sending = true;
		error = undefined;
		return async ({ result, formElement }) => {
			sending = false;
			if (result.type === "redirect") {
				// Sent: the action redirects to the conversation. Anything else is the sign-in page.
				if (!result.location.startsWith("/me/messages/")) {
					await goto(result.location);
					return;
				}
				formElement.reset();
				await load();
				formElement.querySelector("textarea")?.focus();
			} else {
				const reason: unknown = result.type === "failure" ? result.data?.["error"] : undefined;
				error = typeof reason === "string" ? reason : "That didn't go through. Try again.";
			}
		};
	};
</script>

<a
	{href}
	class="underline"
	aria-haspopup={signedIn ? "dialog" : undefined}
	data-sveltekit-preload-data="off"
	onclick={show}>Message the seller</a
>

{#if signedIn}
	<Modal {open} title="Message {sellerName}" onclose={() => (open = false)}>
		<p class="text-sm text-zinc-600 dark:text-zinc-300">About {saleTitle}</p>
		<p class="mt-2 text-sm text-zinc-600 dark:text-zinc-300">
			Asking a question doesn't claim anything. Pay only through the seller's invoice.
		</p>
		{#if loadFailed}
			<p role="alert" class="mt-4 text-sm text-red-700 dark:text-red-400">
				Your messages couldn't be loaded. <a {href} class="underline">Open the message page</a> instead.
			</p>
		{:else if !data}
			<p role="status" class="mt-4 flex items-center gap-2 text-sm"><Spinner /> Loading…</p>
		{/if}
		{#if data}
			{#if data.conversation && open}
				<!-- A scrolling area must be reachable by keyboard. -->
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div
					bind:this={scroller}
					class="mt-4 max-h-[40dvh] overflow-y-auto"
					role="region"
					aria-label="Conversation"
					tabindex="0"
				>
					<!-- Reporting a message posts to the conversation's own page. -->
					<ConversationThread
						conversation={data.conversation}
						canReport={false}
						onrendered={() => scroller?.scrollTo({ top: scroller.scrollHeight })}
					/>
				</div>
				<p class="mt-2 text-sm">
					<a href="/me/messages/{data.conversation.id}" class="underline">Open the full conversation</a>
				</p>
			{/if}
			<div class="mt-4">
				{#if data.blocked}
					<p role="status">The seller isn't accepting messages from you.</p>
				{:else}
					<MessageComposer action="{href}?/send" {error} submit={send} pending={sending} />
				{/if}
			</div>
		{/if}
	</Modal>
{/if}
