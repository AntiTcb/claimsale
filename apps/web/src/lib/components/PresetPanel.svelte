<script lang="ts">
	import type { Action } from "svelte/action";
	import type { PresetSummary } from "#lib/presets.ts";
	import TextField from "./TextField.svelte";

	/** Saved shipping and payment presets on a sale's shipping page (PRESET-seller). */
	interface Props {
		presets: readonly PresetSummary[];
		/** The sale's terms can still change (not closed). */
		canApply: boolean;
		error?: string | undefined;
		enhance?: Action<HTMLFormElement>;
	}
	let { presets, canApply, error, enhance = () => {} }: Props = $props();
	const button = "rounded-md border border-zinc-400 px-3 py-1 text-sm dark:border-zinc-600";
</script>

<section class="rounded-md border border-zinc-300 p-4 dark:border-zinc-700" aria-labelledby="presets-title">
	<h2 id="presets-title" class="text-lg font-semibold">Presets</h2>
	<p class="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
		Reuse shipping options, accepted payment methods, the payment deadline and the invoice settings in your
		other sales. Changing a preset later never changes a sale.
	</p>
	{#if presets.length > 0}
		<ul class="mt-3 divide-y divide-zinc-200 dark:divide-zinc-800">
			{#each presets as preset (preset.id)}
				<li class="flex flex-wrap items-center justify-between gap-2 py-3" data-testid="preset">
					<div class="min-w-0">
						<p class="font-medium break-words">
							{preset.name}{#if preset.isDefault}<span class="text-sm font-normal">
									· used for new sales</span
								>{/if}
						</p>
						<p class="text-sm text-zinc-600 dark:text-zinc-400">
							{[...preset.shipping, ...preset.payment].join(", ")}
						</p>
					</div>
					<div class="flex flex-wrap gap-2">
						{#if canApply}
							<form method="POST" action="?/applyPreset" use:enhance>
								<input type="hidden" name="presetId" value={preset.id} />
								<button class={button}>Use<span class="sr-only"> {preset.name}</span> here</button>
							</form>
						{/if}
						<form method="POST" action="?/defaultPreset" use:enhance>
							<input type="hidden" name="presetId" value={preset.isDefault ? "" : preset.id} />
							<button class={button}
								>{preset.isDefault ? "Stop using" : "Use"}<span class="sr-only"> {preset.name}</span> for new sales</button
							>
						</form>
						<form method="POST" action="?/deletePreset" use:enhance>
							<input type="hidden" name="presetId" value={preset.id} />
							<button class={button}>Delete<span class="sr-only"> {preset.name}</span></button>
						</form>
					</div>
				</li>
			{/each}
		</ul>
	{/if}
	<form method="POST" action="?/savePreset" use:enhance class="mt-3 flex flex-col gap-2">
		<TextField
			label="Preset name"
			name="presetName"
			required
			maxlength={60}
			autocomplete="off"
			{error}
			hint="Keeps this sale's settings as last saved. A name you already use replaces that preset."
		/>
		<button class="self-start {button}">Save as a preset</button>
	</form>
</section>
