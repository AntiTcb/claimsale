<script lang="ts">
	import {
		FEEDBACK_LABELS,
		FEEDBACK_RATING_VALUES,
		positivePercent,
		type FeedbackCounts,
		type FeedbackRating,
	} from "@claimsale/core";
	import { useDates } from "#lib/time-zone.svelte.ts";
	import FeedbackIcon from "./FeedbackIcon.svelte";

	/** What others said about a user after completed orders (REP-feedback). */
	interface Props {
		counts: FeedbackCounts;
		recent: readonly {
			readonly id: string;
			readonly rating: FeedbackRating;
			readonly comment: string;
			readonly fromRole: "buyer" | "seller";
			readonly fromHandle: string | null;
			readonly createdAt: number;
			/** The sale it's about, when this viewer may be shown it. */
			readonly sale: { readonly slug: string; readonly title: string } | null;
		}[];
	}

	let { counts, recent }: Props = $props();
	const dates = useDates();
	const percent = $derived(positivePercent(counts));
	const STYLES: Record<FeedbackRating, string> = {
		positive: "text-green-800 dark:text-green-300",
		neutral: "text-zinc-700 dark:text-zinc-300",
		negative: "text-red-700 dark:text-red-400",
	};
</script>

<h2 class="mt-8 text-lg font-semibold">Feedback</h2>
{#if recent.length === 0}
	<p class="mt-2 text-zinc-600 dark:text-zinc-300">No feedback yet.</p>
{:else}
	<div class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1" data-testid="feedback-summary">
		{#if percent !== null}<span class="font-semibold">{percent}% positive</span>{/if}
		{#each FEEDBACK_RATING_VALUES as rating (rating)}
			<span class="inline-flex items-center gap-1.5">
				<FeedbackIcon {rating} />
				{counts[rating]}
				{FEEDBACK_LABELS[rating].toLowerCase()}
			</span>
		{/each}
	</div>
	<ul class="mt-3 flex flex-col gap-3">
		{#each recent as entry (entry.id)}
			<li class="rounded-md border border-zinc-200 p-3 dark:border-zinc-800">
				<p class="text-sm">
					<span class="inline-flex items-center gap-1.5 align-bottom font-medium {STYLES[entry.rating]}"
						><FeedbackIcon rating={entry.rating} />{FEEDBACK_LABELS[entry.rating]}</span
					>
					from {entry.fromHandle ? `@${entry.fromHandle}` : "a user"} ({entry.fromRole}) · {dates(
						entry.createdAt,
						"monthYear",
					)}
				</p>
				{#if entry.comment}<p class="mt-1 whitespace-pre-line">{entry.comment}</p>{/if}
				{#if entry.sale}
					<p class="mt-1 text-sm break-words">
						Sale: <a href="/s/{entry.sale.slug}" class="underline">{entry.sale.title}</a>
					</p>
				{/if}
			</li>
		{/each}
	</ul>
{/if}
