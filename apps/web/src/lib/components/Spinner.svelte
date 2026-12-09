<script lang="ts">
	/**
	 * A small spinning ring for buttons and inline "working…" states. Decorative: the text next
	 * to it says what's happening ("Claiming…"), so screen readers skip the ring itself.
	 */
	interface Props {
		class?: string;
	}

	let { class: className = "size-4" }: Props = $props();
</script>

<svg
	class="shrink-0 animate-spin motion-reduce:animate-[spin_1.5s_linear_infinite] {className}"
	viewBox="0 0 24 24"
	fill="none"
	aria-hidden="true"
	data-testid="spinner"
>
	<circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" />
	<path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
</svg>
