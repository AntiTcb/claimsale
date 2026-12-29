<script lang="ts">
	import type { FeedbackRating } from "@claimsale/core";

	/** Thumbs up, a dash or thumbs down. Decorative: always show it beside the rating's name. */
	interface Props {
		rating: FeedbackRating;
	}

	let { rating }: Props = $props();
	const COLORS: Record<FeedbackRating, string> = {
		positive: "text-green-700 dark:text-green-400",
		neutral: "text-zinc-600 dark:text-zinc-400",
		negative: "text-red-700 dark:text-red-400",
	};
</script>

<svg
	aria-hidden="true"
	data-rating={rating}
	viewBox="0 0 24 24"
	class="inline-block size-5 shrink-0 {COLORS[rating]}"
	fill="none"
	stroke="currentColor"
	stroke-width="2"
	stroke-linecap="round"
	stroke-linejoin="round"
>
	{#if rating === "neutral"}
		<circle cx="12" cy="12" r="9" />
		<path d="M8 12h8" />
	{:else}
		<g transform={rating === "negative" ? "rotate(180 12 12)" : undefined}>
			<path d="M3 11h4v10H3z" />
			<path d="M7 11l4-8a3 3 0 0 1 3 3v3h5a2 2 0 0 1 2 2.3l-1.3 8a2 2 0 0 1-2 1.7H7" />
		</g>
	{/if}
</svg>
