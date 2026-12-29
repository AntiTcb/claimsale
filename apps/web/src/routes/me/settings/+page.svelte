<script lang="ts">
	import { enhance, type SubmitFunction } from "$app/forms";
	import { page } from "$app/state";
	import { MARKET_PERCENT_PRESETS } from "@claimsale/core";
	import SubmitButton from "#lib/components/SubmitButton.svelte";
	import TextField from "#lib/components/TextField.svelte";
	import ThemeSwitcher from "#lib/components/ThemeSwitcher.svelte";
	import type { PageProps } from "./$types";

	let { data, form }: PageProps = $props();
	const values = $derived(form?.action === "profile" && "values" in form ? form.values : data.profile);
	const errors = $derived<Record<string, string>>(
		form?.action === "profile" && "errors" in form ? form.errors : {},
	);
	const verified = $derived(page.url.searchParams.get("verified") === "1" || data.profile.emailVerified);

	/** Which form is on its way, for its button's spinner. */
	let pending: "profile" | "marketPct" | "verify" | null = $state(null);
	const track =
		(name: NonNullable<typeof pending>): SubmitFunction =>
		() => {
			pending = name;
			return async ({ update }) => {
				// Keep what was typed: the fields show the saved values, or the rejected ones.
				await update({ reset: false });
				pending = null;
			};
		};

	const RELATED = $derived([
		...(data.proForSale ? [{ href: "/me/billing", label: "Pro", note: "Your plan, and what Pro adds" }] : []),
		{ href: "/me/addresses", label: "Shipping addresses", note: "Where sellers ship your wins" },
		{ href: "/me/notifications", label: "Notifications", note: "Claims, offers, invoices and messages" },
		{ href: "/me/want-list", label: "Want list", note: "Get told when a card you want is listed" },
		{ href: "/me/invoices", label: "Invoices", note: "What you owe and what's on its way" },
	]);

	const card =
		"rounded-xl border border-zinc-200 bg-white p-5 sm:p-6 dark:border-zinc-800 dark:bg-zinc-900/40";
	const saved =
		"rounded-md bg-green-50 px-3 py-2 text-sm text-green-800 dark:bg-green-950 dark:text-green-200";
</script>

<svelte:head>
	<title>Settings · ClaimSale</title>
</svelte:head>

<section class="mx-auto max-w-2xl px-4 py-10 sm:py-12">
	<header>
		<h1 class="text-2xl font-bold tracking-tight">Settings</h1>
		<p class="mt-1 text-zinc-600 dark:text-zinc-400">Your account, public profile and selling defaults.</p>
		<nav aria-label="Settings sections" class="mt-4 flex flex-wrap gap-2 text-sm">
			{#each [["#account", "Account"], ["#profile", "Profile"], ["#appearance", "Appearance"], ["#selling", "Selling"], ["#more", "More"]] as [href, label] (href)}
				<a
					{href}
					class="rounded-full border border-zinc-200 px-3 py-1 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800"
					>{label}</a
				>
			{/each}
		</nav>
	</header>

	<div class="mt-8 flex flex-col gap-6">
		<section id="account" aria-labelledby="account-title" class="scroll-mt-6 {card}">
			<h2 id="account-title" class="text-lg font-semibold">Account</h2>
			<p class="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
				Only you see your email. We use it for sign-in and invoices.
			</p>
			<dl class="mt-4 flex flex-col gap-1">
				<dt class="text-sm font-medium">Email</dt>
				<dd class="flex flex-wrap items-center gap-2">
					<span class="break-all">{data.profile.email}</span>
					{#if verified}
						<span
							class="rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-semibold text-green-900 dark:bg-green-950 dark:text-green-200"
							>Verified</span
						>
					{:else}
						<span
							class="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200"
							>Not verified</span
						>
					{/if}
				</dd>
			</dl>
			{#if !verified}
				<div class="mt-4 rounded-lg bg-amber-50 p-4 dark:bg-amber-950/50">
					<p class="text-sm text-amber-950 dark:text-amber-100">
						Not verified yet: you need a verified email to claim items. Check your inbox for the link.
					</p>
					{#if form?.action === "verify" && "sent" in form}
						<p role="status" class="mt-2 text-sm font-medium text-amber-950 dark:text-amber-100">
							We sent a new link to {data.profile.email}.
						</p>
					{:else}
						{#if form?.action === "verify" && "message" in form}
							<p role="alert" class="mt-2 text-sm text-red-700 dark:text-red-400">{form.message}</p>
						{/if}
						<form method="POST" action="?/verify" class="mt-3" use:enhance={track("verify")}>
							<SubmitButton variant="secondary" pending={pending === "verify"} pendingLabel="Sending…"
								>Send a new verification link</SubmitButton
							>
						</form>
					{/if}
				</div>
			{/if}
		</section>

		<section id="profile" aria-labelledby="profile-title" class="scroll-mt-6 {card}">
			<div class="flex flex-wrap items-baseline justify-between gap-2">
				<h2 id="profile-title" class="text-lg font-semibold">Public profile</h2>
				{#if data.profile.handle}
					<a href="/u/{data.profile.handle}" class="text-sm text-zinc-600 hover:underline dark:text-zinc-400"
						>View your profile →</a
					>
				{/if}
			</div>
			<p class="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
				Buyers and sellers see these on your profile and next to your claims.
			</p>
			<form
				method="POST"
				action="?/profile"
				class="mt-5 flex flex-col gap-4"
				novalidate
				use:enhance={track("profile")}
			>
				<div class="grid gap-4 sm:grid-cols-2">
					<TextField
						label="Display name"
						name="displayName"
						autocomplete="name"
						maxlength={50}
						required
						value={values.displayName}
						error={errors.displayName}
					/>
					<TextField
						label="Handle"
						name="handle"
						autocomplete="username"
						maxlength={20}
						required
						value={values.handle}
						error={errors.handle}
						hint="Your @name and profile link."
					/>
				</div>
				<TextField
					label="Facebook profile (optional)"
					name="fbProfileUrl"
					type="url"
					value={values.fbProfileUrl}
					error={errors.fbProfileUrl}
					hint="Shown on your profile so sellers can check who you are. We can't verify it for them."
				/>
				<div
					class="flex flex-wrap items-center justify-end gap-3 border-t border-zinc-200 pt-4 dark:border-zinc-800"
				>
					{#if form?.action === "profile" && "saved" in form}
						<p role="status" class={saved}>Saved.</p>
					{/if}
					<SubmitButton pending={pending === "profile"}>Save profile</SubmitButton>
				</div>
			</form>
		</section>

		<section id="appearance" aria-labelledby="appearance-title" class="scroll-mt-6 {card}">
			<h2 id="appearance-title" class="text-lg font-semibold">Appearance</h2>
			<p class="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
				Light, dark, or follow your device. Saved on this browser.
			</p>
			<div class="mt-4">
				<ThemeSwitcher theme={data.theme} back="/me/settings#appearance" />
			</div>
		</section>

		<section id="selling" aria-labelledby="selling-title" class="scroll-mt-6 {card}">
			<h2 id="selling-title" class="text-lg font-semibold">Selling</h2>
			<p class="mt-1 text-sm text-zinc-600 dark:text-zinc-400">Defaults for the sales you list.</p>
			<form
				method="POST"
				action="?/marketPct"
				class="mt-5 flex flex-col gap-4"
				use:enhance={track("marketPct")}
			>
				<div class="flex flex-col gap-1">
					<label for="field-percent" class="text-sm font-medium">Default % of market</label>
					<select
						id="field-percent"
						name="percent"
						value={data.defaultMarketPercent === null ? "" : String(data.defaultMarketPercent)}
						aria-describedby="field-percent-hint"
						class="rounded-md border border-zinc-300 bg-white px-3 py-2 sm:max-w-48 dark:border-zinc-700 dark:bg-zinc-900"
					>
						<option value="">No default</option>
						{#each MARKET_PERCENT_PRESETS as p (p)}<option value={String(p)}>{p}%</option>{/each}
					</select>
					<p id="field-percent-hint" class="text-sm text-zinc-600 dark:text-zinc-400">
						Highlights that button under the price field when you list a catalogued card. Only you see market
						prices.
					</p>
				</div>
				<div
					class="flex flex-wrap items-center justify-end gap-3 border-t border-zinc-200 pt-4 dark:border-zinc-800"
				>
					{#if form?.action === "marketPct" && "saved" in form}
						<p role="status" class={saved}>Saved.</p>
					{:else if form?.action === "marketPct" && "message" in form}
						<p role="alert" class="text-sm text-red-700 dark:text-red-400">{form.message}</p>
					{/if}
					<SubmitButton variant="secondary" pending={pending === "marketPct"}>Save default</SubmitButton>
				</div>
			</form>
		</section>

		<section id="more" aria-labelledby="more-title" class="scroll-mt-6 {card}">
			<h2 id="more-title" class="text-lg font-semibold">More settings</h2>
			<ul class="mt-3 divide-y divide-zinc-200 dark:divide-zinc-800">
				{#each RELATED as link (link.href)}
					<li>
						<a
							href={link.href}
							class="-mx-2 flex items-center justify-between gap-4 rounded-md px-2 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
						>
							<span>
								<span class="block font-medium">{link.label}</span>
								<span class="block text-sm text-zinc-600 dark:text-zinc-400">{link.note}</span>
							</span>
							<span aria-hidden="true" class="text-zinc-400">→</span>
						</a>
					</li>
				{/each}
			</ul>
		</section>
	</div>
</section>
