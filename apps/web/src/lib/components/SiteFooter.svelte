<script lang="ts">
	import type { Theme } from "#lib/theme.ts";
	import ThemeSwitcher from "./ThemeSwitcher.svelte";

	interface Props {
		year?: number;
		theme?: Theme;
		/** This page's path, for the theme switcher without JavaScript. */
		path?: string;
	}

	let { year = new Date().getFullYear(), theme = "system", path = "/" }: Props = $props();
</script>

<footer
	class="page-wide border-t border-zinc-200 py-6 text-sm text-zinc-500 dark:border-zinc-800 dark:text-zinc-400"
>
	<div class="mb-3 flex flex-wrap items-center justify-between gap-3">
		<nav aria-label="Site" class="flex flex-wrap gap-x-4 gap-y-1">
			<a href="/browse" class="hover:underline">Browse</a>
			<a href="/policies/prohibited-items" class="hover:underline">Prohibited items</a>
		</nav>
		<ThemeSwitcher {theme} back={path} compact />
	</div>
	<p>{`© ${year} ClaimSale`}</p>
	<p>
		ClaimSale is not affiliated with, endorsed by, or sponsored by Konami, The Pokémon Company, Wizards of the
		Coast, Riot Games, or any other trading card game publisher.
	</p>
</footer>
