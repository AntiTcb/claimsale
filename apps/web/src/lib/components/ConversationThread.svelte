<script lang="ts">
	import { watchConversation } from "#lib/messaging/live.ts";
	import { parseThreadMessage, type MessageReportResult, type ThreadMessage } from "#lib/messaging/thread.ts";
	import MessageThread from "./MessageThread.svelte";

	/** A conversation's messages, kept current while shown: the thread page and the sale page's modal. */
	interface Props {
		conversation: { readonly id: string; readonly messages: readonly ThreadMessage[] };
		canReport?: boolean;
		report?: MessageReportResult | null;
		/** Called with the number of messages shown, after they render. */
		onrendered?: (count: number) => void;
	}

	let { conversation, canReport = true, report = null, onrendered }: Props = $props();
	let live = $state<ThreadMessage[]>([]);
	const messages = $derived([
		...conversation.messages,
		...live.filter((m) => !conversation.messages.some((s) => s.id === m.id)),
	]);

	// New messages from the other side arrive through the conversation feed (see live.ts for the
	// WebSocket seam). Restarted whenever the server data changes (after a send or a reload).
	$effect(() => {
		const id = conversation.id;
		const newest = conversation.messages.at(-1)?.createdAt ?? 0;
		live = [];
		const feed = watchConversation<ThreadMessage>(id, newest, (fresh) => (live = [...live, ...fresh]), {
			parse: parseThreadMessage,
		});
		return () => feed.stop();
	});

	$effect(() => onrendered?.(messages.length));
</script>

<MessageThread {messages} {canReport} {report} />
