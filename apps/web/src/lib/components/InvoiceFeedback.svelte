<script lang="ts">
	import {
		FEEDBACK_COMMENT_MAX,
		FEEDBACK_LABELS,
		FEEDBACK_RATING_VALUES,
		type FeedbackRating,
	} from "@claimsale/core";
	import { enhance } from "$app/forms";
	import FeedbackIcon from "./FeedbackIcon.svelte";

	/** Feedback on a completed invoice (REP-feedback): the form until it's left, then both sides'. */
	interface Entry {
		readonly rating: FeedbackRating;
		readonly comment: string;
	}
	interface Props {
		mine: Entry | null;
		theirs: Entry | null;
		/** The other side's name, e.g. "@ash". */
		other: string;
		/** Refills the form after a rejected post. */
		values?: { readonly rating: string; readonly comment: string } | null;
	}

	let { mine, theirs, other, values = null }: Props = $props();
</script>

<section id="feedback" class="mt-8" aria-labelledby="feedback-heading">
	<h2 id="feedback-heading" class="text-lg font-semibold">Feedback</h2>
	{#if theirs}
		<p class="mt-2" data-testid="feedback-theirs">
			<FeedbackIcon rating={theirs.rating} />
			{other} left you <span class="font-medium">{FEEDBACK_LABELS[theirs.rating].toLowerCase()}</span>
			feedback{theirs.comment ? `: “${theirs.comment}”` : "."}
		</p>
	{/if}
	{#if mine}
		<p class="mt-2" data-testid="feedback-mine">
			<FeedbackIcon rating={mine.rating} />
			You left <span class="font-medium">{FEEDBACK_LABELS[mine.rating].toLowerCase()}</span>
			feedback{mine.comment ? `: “${mine.comment}”` : "."}
		</p>
	{:else}
		<form method="POST" action="?/feedback" use:enhance class="mt-2 flex flex-col gap-3">
			<fieldset class="flex flex-wrap gap-4">
				<legend class="mb-1 text-sm font-medium">How was it with {other}?</legend>
				{#each FEEDBACK_RATING_VALUES as rating (rating)}
					<label class="flex items-center gap-2">
						<input type="radio" name="rating" value={rating} checked={values?.rating === rating} required />
						<FeedbackIcon {rating} />
						{FEEDBACK_LABELS[rating]}
					</label>
				{/each}
			</fieldset>
			<div class="flex flex-col gap-1">
				<label for="feedback-comment" class="text-sm font-medium">Comment (optional)</label>
				<textarea
					id="feedback-comment"
					name="comment"
					rows="3"
					maxlength={FEEDBACK_COMMENT_MAX}
					value={values?.comment ?? ""}
					class="rounded-md border border-zinc-300 bg-white px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900"
				></textarea>
				<p class="text-sm text-zinc-600 dark:text-zinc-400">
					Public on {other}'s profile. It can't be changed later.
				</p>
			</div>
			<button
				type="submit"
				class="self-start rounded-md bg-zinc-900 px-4 py-2 text-white dark:bg-zinc-100 dark:text-zinc-900"
				>Leave feedback</button
			>
		</form>
	{/if}
</section>
