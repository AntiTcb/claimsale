<script lang="ts">
	import { REPORT_REASONS } from "@claimsale/core";
	import { enhance } from "$app/forms";
	import Modal from "./Modal.svelte";
	import SubmitButton from "./SubmitButton.svelte";
	import { untrack } from "svelte";
	import { REPORT_REASON_LABELS, type ReportReason } from "#lib/report-reasons.ts";

	/**
	 * "Report" for a sale, a user, a message or a Q&A comment (ADMIN-report-queue, MSG-report, QA-report): a form in a modal.
	 * It posts to the page's `?/report`
	 * action, which works out the target on the server (user IDs never reach the page) and
	 * files it with WS-I's `fileReport`. Signed-out visitors get a sign-in link instead.
	 */
	interface Props {
		kind: "sale" | "user" | "message" | "comment";
		/** What the screen reader hears after "Report", e.g. "this sale". */
		what: string;
		signedIn?: boolean;
		/** Where sign-in returns to. */
		next?: string;
		/** The reported message, for `kind` "message". */
		messageId?: string;
		/** The reported question or answer, for `kind` "comment". */
		commentId?: string;
		/** The page's form result for the report action, if any. */
		result?: { reported?: boolean; reportError?: string } | null;
	}

	let { kind, what, signedIn = true, next = "/", messageId, commentId, result = null }: Props = $props();

	const REASONS: Record<Props["kind"], ReportReason[]> = {
		sale: ["counterfeit", "stolen_photo", "prohibited_item", "scam", "other"],
		user: ["scam", "harassment", "spam", "off_platform_payment", "counterfeit", "other"],
		message: [...REPORT_REASONS],
		comment: [...REPORT_REASONS],
	};
	const HIDDEN_FROM: Record<Props["kind"], string> = {
		sale: "the seller",
		user: "the person",
		message: "the sender",
		comment: "the person who wrote it",
	};
	// Open when there's already a result, so the thanks or the error is seen.
	let open = $state(untrack(() => result !== null));
	let sending = $state(false);
	const field =
		"w-full rounded-md border border-zinc-300 bg-white px-3 py-2 dark:border-zinc-700 dark:bg-zinc-950";
</script>

{#if !signedIn}
	<a href="/login?next={encodeURIComponent(next)}" class="text-sm underline"
		>Report<span class="sr-only">{` ${what}`}</span></a
	>
{:else}
	<button
		type="button"
		class="cursor-pointer text-sm underline"
		aria-haspopup="dialog"
		onclick={() => (open = true)}>Report<span class="sr-only">{` ${what}`}</span></button
	>
	<Modal {open} title="Report {what}" onclose={() => (open = false)}>
		{#if result?.reported}
			<p role="status" class="mt-3 text-green-800 dark:text-green-300">Thanks. An admin will look at it.</p>
		{:else}
			<form
				method="POST"
				action="?/report"
				use:enhance={() => {
					sending = true;
					return async ({ update }) => {
						await update();
						sending = false;
					};
				}}
				class="mt-3 flex flex-col gap-4"
			>
				{#if messageId}<input type="hidden" name="messageId" value={messageId} />{/if}
				{#if commentId}<input type="hidden" name="commentId" value={commentId} />{/if}
				<p class="text-sm text-zinc-600 dark:text-zinc-300">
					Only ClaimSale's admins see your report, not {HIDDEN_FROM[kind]}.
				</p>
				<label class="flex flex-col gap-1">
					<span class="text-sm font-medium">Reason</span>
					<select name="reason" required class={field}>
						<option value="" disabled selected>Pick one</option>
						{#each REASONS[kind] as r (r)}<option value={r}>{REPORT_REASON_LABELS[r]}</option>{/each}
					</select>
				</label>
				<label class="flex flex-col gap-1">
					<span class="text-sm font-medium">Details (optional)</span>
					<textarea name="details" maxlength={kind === "message" ? 1000 : 2000} rows="4" class={field}
					></textarea>
				</label>
				{#if result?.reportError}<p role="alert" class="text-sm text-red-700 dark:text-red-400">
						{result.reportError}
					</p>{/if}
				<div class="flex justify-end gap-2">
					<button
						type="button"
						class="rounded-md px-4 py-2 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
						onclick={() => (open = false)}>Cancel</button
					>
					<SubmitButton pending={sending} pendingLabel="Sending…">Send report</SubmitButton>
				</div>
			</form>
		{/if}
	</Modal>
{/if}
