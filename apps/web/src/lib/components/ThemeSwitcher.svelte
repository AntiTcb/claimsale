<script lang="ts">
	import { THEME_LABELS, THEMES, type Theme } from "#lib/theme.ts";
	import { themeChoice } from "#lib/theme-choice.svelte.ts";

	/**
	 * System / Light / Dark. With JavaScript a choice applies at once; without it the form
	 * posts to /theme, which saves it and comes back to this page.
	 */
	interface Props {
		theme: Theme;
		/** Smaller, for the footer. */
		compact?: boolean;
		/** Where the no-JavaScript form comes back to: this page's path. */
		back?: string;
	}

	let { theme, compact = false, back = "/" }: Props = $props();
	const current = $derived(themeChoice.chosen ?? theme);

	const ICONS: Record<Theme, string> = {
		system: "M4 5h16v11H4zM9 20h6M12 16v4",
		light:
			"M12 3v2M12 19v2M5 12H3M21 12h-2M6.3 6.3 4.9 4.9M19.1 19.1l-1.4-1.4M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
		dark: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z",
	};
</script>

<form method="POST" action="/theme" class="inline-flex">
	<input type="hidden" name="back" value={back} />
	<fieldset
		class="inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-800 dark:bg-zinc-900"
	>
		<legend class="sr-only">Theme</legend>
		{#each THEMES as option (option)}
			<label
				class="flex cursor-pointer items-center gap-1.5 rounded-md text-zinc-600 transition-colors has-checked:bg-white has-checked:text-zinc-900 has-checked:shadow-sm has-focus-visible:outline-2 has-focus-visible:outline-brand dark:has-focus-visible:outline-brand-dark dark:text-zinc-400 dark:has-checked:bg-zinc-700 dark:has-checked:text-zinc-100 {compact
					? 'px-2 py-1 text-xs'
					: 'px-3 py-1.5 text-sm'}"
			>
				<input
					type="radio"
					name="theme"
					value={option}
					checked={current === option}
					class="sr-only"
					onchange={() => themeChoice.choose(option)}
				/>
				<svg
					viewBox="0 0 24 24"
					class={compact ? "size-3.5" : "size-4"}
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"><path d={ICONS[option]} /></svg
				>
				{THEME_LABELS[option]}
			</label>
		{/each}
	</fieldset>
	<noscript>
		<button
			type="submit"
			class="ml-2 rounded-md border border-zinc-300 px-2 py-1 text-xs dark:border-zinc-700">Apply</button
		>
	</noscript>
</form>
