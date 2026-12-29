<script lang="ts">
	import { enhance } from "$app/forms";
	import type { CommentView, QuestionsResult, QuestionThread } from "#lib/questions.ts";
	import { useDates } from "#lib/time-zone.svelte.ts";
	import AnswerMedia from "./AnswerMedia.svelte";
	import QuestionForm from "./QuestionForm.svelte";
	import ReportButton from "./ReportButton.svelte";

	/**
	 * An item's questions and answers (PLAN §3 "Q&A"), apart from claims.
	 *
	 * @spec QA-threads — the seller's answers are highlighted.
	 */
	interface Props {
		saleId: string;
		itemId: string;
		threads: readonly QuestionThread[];
		signedIn: boolean;
		isSeller: boolean;
		canAsk: boolean;
		canAnswer: boolean;
		/** Why this visitor can't ask, if there is a reason to show. */
		askHint?: string | null;
		signInHref: string;
		result?: QuestionsResult | null;
	}

	let {
		saleId,
		itemId,
		threads,
		signedIn,
		isSeller,
		canAsk,
		canAnswer,
		askHint = null,
		signInHref,
		result = null,
	}: Props = $props();
	const dates = useDates();
	let answering = $state<string | null>(null);
	const resultFor = (id: string) => (result?.target === id ? result : null);
	const who = (c: CommentView) =>
		c.mine ? "you" : c.author?.handle ? `@${c.author.handle}` : (c.author?.displayName ?? "someone");
</script>

{#snippet comment(c: CommentView)}
	{#if c.body === null}
		<p class="text-sm text-zinc-600 italic dark:text-zinc-400">This question was removed.</p>
	{:else}
		<p class="text-sm text-zinc-600 dark:text-zinc-400">
			<span class="font-medium text-zinc-900 dark:text-zinc-100"
				>{c.author?.handle ? `@${c.author.handle}` : c.author?.displayName}</span
			>
			{#if c.fromSeller}
				<span
					class="ml-1 rounded bg-sky-200 px-1.5 py-0.5 text-xs font-medium text-sky-950 dark:bg-sky-800 dark:text-sky-50"
					>Seller</span
				>
			{/if}
			· {dates(c.createdAt)}
		</p>
		{#if c.body}<p class="mt-1 break-words whitespace-pre-line">{c.body}</p>{/if}
		<AnswerMedia media={c.media} />
		{#if c.paymentWarning}
			<p
				role="note"
				class="mt-1 rounded border border-amber-400 bg-amber-50 px-2 py-1 text-sm text-amber-900 dark:border-amber-600 dark:bg-amber-950 dark:text-amber-200"
			>
				Careful: this mentions paying outside the invoice. Pay only the way the seller's invoice lists.
			</p>
		{/if}
		{#if c.canRemove || (signedIn && !c.mine)}
			<div class="mt-1 flex flex-wrap items-baseline gap-3 text-zinc-600 dark:text-zinc-400">
				{#if c.canRemove}
					<form method="POST" action="?/remove" use:enhance>
						<input type="hidden" name="commentId" value={c.id} />
						<button type="submit" class="cursor-pointer text-sm underline"
							>Remove<span class="sr-only"> what {who(c)} wrote</span></button
						>
					</form>
				{/if}
				{#if signedIn && !c.mine}
					<ReportButton
						kind="comment"
						what="what {who(c)} wrote"
						commentId={c.id}
						result={resultFor(c.id)?.reported || resultFor(c.id)?.reportError ? resultFor(c.id) : null}
					/>
				{/if}
			</div>
		{/if}
		{#if resultFor(c.id)?.questionError && c.canRemove && answering !== c.id}
			<p role="alert" class="text-sm text-red-700 dark:text-red-400">{resultFor(c.id)?.questionError}</p>
		{/if}
	{/if}
{/snippet}

<section
	id="questions"
	aria-labelledby="questions-heading"
	class="mt-10 max-w-3xl border-t border-zinc-200 pt-6 dark:border-zinc-800"
>
	<h2 id="questions-heading" class="text-xl font-semibold">Questions</h2>
	<p class="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
		{#if !isSeller && canAsk}Need a closer look? Ask the seller for a specific photo or a video.{/if}
		Everyone who can see this sale can see these. Asking doesn't claim the item.
	</p>

	{#if canAsk && signedIn}
		<div class="mt-4">
			<QuestionForm label="Ask about this item" submit="Ask" result={resultFor("new")} />
		</div>
	{:else if canAsk}
		<p class="mt-4"><a href={signInHref} class="underline">Sign in to ask a question</a></p>
	{:else if askHint}
		<p class="mt-4 text-sm">{askHint}</p>
	{/if}

	{#if threads.length === 0}
		<p class="mt-4 text-sm text-zinc-600 dark:text-zinc-400">No questions yet.</p>
	{:else}
		<ul class="mt-6 flex flex-col gap-6">
			{#each threads as thread (thread.question.id)}
				{@const id = thread.question.id}
				<li data-testid="question">
					{@render comment(thread.question)}
					{#if thread.answers.length > 0}
						<ul class="mt-3 flex flex-col gap-3 border-l-2 border-zinc-200 pl-4 dark:border-zinc-800">
							{#each thread.answers as answer (answer.id)}
								<li
									data-testid="answer"
									class={answer.fromSeller ? "rounded-md bg-sky-50 p-3 dark:bg-sky-950" : ""}
								>
									{@render comment(answer)}
								</li>
							{/each}
						</ul>
					{/if}
					{#if canAnswer && signedIn && thread.question.body !== null}
						<div class="mt-2">
							{#if answering === id}
								<QuestionForm
									questionId={id}
									mediaFor={isSeller ? { saleId, itemId } : undefined}
									label={isSeller ? "Your answer" : "Your reply"}
									submit={isSeller ? "Post answer" : "Post reply"}
									result={resultFor(id)}
									onposted={() => (answering = null)}
								/>
							{:else}
								<button
									type="button"
									class="cursor-pointer text-sm font-medium underline"
									onclick={() => (answering = id)}
									>{isSeller ? "Answer" : "Reply"}<span class="sr-only">
										to {who(thread.question)}</span
									></button
								>
							{/if}
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</section>
