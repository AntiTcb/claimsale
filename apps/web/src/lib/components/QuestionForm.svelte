<script lang="ts">
	import { COMMENT_MAX_LENGTH, hasPaymentHandle } from "@claimsale/core";
	import { untrack } from "svelte";
	import { enhance } from "$app/forms";
	import type { QuestionsResult } from "#lib/questions.ts";
	import AnswerMediaPicker from "./AnswerMediaPicker.svelte";
	import SubmitButton from "./SubmitButton.svelte";

	/** Asks a question, or answers one when `questionId` is given (QA-post). */
	interface Props {
		questionId?: string;
		/** Set for the seller's answer: photos and video can be added, uploaded for this item (QA-media). */
		mediaFor?: { saleId: string; itemId: string } | undefined;
		label: string;
		submit: string;
		result?: QuestionsResult | null;
		onposted?: () => void;
	}

	let { questionId, mediaFor, label, submit, result = null, onposted }: Props = $props();
	// What was typed comes back when posting failed without JavaScript.
	let body = $state(untrack(() => result?.body ?? ""));
	let sending = $state(false);
	let uploading = $state(false);
	let files = $state(0);
</script>

<form
	method="POST"
	action={questionId ? "?/answer" : "?/ask"}
	use:enhance={() => {
		sending = true;
		return async ({ result: outcome, update }) => {
			await update({ reset: false });
			sending = false;
			if (outcome.type === "success") {
				body = "";
				onposted?.();
			}
		};
	}}
	class="flex flex-col items-start gap-2"
>
	{#if questionId}<input type="hidden" name="questionId" value={questionId} />{/if}
	<label class="flex w-full flex-col gap-1">
		<span class="text-sm font-medium">{label}</span>
		<textarea
			name="body"
			rows={questionId ? 2 : 3}
			required={files === 0}
			maxlength={COMMENT_MAX_LENGTH}
			bind:value={body}
			class="w-full rounded-md border border-zinc-300 bg-white px-3 py-2 dark:border-zinc-700 dark:bg-zinc-950"
		></textarea>
	</label>
	{#if hasPaymentHandle(body)}
		<p class="text-sm text-amber-800 dark:text-amber-300">
			Payment is arranged on the invoice, so leave payment details out. Everyone who can see this sale can
			read this.
		</p>
	{/if}
	{#if mediaFor}
		<AnswerMediaPicker {...mediaFor} bind:uploading bind:count={files} />
	{/if}
	{#if result?.questionError}
		<p role="alert" class="text-sm text-red-700 dark:text-red-400">{result.questionError}</p>
	{/if}
	<SubmitButton
		pending={sending}
		disabled={uploading}
		pendingLabel="Posting…"
		variant={questionId ? "secondary" : "primary"}>{submit}</SubmitButton
	>
</form>
