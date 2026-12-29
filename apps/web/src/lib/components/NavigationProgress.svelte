<script lang="ts">
	import { untrack } from "svelte";

	/**
	 * The loading bar under the header while a page navigation is on its way. It fills most of
	 * the way, then completes when the page arrives. Quick navigations never show it, and it
	 * sticks to the top of the window once the header has scrolled away.
	 */
	interface Props {
		active: boolean;
		/** How long a navigation may take before the bar shows, in ms. */
		delay?: number;
	}

	let { active, delay = 120 }: Props = $props();
	let phase: "idle" | "loading" | "done" = $state("idle");

	$effect(() => {
		if (active) {
			const timer = setTimeout(() => (phase = "loading"), delay);
			return () => clearTimeout(timer);
		}
		if (untrack(() => phase) === "idle") return;
		phase = "done";
		const timer = setTimeout(() => (phase = "idle"), 300);
		return () => clearTimeout(timer);
	});
</script>

<div class="pointer-events-none sticky top-0 z-30 h-0">
	{#if phase !== "idle"}
		<div
			class="h-0.5 overflow-hidden"
			role={phase === "loading" ? "progressbar" : undefined}
			aria-label={phase === "loading" ? "Loading page" : undefined}
			data-testid="navigation-progress"
		>
			<div class="bar h-full origin-left bg-brand dark:bg-brand-dark" class:done={phase === "done"}></div>
		</div>
	{/if}
</div>

<style>
	.bar {
		transform: scaleX(0.9);
		animation: fill 8s cubic-bezier(0.1, 0.7, 0.1, 1);
	}
	.bar.done {
		transform: none;
		animation: fade 300ms ease-in forwards;
	}
	@keyframes fill {
		from {
			transform: scaleX(0);
		}
	}
	@keyframes fade {
		to {
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.bar,
		.bar.done {
			animation: none;
		}
	}
</style>
