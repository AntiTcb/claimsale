<script lang="ts">
	import type { MessageReportResult, ThreadMessage } from "#lib/messaging/thread.ts";
	import { useDates } from "#lib/time-zone.svelte.ts";
	import ReportButton from "./ReportButton.svelte";

	interface Props {
		messages: readonly ThreadMessage[];
		/** Offer to report the other side's messages. */
		canReport?: boolean;
		/** What came of the last report sent from this page. */
		report?: MessageReportResult | null;
	}

	let { messages, canReport = true, report = null }: Props = $props();
	const dates = useDates();

	const when = (at: number) => dates(at, "relative");
</script>

{#if messages.length === 0}
	<p class="text-zinc-600 dark:text-zinc-300">No messages yet.</p>
{:else}
	<ol class="flex flex-col gap-3" aria-label="Messages" aria-live="polite">
		{#each messages as message (message.id)}
			<li class="flex flex-col {message.mine ? 'items-end' : 'items-start'}" data-testid="message">
				<div
					class="max-w-[85%] rounded-lg px-3 py-2 {message.mine
						? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
						: 'bg-zinc-100 dark:bg-zinc-800'}"
				>
					<p class="text-xs opacity-75">
						{message.mine ? "You" : message.senderName} ·
						<time datetime={new Date(message.createdAt).toISOString()} title={dates(message.createdAt)}
							>{when(message.createdAt)}</time
						>
					</p>
					{#if message.body}<p class="whitespace-pre-wrap break-words">{message.body}</p>{/if}
					{#each message.attachments as photo, i (photo.id)}
						<a href={photo.url} target="_blank" rel="noopener" class="mt-2 block">
							<img
								src={photo.url}
								alt="Photo {i + 1} from {message.mine ? 'you' : message.senderName}"
								width={photo.width ?? undefined}
								height={photo.height ?? undefined}
								loading="lazy"
								class="h-auto max-h-64 w-auto max-w-full rounded"
							/>
						</a>
					{/each}
				</div>
				{#if message.paymentWarning}
					<p
						role="note"
						class="mt-1 max-w-[85%] rounded border border-amber-400 bg-amber-50 px-2 py-1 text-sm text-amber-900 dark:border-amber-600 dark:bg-amber-950 dark:text-amber-200"
					>
						Careful: this message mentions paying outside the invoice. Pay only the way the seller's invoice
						lists, never "friends and family", and report anyone who asks you to.
					</p>
				{/if}
				{#if canReport && !message.mine}
					<div class="mt-1 text-zinc-600 dark:text-zinc-400">
						<ReportButton
							kind="message"
							what="this message from {message.senderName}"
							messageId={message.id}
							result={report?.messageId === message.id ? report : null}
						/>
					</div>
				{/if}
			</li>
		{/each}
	</ol>
{/if}
