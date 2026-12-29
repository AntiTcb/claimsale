# Tech Stack — Decisions and Open Questions

Versions are the latest on npm as of **2026-10-08**. Platform facts were checked
against Cloudflare's docs on the same date. Decisions are numbered **S#**; open
questions are **T#**, each with a recommended default in *italics*.

---

## 1. Decisions (round 5)

| # | Decision |
| --- | --- |
| S1 | **Two Workers in a pnpm monorepo:** `web` (SvelteKit) and `engine` (Durable Objects, Queue consumer, cron). See section 2. |
| S2 | **SvelteKit remote functions** (`query` / `form` / `command`), enabled via `kit.experimental.remoteFunctions` and wrapped in one thin layer of our own. |
| S3 | The web Worker calls the engine through **Workers RPC** (`WorkerEntrypoint` methods). |
| S4 | ~~Zod~~ → **Effect Schema** (superseded by S26/T24). |
| S5 | **Drizzle** for schema and migrations (query layer: T25). |
| S6 | **D1 FTS5** for search at launch. |
| S7 | Environments: **local, per-PR preview, staging, production**, with staging from day one. How previews work: T30, plus Worker Previews for web-only PRs (S37). |
| S8 | **Better Auth.** |
| S9 | Sign-in: **email + password, magic link, Discord.** (No Google or passkeys at launch.) |
| S10 | ~~**Twilio Verify** for phone OTP, rejecting VoIP numbers.~~ Removed with phone verification (D70, 2026-11-19). |
| S11 | **shadcn-svelte** (bits-ui, Tailwind v4), with light and dark themes following the system setting. Colours are Tailwind theme variables in `apps/web/src/app.css`: they are daisyUI's winter (light) and business (dark) palettes, without the library; `zinc` holds each theme's neutrals, and `brand`, `secondary` and `accent` change with the theme; `page` and `header` are the two site backgrounds. |
| S12 | Limited Markdown in descriptions, plain text in messages. |
| S13 | **`@ethercorps/sveltekit-og`** ([sveltekit-og.dev](https://sveltekit-og.dev)) for share images, cached in R2 per sale version. It renders Svelte components, uses satori + resvg-wasm internally, and detects workerd at runtime. **Built (2026-11-18, WS-L2):** `/og/s/[slug].png` renders `ShareCardImage.svelte` with bundled Noto Sans fonts, caches the PNG in the `IMAGES` bucket under `og/sales/<saleId>/<version>.png` (version = design number + a hash of the card) and deletes older versions; the sale page links the versioned URL in `og:image` (`SHARE-private-title-only`, `SHARE-cache-version`). Bundle size and limits: IMPLEMENTATION_PLAN WS-L2 notes. |
| S14 | A hand-written service worker (manifest + push only). |
| S15 | Hand-written client-side image resizing (WebP, max 2000px). |
| S16 | **Sentry** + Cloudflare Web Analytics. Seller analytics use Analytics Engine. The observability design is in section 4. |
| S17 | **oxlint + oxfmt** (not ESLint/Prettier). Covering Svelte templates: T37. |
| S18 | GitHub Actions for CI/CD. |
| S19 | Stripe Billing + Stripe Tax (and Stripe Connect later). Svelte email templates. In-app `/admin`. Node 24 LTS, pnpm and `compatibility_date` pinned. |
| S20 | **Effect 4** (`effect@4.0.2`) as the server-side application framework. See section 3. |
| S21 | **Deep structured logging and clean OpenTelemetry** through to Sentry and Cloudflare. See section 4. |
| S22 | **Renovate** for dependency updates. See section 6. |
| S23 | ~~Doppler for secrets~~ → **superseded by S35** (2026-10-29). |
| S24 | **Git flow: feature PRs → `dev`; `dev` is batched into releases → `main`; `main` is always production.** Conventional commits, CI required, proprietary. See section 7. |
| S25 | **Full test suite: unit, browser, Workers integration and E2E (Vitest + Playwright). Every feature and bug fix ships with tests.** See [`TESTING.md`](./TESTING.md). |
| S26 | Round 6 defaults, all accepted: Effect Schema replaces Zod (T24); Drizzle for queries inside an Effect service (T25); Effect is server + core only, except Schema in the client with a bundle budget (T26); the domain core is pure functions (T27); the tracing bridge with a Phase 0 spike (T28); the logging policy (T29); a full Worker pair + D1 per PR (T30); seed data (T31); Cloudflare Access on non-production (T32); CalVer + git-cliff, releases on demand (T33); expand/contract migrations with approval and a Time Travel bookmark (T34); the Renovate policy (T35); the Doppler layout (T36, later superseded by S35); svelte-check + type-aware oxlint + the `{@html}` guard (T37). |
| S27 | Testing round 7 defaults, all accepted: Vitest 4.1 for Workers tests and 5 elsewhere until the pool supports 5; coverage thresholds + ratchet; nightly Stryker on core (≥ 80%); CI-generated visual baselines; the browser matrix; guarded test-only engine endpoints; the tests-with-changes guard; GitHub-only coverage reporting; the spec traceability check against STATE_MACHINES section 10. |
| S28 | **Cloudflare Email Service replaces Resend** for all outbound email. See section 10. |
| S29 | **Import/export libraries:** `papaparse` 5.7.0 (CSV), `read-excel-file` 9.3.12 (XLSX reading); XLSX exports are written by a small text-cell writer in the engine (`exports/xlsx.ts`) over `fflate`, `fflate` 0.8.3 (ZIP). **Not** the npm `xlsx` package: it's frozen at 0.18.5 because SheetJS now publishes only from its own CDN, and Renovate can't track it. |
| S30 | **Cloudflare account: AntiTcb** (`e89111551171752d4230693ae0c83ed6`). Every Worker, D1, R2, Queue, Email Service domain and Access policy lives there. |
| S31 | **Name: ClaimSale · Domain: `claimsale.net`** (provisional, "for now"). Hostnames: `claimsale.net` (production web), `staging.claimsale.net` (staging, behind Access), `notify.claimsale.net` (Email Service sending subdomain, e.g. `no-reply@notify.claimsale.net`), and PR previews on `*.workers.dev` behind Access. The domain lives in the AntiTcb account, registered through Cloudflare Registrar if `.net` is offered there, otherwise elsewhere with nameservers pointed at Cloudflare. **Kept in config, not code:** the domain and sender addresses are `vars` in `wrangler.jsonc` per environment, so a rename is a config change. |
| S32 | **TCG catalog ingestion (TCGCSV only, D60):** an engine cron (`15 0-2,21-23 * * *`, hourly after TCGCSV's ~20:00 UTC rebuild; production only) upserts `catalog_sets` / `catalog_products` and the latest `market_prices` (per product + subtype) in D1 for enabled `games`, with an FTS5 index (`catalog_search`, kept in sync by triggers) for autofill. No images or card text are ingested. Prices are a seller-only listing aid (D64). `TcgCsvSource` is an Effect service with request spacing, a descriptive `User-Agent`, timeouts and retries; tests serve recorded fixtures through a fetch stub. **Resumable without a queue (2026-11-15, WS-C):** each set records the TCGCSV build (`last-updated.txt`) it was ingested from; a run ingests at most `CATALOG_GROUPS_PER_RUN` sets that are behind, newest first, and the next hourly run continues, so a finished build costs one request a run. A `db.batch()` counts as one query against D1's per-invocation limit, so a run fits a single cron invocation. Idempotent: upserts write only changed rows (`TCG-catalog-ingest`). TCGCSV asks for under ~10,000 requests a day, so staging has no catalog cron and ingests on demand through the `ingestCatalog` RPC (one game). Terms: TCGCSV states no terms and requires no attribution (FAQ: a thank-you link is appreciated); data is TCGplayer's. |
| S33 | **Photo authenticity (D63):** an engine Queue job decodes each upload in WASM (`@jsquash/webp` 1.5.0, `@jsquash/jpeg` 1.6.0, `@jsquash/png` 3.1.1; the WASM modules are imported by the Worker and injected, not fetched), downscales with our own deterministic area-average resampler, and computes dHash and pHash (our own small implementation in `packages/imagehash`, property-tested), for the original, mirrored and rotated versions. Near-duplicates are found through a D1 index of 4 × 16-bit bands (multi-index hashing) followed by a Hamming-distance check. This avoids the Cloudflare Images binding, which needs a separate Images Paid subscription. |
| S34 | **Milestone 0 findings (2026-10-09):** (1) `@cloudflare/vitest-pool-workers` is renamed **`@cloudflare/vitest-plugin`** (`cloudflareTest()` Vite plugin). Its first Vitest 5 release (1.4.0) is 1 day old and depends on an alpha Miniflare, so the engine stays on Vitest 4.1 + plugin 1.3.6 until it clears the 3-day release-age window. (2) SvelteKit 3 moved config into `sveltekit({...})` in `vite.config.ts` and replaced `$lib` with `#lib` subpath imports. (3) adapter-cloudflare 8 no longer passes `platform`; bindings come from `cloudflare:workers`. (4) Two `wrangler dev` processes crash each other in some environments, so local dev and E2E run **both Workers in one process** (`wrangler dev -c web -c engine`). (5) TypeScript is pinned to **6.0.x**, because SvelteKit 3 and svelte-check don't support TypeScript 7 yet. (6) pnpm's `minimumReleaseAge` (3 days) is enforced at install time. |
| S35 | **No Doppler for now (2026-10-29).** Secrets live as **GitHub Environment secrets** (`preview`, `staging`, `production`). CI passes each Worker secret **by name** as an environment variable on the deploy step (never `toJSON(secrets)`, which GitHub flags as possibly malicious and holds for approval), and `scripts/secrets-for.ts` collects the names in each Worker's `secrets.required`, and wrangler uploads them with `--secrets-file`. Locally, secrets go in each app's `.dev.vars` (gitignored). Doppler can be reintroduced later behind the same `secrets-for.ts` step. **Amended by S39 (2026-11-14):** Infisical is the source of truth and syncs into these GitHub Environment secrets. |
| S36 | **Cloudflare CLI (`cf`, beta, pinned `1.0.0-beta.29` since 2026-11-13) for provisioning (2026-10-29).** D1, queues, R2 buckets, Worker deletion, D1 Time Travel bookmarks and **remote D1 migrations** (`cf d1 migrations apply`, which uses the same tracking table as wrangler) run through `cf`, via `scripts/cf-resources.sh` and the setup wizard. **Deploys, local dev and type generation stay on wrangler**, because adapter-cloudflare builds against `wrangler.jsonc` and moving to `cloudflare.config.ts` (`cf migrate`) waits for `cf` to leave beta. `cf` needs Node ≥ 22.23 / 24.22. Note: `cf` ≥ 1.0.0-beta.31 requires wrangler ≥ 4.161.0 for the commands that build (`cf dev`, `cf build`, `cf deploy`); provisioning commands don't build, so bump both together when Renovate offers it. |
| S37 | **Cloudflare Worker Previews for web-only PRs (2026-11-13).** Worker Previews (`wrangler preview`, open beta, wrangler ≥ 4.135) create a Preview of an existing Worker with its own URL, config and Durable Object namespace. Three limits rule them out as a full replacement for the per-PR pair (T30): a Preview's service binding reaches the bound Worker's **deployed** version, never another Worker's Preview; Previews don't consume queues; and crons don't run in them. So: **`scripts/preview-kind.ts`** gives a PR a **Worker Preview** of `claimsale-web-staging` (`--name pr-<n>`, URL `pr-<n>-claimsale-web-staging.<subdomain>.workers.dev`) when every changed file is under `apps/web/`, `docs/` or a root `*.md`. Its `ENGINE` binding points at `claimsale-engine-staging`, so it reads and writes **staging data**. Every other PR keeps the isolated pair. Preview settings live in `env.staging.previews` in `apps/web/wrangler.jsonc`, and Previews inherit nothing from the Worker's own settings. **Production has no `previews` block on purpose**: without one, `wrangler preview` refuses to run, which keeps any Preview off the production engine. Never accept wrangler's offer to generate one there. Preview secrets are listed in `previews.secrets.required` and passed with `scripts/secrets-for.ts --previews` (S35). Locally, `pnpm preview` builds and creates a Preview named after the current git branch. Cleanup deletes the PR's Worker Preview and its pair, whichever exist. Revisit when Previews can bind to a matching Preview of another Worker. |
| S38 | **Observability spike outcome, T28 (2026-11-13): keep the bridge; report server errors without the Sentry SDK.** `CloudflareTracer` maps Effect spans onto Workers custom spans, nests them with `tracing.withActiveSpan()` and uses `span.spanContext()` IDs in log lines. It feature-detects both, because the workerd used by the Workers test pool (1.20261001) lacks them; wrangler 4.160's local runtime has them. **Server errors go to Sentry through our own envelope reporter** (`packages/observability/src/sentry.ts`, ~150 lines, `fetch` only), not `@sentry/cloudflare` / `@sentry/sveltekit`: the SDKs wrap handlers and Durable Object classes in proxies, own their own async-context scopes, and adapter-cloudflare 8 offers no entry point to wrap; we only need "defect → issue tagged with `trace_id`", which `contexts.trace` gives. Reports come from the root span of the Worker where the defect happens. **RPC methods return `RpcResult` data instead of throwing** (one bug, one Sentry issue; a throwing Durable Object call also logs an uncaught exception). The browser Sentry SDK and the `OtelApiShim` for SvelteKit's own spans are deferred until there are real pages (milestone 3+). Details: section 4, "Spike outcome". |
| S39 | **Infisical is the secrets source of truth, synced into GitHub (2026-11-14).** Self-hosted on the owner's Coolify at `https://infiscal.alexgravely.dev`, project `claimsale` (`.infisical.yaml`), environments `dev` (local), `preview`, `staging`, `production`, secrets flat at `/`. One Infisical **Secret Sync** per deployed environment copies it into the GitHub Environment of the same name, so CI and `scripts/secrets-for.ts` are unchanged (S35), and deploys don't depend on the Infisical server being up. **Not synced straight to Cloudflare:** the CI-only secrets (API token, Access service token) have to reach GitHub anyway; per-PR Workers and Worker Previews only get secrets through the deploy; a direct Worker secret change would deploy production without the GitHub approval; and `secrets.required` would no longer catch a missing secret at deploy time. The sync owns those GitHub secrets: change them in Infisical, never with `gh secret set`. The CLI is pinned as `@infisical/cli` (root devDependency, catalog). Install the same version globally with winget (`infisical.infisical`), because the npm package's Windows shims only work from cmd.exe (they point at an empty placeholder next to `infisical.exe`). |
| S40 | **Auth implementation (milestone 3, 2026-11-13).** Better Auth 1.7 runs in the web Worker (`apps/web/src/lib/server/auth.ts`) with the Drizzle adapter on the shared D1 database, so web now binds `DB` and `EMAIL` too. Its SvelteKit helper declares Kit 2 only, so we use the framework-neutral parts: `/api/auth/[...all]` calls `auth.handler()`, `hooks.server.ts` loads the session into `locals`, and pages are **form actions** that call `auth.api.*` and copy its `Set-Cookie` headers onto `event.cookies` (they work without client JavaScript). IDs are UUIDv7; the rate limiter stores its counters in D1 (`rate_limits`). Profile fields (handle, age, Facebook URL, phone) are `input: false` in Better Auth and are written only by our validated forms (`packages/core/src/identity.ts`). **No session cookie cache** at first (S43 turned it on): handle and age are written straight to D1, so each page view read the session from D1. Accounts without a handle or age attestation (Discord and magic-link sign-ups) are sent to `/onboarding`. **Email mode is a var, `MAILER`:** `capture` (writes `email_outbox`, read by E2E through `/api/test/outbox`) locally, in tests and in isolated PR pairs; `cloudflare` (real sends) on staging, its Worker Previews and production, so captured links never exist where real people's accounts live. Discord turns on when `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET` are set. Deferred to the next auth slice: phone verification (Twilio Verify, D55), Turnstile on sign-up (Better Auth's captcha plugin), and enforcing seller requirements at publish. |
| S41 | **Auth slice 2: phone, Turnstile, seller requirements (2026-11-15).** *The phone part (the `SMS` var, Twilio, phone codes and limits, and the phone seller requirement) was removed by D70 on 2026-11-19; it stays here as history.* **Phone mode is a var, `SMS`,** like `MAILER`: `capture` (locally, in tests and isolated PR pairs) stores the code in `verifications` (`sms-code:<E.164>`), read by E2E through `/api/test/sms`; `twilio` (staging, its Worker Previews, production) sends with **Twilio Verify** after a **Twilio Lookup** line-type check that refuses VoIP and non-mobile lines (S10), authenticating with an API key (`TWILIO_API_KEY_SID` / `TWILIO_API_KEY_SECRET`, plus `TWILIO_VERIFY_SERVICE_SID`); without them, phone verification shows as unavailable and free sellers stay blocked (fail closed). Numbers are normalized to E.164 in core (`normalizePhone`; bare 10-digit numbers are +1), unique per account (the `users.phone_e164` unique index, also checked before sending), and only ever shown to their owner masked. Sends are limited to 5 an hour per account and per number, checks to 10 per 10 minutes per account, in D1 (`rate_limits`, keys prefixed `cs:`). **Turnstile on sign-up** uses Better Auth's captcha plugin on `/sign-up/email`. The plugin runs in the router only, so the sign-up form action posts through `auth.handler` (which also applies Better Auth's rate limits) instead of `auth.api.signUpEmail`. `TURNSTILE_SITE_KEY` is a var; `TURNSTILE_SECRET_KEY` a secret. Cloudflare's always-passing test key is used locally, in PR pairs and, until the owner creates a widget, on staging (behind Access); the test secret is only ever paired with the test site key, and with no key (production for now) email sign-up is turned off (`disableSignUp`). **Seller requirements** (D55, `AUTH-seller-requirements`): `requireSeller(event)` in `#lib/server/sell.ts`, which every `/sell` `load` and action calls, applies `assertSellerReady` (`#lib/server/seller.ts`) and redirects to `/sell/requirements`, which lists what's missing; `/api/uploads` answers 403 instead. The tier is read only through `entitlements(db, userId, now)` (`#lib/server/entitlements.ts`, backed by `plans` / `subscriptions`); core's `planLimits(tier)` holds what each tier allows. Magic-link sign-up has no Turnstile yet (rate-limited, needs the email). |
| S42 | **The web Worker runs next to D1 (2026-11-16).** `placement: { region: "aws:us-east-1" }` in `apps/web/wrangler.jsonc` (top level, so PR pairs too; `env.staging`, its `previews`, and `env.production`). Every D1 database is created with the `enam` location hint (`scripts/cf-resources.sh`), and a page load makes several sequential D1 queries, so without placement each request paid one long round trip per query from the visitor's colo. Measured on PR pairs: data loads ~0.1 s served from IAD, ~0.55 s from PDX, ~1 s from NRT; a CI runner in Virginia was routed to NRT and the `@critical` sell test ran out of its 30 s. Static assets are still served from the nearest colo; placement doesn't apply to RPC, cron or queue handlers, so the engine needs none. `scripts/placement.test.ts` keeps the region matched to the D1 location hint. Revisit with D1 read replication (Sessions API). |
| S43 | **Each sale lives in its SaleEngine's SQLite; D1 is the read model (WS-N, 2026-11-18).** The first staging load test (PILOT_CHECKLIST §3) failed from 50 claims/s with `D1 DB is overloaded`. The cause was not slow queries (about 0.2 ms each) but how many there were and how much they read per claim. So STATE_MACHINES §9's fallback is taken. The sale's items, entries, invoices, rescinds and take-backs live in its SaleEngine's own SQLite (tables from `@claimsale/db/local`, so migrations reach them), and an outbox copies each committed write to D1 in order before the events are queued. Pages and exports keep reading D1, a flush behind (milliseconds). The engine's seller commands wait for the flush; claims don't. **Rollback:** the engine var `SALE_STORE = "d1"` (a deploy); each object flushes its outbox, then drops its tables. **Operations:** a D1 Time Travel restore rewinds D1 but not the objects, so after restoring, press **Reload open sales from D1** on `/admin` (`rehydrateSales`: each scheduled, live or closed sale's engine writes its pending rows, then reads the sale from D1 again; restore with sales paused). **Web side:** Better Auth's session cookie cache is on (60 s; our own profile writes drop it), and the claim endpoints keep a public or unlisted sale's row for 5 s. |
| S44 | **The owner's staging sign-in (2026-12-08).** Staging sits behind Cloudflare Access and its data can be rewound or cleaned up, so the owner keeps one sign-in that always works there. Two optional Worker secrets, `STAGING_OWNER_EMAIL` and `STAGING_OWNER_PASSWORD` (at least 10 characters), turn it on for `APP_ENV` `staging` and `preview` (which share staging's data; only staging is given them today); production ignores them. When that address signs in on `/login` with that password, `ensureStagingOwner` (`#lib/server/staging-owner.ts`, `AUTH-staging-owner`) first puts the account back: created if missing (handle from the address when free), email verified, 18+, `role = admin`, unbanned, with that password; then Better Auth signs in as usual. Other addresses and wrong passwords touch nothing. They live in Infisical's staging environment, sync to the GitHub `staging` Environment, and the staging deploy passes them by name (`env.staging.secrets.required`, S35). Worker Previews don't get them, so on a Preview the owner signs in with whatever account is stored. |
| S45 | **Staging seed sales (2026-12-08).** Staging always has something to look at and claim in. A dedicated test seller (`claude-seed@claimsale.invalid`, handle `claude_seed`, Seller Pro; the `.invalid` address means staging's real mail never reaches anyone, and the account has no password, so nobody signs in as it) lists three sales of Yu-Gi-Oh! singles across every condition: a live public sale, a public sale scheduled 3 days out and a live unlisted one. The cards were picked at random from the owner's card server (`https://ygo.alexgravely.dev/mcp`) and are kept in `#lib/server/staging-seed-cards.ts`; their photos are the card artwork from the same server, fetched at seed time and written as `approved` with an approved timestamp photo and no image hashes (so no seller's upload is ever compared against them), and the sale is published through the engine like any other. `POST /api/staging/seed` (`#lib/server/staging-seed.ts`, `STAGING-seed-sales`) runs on `APP_ENV` `staging` only and takes the owner's staging sign-in (S44) as HTTP Basic credentials, so it needs no new secret; it is called after each staging deploy and daily by `.github/workflows/seed-staging.yml`. It is idempotent: a slot keeps its sale while it is in the wanted status and closes more than 2 days out, otherwise a new one is published; once the slot has its sale, the slot's other open sales are closed, so staging never lists two of the same (2026-12-28; before that they stayed open until their own close time). |

---

## 2. Worker layout (S1)

```
apps/
  web/        SvelteKit 3 → Worker "claimsale-web[-<env>]"
              bindings: D1, R2, Queue producer, SALE_ENGINE (DO via script_name), ENGINE (service, RPC)
  engine/     Worker "claimsale-engine[-<env>]"
              exports: SaleEngine (DO), queue() consumer, scheduled() sweep, EngineEntrypoint (RPC)
packages/
  core/           pure domain logic: state machines, ranking, money, entitlements, rescind codes
  db/             Drizzle schema, migrations, query services
  observability/  Effect tracer → Workers spans bridge, logger, redaction (section 4)
  emails/         Svelte email templates
  config/         shared tsconfig, oxlint/oxfmt config
```

---

## 3. Effect 4 (S20)

Effect 4.0 consolidates most of the ecosystem into the core `effect` package.
Schema, SQL, HTTP, RPC and an **OTLP exporter** (`effect/observability/Otlp*`) all
ship in it. That matters for several choices:

| Area | Effect 4 situation | Consequence |
| --- | --- | --- |
| Validation | **Effect Schema is built in** and implements Standard Schema, so SvelteKit remote functions accept it. | Using Zod as well means two schema systems. **T24.** |
| D1 access | `@effect/sql-d1@4.0.2` exists. **`@effect/sql-drizzle` has no Effect 4 release** (latest 0.51 needs `effect@^3`). | Drizzle queries must be wrapped by hand, or we use Effect SQL. **T25.** |
| Tests | `@effect/vitest@4.0.2` | `it.effect(...)` tests with test layers. |
| OTel | `@effect/opentelemetry@4.0.2` (needs the OTel SDK packages) *or* the built-in fetch-based OTLP exporter | The Workers runtime does not support the OTel JS API directly yet, so we bridge instead (section 4). |
| Editor | `@effect/language-service` | Install as a TS plugin. |

**How Effect runs on Workers:**
- A `ManagedRuntime` is built once per isolate from Layers (D1, R2, Queue, config).
  Bindings come from `import { env } from "cloudflare:workers"`.
- Per-request context (request ID, user, sale) is provided as Effect services.
- **The remote-function layer (S2):** `effectQuery(schema, (input) => Effect…)` and
  `effectCommand(...)` run the program on the runtime. Typed failures
  (`Data.TaggedError`) map to SvelteKit `error()` / form issues, and defects go to Sentry.
- **The engine:** each DO method is an Effect program, with the per-item lock as a
  `Semaphore` per item ID.
- **Workers RPC payloads (S3)** are encoded and decoded with schemas at both ends.
  The types are shared, but the runtime still validates.

---

## 4. Observability (S16, S21)

**What the platform gives us today** (verified in Cloudflare's docs):
- **Automatic tracing** of fetch, D1, R2, KV, DO and RPC calls and handlers
  (`observability.traces.enabled`).
- A **custom spans API**: `tracing.enterSpan`, `startActiveSpan`, `startSpan`,
  `getActiveSpan`, `recordException`, `setAttributes` from `cloudflare:workers`.
  Custom spans nest correctly with platform spans.
- **OTLP export** of Workers **traces and logs** to Sentry, configured as account
  destinations and listed in `observability.traces.destinations` / `logs.destinations`.
- The Workers runtime **does not yet support the OpenTelemetry JS API directly**
  (Cloudflare says support is in progress).

**Design:**

```
Effect spans (Effect.fn / withSpan) ──► Effect Tracer bridge ──► cloudflare:workers tracing ─┐
SvelteKit 3 built-in OTel spans ──► minimal @opentelemetry/api TracerProvider shim ──────────┤
Platform spans (D1, R2, DO, RPC, fetch, queue) — automatic ─────────────────────────────────┤
                                                                                              ▼
                                            Cloudflare Workers Traces ──OTLP──► Sentry (traces)
Effect Logger → JSON console.log (with trace/span IDs) → Workers Logs ──OTLP──► Sentry (logs)
Sentry SDK (@sentry/sveltekit, @sentry/cloudflare): errors only, with tracing turned off ──► Sentry (issues)
Browser: Sentry browser SDK (errors + web vitals)
```

**Rules:**
- **One tracing owner.** Cloudflare traces the server side; the Sentry SDK's own
  server tracing is turned off, so there are no duplicate or orphaned spans.
- **`packages/observability` exports:**
  - `CloudflareTracer`: an Effect `Tracer` that maps Effect spans and attributes onto
    `tracing.startActiveSpan`, and records failures with `recordException`.
  - `OtelApiShim`: lets SvelteKit's built-in spans flow into the same trace.
  - `StructuredLogger`: Effect Logger → one JSON object per line.
  - `redact()`: the PII redaction used by the logger.
- **Every log line has:** `ts, level, msg, service (web|engine), env, version (git
  SHA), trace_id, span_id, request_id`. Plus where relevant: `user_id`, `sale_id`,
  `item_id`, `entry_id`, `command`. Email and phone are never logged raw (they are
  hashed or masked), and nor are tokens or message bodies.
- **Span names follow `domain.action`** (`engine.place_entry`, `invoice.send`), with
  attributes using the same keys as the logs.
- **Context crosses boundaries:** Workers RPC and DO calls are traced automatically.
  Queue messages carry `traceparent` in their envelope, and the consumer links its
  span to it.
- **Errors:** an Effect defect or unhandled exception → Sentry issue tagged with
  `trace_id`, so the issue links to the Cloudflare-exported trace. Expected domain
  failures (e.g. `ItemSoldOut`) are logged at `info`, not reported as errors.
- **Sampling:** 100% of traces in preview and staging; production starts at 100% and
  is lowered with `head_sampling_rate` as traffic grows.
- **Phase 0 spike (before feature work):** prove one end-to-end trace through
  browser → web → RPC → DO → D1 → Queue → consumer → Cloudflare Email Service, visible in Sentry with
  correlated logs and a linked error. **Fallback** if the bridge falls short: Effect's
  built-in `OtlpTracer` exporting straight to Sentry's OTLP endpoint. That's simpler,
  but its spans would sit beside the platform spans rather than nested under them.

### Spike outcome (T28, S38)

**Built** (one request through every hop, available everywhere except production):
`POST /api/debug/trace-probe` (and the page `/debug/trace`) → web span `web.trace_probe` →
engine RPC `traceProbe` → `SaleEngine` Durable Object → D1 query → message on the
notifications queue with `traceparent` → consumer span `engine.notifications.trace_probe`
linked to the producer → Email Service (only when the `TRACE_PROBE_TO` secret is set).
`{"fail": true}` makes the Durable Object hit a defect after its D1 query. The E2E suite
runs the probe locally, on previews and on staging after each deploy.

**Verified locally** (`wrangler dev`, wrangler 4.160):
- Web, engine and the Durable Object share **one trace ID across Workers RPC** with no work
  on our side, and every log line carries the matching `trace_id` / `span_id`.
- The local runtime has `span.spanContext()` and `tracing.withActiveSpan()`, so Effect
  spans nest and platform spans (D1, queue send) nest under them.
- **The queue consumer starts a new trace.** The consumer span records the producer's
  IDs as `link.0.trace_id` / `link.0.span_id` (Workers spans have no links API yet).
- A defect is reported once, by the Worker where it happened, with `trace_id` as a tag
  and in `contexts.trace`; callers receive it as an `RpcResult` failure.

**Still to verify on staging** (needs the owner steps in section 11): that the spans
arrive in Sentry nested the same way, that logs arrive correlated, and that the issue
from "Run probe with a deliberate error" links to its trace. If nesting fails in
production, the fallback above (Effect's `OtlpTracer`) still applies.

**Rules that came out of it:**
- Every Worker entry point runs its Effect program through `run(env, "domain.action", …)`
  (engine) or `runExit("domain.action", …)` (web), which adds the root span, logger, tracer
  and reporter.
- RPC methods (Worker and Durable Object) return `RpcResult<A>`; the caller maps a failed
  result to a typed failure, never to a defect.
- Queue messages carry `traceparent`; consumers link to it.
- The redaction pattern for phone numbers no longer matches digits inside IDs and
  timestamps (it used to mask part of UUIDs).

---

## 5. Secrets (S35, S39)

- **Source of truth:** Infisical (`https://infiscal.alexgravely.dev`, project `claimsale`),
  environments `dev`, `preview`, `staging`, `production`. Non-secret config stays in
  `wrangler.jsonc` `vars`; non-secret CI settings are GitHub repository variables.
- **What CI reads:** GitHub Environment secrets on `preview`, `staging` and `production`,
  written only by Infisical's GitHub Secret Syncs (one per environment). Never set them
  with `gh secret set`: the next sync overwrites them.
- **Each Worker declares** the secret names it needs in `secrets.required`. `wrangler deploy`
  then fails if one is missing, and `wrangler types` generates typed bindings for them.
- **Deploy step** (`.github/actions/deploy-pair`): the calling workflow step's `env:` lists
  each secret **by name** (`FOO: ${{ secrets.FOO }}`) → `scripts/secrets-for.ts` (that
  Worker's names only; fails if one is missing) → `wrangler deploy --secrets-file`. The
  temporary files are deleted when the job ends, whatever the outcome.
- **Never pass `toJSON(secrets)`** to a step or action: GitHub flags such workflows as
  possibly malicious and holds every run until someone approves it.
- **Local:** values go in `apps/<app>/.dev.vars` (gitignored), which Wrangler and Vite read
  for the names in `secrets.required`. Generate them from the `dev` environment:
  `pnpm exec infisical export --env=dev --format=dotenv > apps/engine/.dev.vars` (same for
  web). `.dev.vars.staging` is for `wrangler dev --env staging`.
- **Rotation:** change the value in Infisical, check that the sync ran (Secret Syncs shows
  the last sync), then re-run the environment's deploy workflow.
- **CLI:** `@infisical/cli` is pinned in the root devDependencies (`pnpm exec infisical`).
  Keep the global install on the same version:
  `winget install --id infisical.infisical --exact --version <version>`.

## 6. Renovate (S22)

Proposed `renovate.json` policy (T35):
- `baseBranches: ["dev"]`; weekly schedule (e.g. Monday early morning); Dependency
  Dashboard on.
- `minimumReleaseAge: "3 days"`, so freshly published, possibly compromised versions
  never land. pnpm's own `minimumReleaseAge` is also set in `pnpm-workspace.yaml`.
- **Groups:**
  - `effect` + `@effect/*`: always together; they must match versions.
  - `svelte` / `@sveltejs/*` / `vite`
  - `wrangler` / `@cloudflare/*`
  - `oxlint` / `oxfmt`
  - `@sentry/*`
  - `drizzle-*`
  - `better-auth`
  - GitHub Actions
- **Automerge** patch and minor updates to devDependencies, and patch updates to
  runtime dependencies, once CI is green. Majors, `effect`, `better-auth`, `wrangler`
  minors and `@sveltejs/kit` always need review.
- Pin GitHub Actions to commit digests (`helpers:pinGitHubActionDigests`); weekly
  lockfile maintenance.
- The Renovate GitHub App must be installed on the repo.

---

## 7. Git flow and releases (S24)

```
feature/* ──PR (squash)──► dev ──auto-deploy──► staging
                            │
                            └──Release PR (merge commit)──► main ──auto-deploy──► production
hotfix/*  ──PR──► main ──► production, then an automatic back-merge PR main → dev
```

- **`dev` and `main` are both protected.** `main` accepts PRs only from `dev` or `hotfix/*`.
- **Release PR:** opened (or refreshed) by a workflow, listing the commits since the
  last release.
- **Production deploys** need approval on the GitHub `production` environment.
- **Database migrations follow expand/contract:** every migration must work with
  both the old and the new code, because staging and production run different code
  for a while and Workers deploy gradually. CI applies D1 migrations **before**
  deploying the code. DO class migrations go in `wrangler.jsonc` and also need review.

---

## 8. Packages (updated)

| Area | Package | Version |
| --- | --- | --- |
| Framework | `@sveltejs/kit` / `svelte` / `vite` | 3.0.1 / 5.57.2 / 8.x |
| Adapter / CLI | `@sveltejs/adapter-cloudflare` / `wrangler` | 8.0.0 / 4.160.0 (Worker Previews need ≥ 4.135; S37) |
| App framework | `effect`, `@effect/sql-d1`, `@effect/vitest`, `@effect/language-service` | 4.0.2 / 4.0.2 / 4.0.2 / 0.87.4 |
| Validation | `effect/Schema` (Standard Schema) | built in |
| ORM | `drizzle-orm` / `drizzle-kit` | 0.45.3 / 0.31.11 |
| Auth | `better-auth` | 1.7.20 |
| Email | Cloudflare Email Service (`send_email` binding, no package or API key) | — |
| Payments | `stripe` | 23.0.0 |
| UI | `tailwindcss`, `shadcn-svelte`, `bits-ui`, `@lucide/svelte` | 4.3.3 / 1.7.0 / 2.19.5 / 1.53.0 |
| Realtime client | `partysocket` | 1.3.0 |
| Web push | `@block65/webcrypto-web-push` | 2.0.0 |
| OG images | `@ethercorps/sveltekit-og` | 4.3.0 |
| Markdown | `marked` + an allowlist sanitizer | 18.1.0 |
| IDs | `uuidv7` | 1.2.1 |
| Bot check | `svelte-turnstile` | 0.11.0 |
| Errors | Server: our own envelope reporter (S38). Browser: `@sentry/svelte` when the first real pages land | — |
| Tests | `vitest` 5 (+ `@vitest/browser-playwright`, `vitest-browser-svelte`, `@vitest/coverage-v8`), `@effect/vitest`, `fast-check`, `msw`, `@playwright/test`, `@axe-core/playwright`, `@stryker-mutator/core` | 5.0.3 / 3.1.0 / 4.0.2 / 4.10.2 / 3.0.2 / 1.64.0 / 4.13.0 / 10.0.0 |
| Workers tests | `vitest` **4.1** + `@cloudflare/vitest-pool-workers` (the pool doesn't support Vitest 5 yet) | 4.1.11 / 0.23.0 |
| Lint / format / types | `oxlint`, `oxfmt`, `svelte-check` | 1.87.0 / 0.72.0 / — |
| Secrets / provisioning | Infisical (self-hosted), synced to GitHub Environment secrets; `@infisical/cli`; `cf` (Cloudflare CLI, beta) | 0.45.6 / 1.0.0-beta.29 |
| Deps | Renovate (GitHub App) | — |

---

## 9. Questions

Round 6 (T24–T37) is answered; see S26. The open questions are now about testing,
in [`TESTING.md`](./TESTING.md) and in `PLAN.md` section 12.

---

## 10. Email: Cloudflare Email Service (S28)

**Status (checked 2026-10-08):** Email Sending is in **public beta** and needs the
**Workers Paid** plan, which we already need for Durable Objects. Pricing is **3,000 emails
per month included, then $0.35 per 1,000**. It's for transactional email only; Cloudflare
doesn't allow marketing email yet. DKIM/ARC signing, SPF/DMARC alignment, IP reputation
and a suppression list are all managed by Cloudflare.

**How we use it:**
- **Binding, not an API key:** `"send_email": [{ "name": "EMAIL", "allowed_sender_addresses": [...] }]`
  in each Worker that sends. Each binding is restricted to our own sender
  addresses, so a bug can't send as an arbitrary address. There's no email secret at
  all.
- **Two senders:**
  - **web** sends auth emails directly (verification, magic link, password reset),
    because they're latency-sensitive and the user is waiting.
  - **engine** sends notifications (won, promoted, invoice, offer responses, follows)
    from the Queue consumer.
- **A sending subdomain** such as `notify.<domain>`, kept separate from the root
  domain so notification complaints can't hurt account email.
- **An `Mailer` Effect service** with three implementations:
  - `CloudflareMailer`: production and staging.
  - `CapturingMailer`: tests and previews. It writes every message to an outbox table
    that the test-only endpoint can read, so Playwright can follow magic-link and
    verification emails.
  - `LogMailer`: local `wrangler dev`, where the binding is simulated and the message
    is printed to the console and saved to a file.

**As built (WS-K, 2026-11-17):** the engine's mode is a var, `MAILER`, like the web
Worker's: `capture` (local, tests, PR pairs; `scripts/preview-config.ts` forces it) writes to
`email_outbox` through `CapturingMailer`, `cloudflare` (staging, production) sends; any other
value fails closed to sending. `SITE_URL` (engine var) is the origin for links in email; PR
pairs leave it empty, so their links are site-relative. Locally, wrangler's simulated binding
plays the `LogMailer` role. Templates are Svelte components in `packages/emails/src/templates`;
wrangler's esbuild can't load `.svelte`, so they are compiled to server JS in
`packages/emails/src/generated` (committed; `pnpm --filter @claimsale/emails generate` after
changing a template or upgrading Svelte; a test fails when it is stale).

**Consequences:**
- **The domain is needed earlier.** Until a sending domain is onboarded, Email Service
  can only send to **verified destination addresses** in the account. That's fine,
  and safe, for staging and previews: non-production can never email a real user.
  **Production can't send to users until the name and domain are decided and the domain is onboarded.**
- **Daily quotas start low and rise with good sending history.** Emails are spread
  out rather than sent in bursts:
  - Auth email is never queued behind notifications.
  - Notifications use their own Queue, with retry and backoff on rate-limit errors.
  - "New sale from a seller you follow" emails are batched as a digest when a
    seller has many followers.
  - Ask Cloudflare for a quota increase before the pilot sale.
- **Beta risk.** The `Mailer` service is the only code that touches the binding.
  Moving to another provider later (e.g. back to Resend or to Postmark) means
  writing one Layer and adding a secret. Nothing else changes.
- **Local development:** the binding is simulated by default (logs + files). Set
  `remote: true` only when you deliberately want real sends, to verified addresses.
- **Testing:** unit tests use an in-memory `Mailer`. Workers integration tests assert
  on the simulated binding. E2E tests read the `CapturingMailer` outbox. A staging
  smoke test sends one real email to a verified address after each staging deploy.

---

## 11. Milestone 0 setup checklist

Done in the repository and the AntiTcb account:
- [x] D1 databases `claimsale-staging` (`e4d69871-…`) and `claimsale-production` (`5506c6e8-…`), East US.
- [x] Wrangler configs for local, preview (generated per PR), staging and production.
- [x] CI (`.github/workflows/ci.yml`), PR previews + cleanup, staging deploy, release PR, production deploy, nightly.
- [x] Worker Previews of `claimsale-web-staging` for web-only PRs (S37).
- [x] Access on `claimsale-web-staging` covers **All traffic**: its Previews and its workers.dev URL (Worker-level Access offers "Previews only" or "All traffic"). It was set to Previews only until 2026-11-15, which left the staging URL public. Worker Previews run on staging data.
- [x] `dev` branch pushed.

Auth (S40), owner steps before staging can sign people in:
- [ ] `BETTER_AUTH_SECRET` in the Infisical environments `preview`, `staging` and `production`,
      a different random value in each (`scripts/setup.sh` stage 10 generates them; or
      `openssl rand -base64 48` and add it in Infisical). The Secret Syncs copy it into the
      GitHub Environments; never `gh secret set` it (S39). **Deploys fail without it**, because
      `apps/web/wrangler.jsonc` lists it in `secrets.required`.
- [ ] Optional, Discord sign-in: create an application in the Discord Developer Portal with the
      redirect `https://staging.claimsale.net/api/auth/callback/discord`, then in `apps/web`:
      `wrangler secret put DISCORD_CLIENT_ID --env staging` and the same for
      `DISCORD_CLIENT_SECRET`. Without them the Discord button is hidden.
- [x] `notify.claimsale.net` is onboarded in Email Service (2026-11-18, `cf email-sending
      subdomains create`): DNS status `ready`, recipients `arbitrary`, quota 1,000 a day to start.
      Staging and production can now email any address; staging stays behind Access, so only
      people let in there can sign up and receive mail.

Auth slice 2 (S41), owner steps before production can sign people up:
- ~~Twilio Verify service, API key and secrets~~ Not needed: phone verification was removed (D70).
- [ ] Turnstile: create one widget per environment (hostnames `staging.claimsale.net` and
      `claimsale.net`). Put each site key in `TURNSTILE_SITE_KEY` under `env.staging.vars`,
      `env.staging.previews.vars` and `env.production.vars` (public, so it lives in config), and each
      secret in Infisical as `TURNSTILE_SECRET_KEY`, listed in `secrets.required` and the deploy
      workflows the same way. Until then staging uses the test key and **production has email
      sign-up turned off**.

Web push (S14), owner steps to turn it on (until then nothing is pushed and pages don't offer it):
- [ ] Make one VAPID key pair per environment with `pnpm dlx web-push generate-vapid-keys`. Keep
      it: browsers subscribe to that key, so changing it means everyone has to turn push on again.
- [ ] In `apps/engine`, `wrangler secret put VAPID_PUBLIC_KEY --env staging`, then the same for
      `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (a `mailto:` address push services can reach you at).
      Repeat with `--env production`. Locally they go in `apps/engine/.dev.vars`.
- [ ] Turn push on in `/me/notifications` on a real phone and a desktop browser. On iPhone the site
      has to be added to the home screen first. Staging's Access login covers the service worker too.
- [ ] Replace the placeholder icons in `apps/web/static/icons` with the real logo.

Stripe Billing for Pro (S19), owner steps to turn it on (until both keys are set, nobody can buy
Pro and pages don't offer it). Do it all in Stripe's **test mode** for staging first, then again in
live mode for production. Decide the prices first (D36 gives starting points):
- [ ] Create three products, each with the metadata key `plan` set to `seller_pro`, `buyer_pro` or
      `bundle`. Give each a monthly and a yearly recurring USD price. The site finds products by that
      metadata and shows Stripe's prices, so no price or ID is in our code. To change a price, add
      the new one and archive the old one; the site follows within 5 minutes.
- [ ] Turn on Stripe Tax: set the business address, add a registration where you must collect, and
      set the products' tax category. Checkout asks for tax and fails without the address.
- [ ] Customer portal settings: allow updating the card, cancelling at the end of the period, and
      switching between the three products' prices.
- [ ] Billing settings, failed payments: keep retrying for at least 7 days (D73), then cancel the
      subscription. Turn on Stripe's own emails for failed payments and receipts if you want them.
- [ ] Add a webhook endpoint `https://<host>/api/stripe/webhook` for `checkout.session.completed`,
      `customer.subscription.created`, `.updated`, `.deleted`, `.paused`, `.resumed`,
      `invoice.paid` and `invoice.payment_failed`. On staging, Cloudflare Access must let that one
      path through (a bypass policy); the signature check protects it.
- [ ] In `apps/web`, `wrangler secret put STRIPE_SECRET_KEY --env staging`, then
      `STRIPE_WEBHOOK_SECRET` (the endpoint's signing secret); repeat for production. A restricted
      key is enough: write on Customers, Checkout Sessions and Customer portal; read on Products,
      Prices and Subscriptions.
- [ ] On staging, buy a plan with test card 4242 4242 4242 4242, cancel it in the portal, and use a
      Stripe test clock to see a failed renewal.

Discord posts (D19, D71) need no key of ours: each Pro seller pastes their own webhook URL.

Sales and items (WS-A), owner steps before the web Worker can deploy:
- [x] Create the R2 buckets `claimsale-images-staging`, `claimsale-images` (production) and
      `claimsale-images-preview` (shared by every PR pair; keys start with the sale ID). They stay
      private: photos are served only through `/api/images/[id]` (`SM-2-private-images`). **Web
      deploys fail until they exist**, because `apps/web/wrangler.jsonc` binds `IMAGES`. A lifecycle
      rule on `claimsale-images-preview` (e.g. delete after 30 days) keeps PR leftovers small.
      *Done 2026-11-16 with `cf r2 buckets create` (location hint `enam`); the preview bucket
      deletes objects after 30 days. The setup wizard now does both through `scripts/cf-resources.sh`
      (`ensure-r2`, `set-r2-expiry`).*

Observability spike (T28, S38), owner steps before it can be checked in Sentry:
- [ ] Create a Sentry project (platform: JavaScript). Put its DSN in `SENTRY_DSN` under
      `env.staging.vars` in `apps/engine/wrangler.jsonc`, and under `env.staging.vars` and
      `env.staging.previews.vars` in `apps/web/wrangler.jsonc` (PR preview pairs copy staging's
      vars). A DSN is public by design, so it lives in config.
- [ ] In the Cloudflare dashboard (**Observability → Destinations**), add `sentry-traces`
      (Traces) and `sentry-logs` (Logs) with Sentry's OTLP endpoints and the
      `x-sentry-auth: sentry sentry_key=<public key>` header. Then add
      `"destinations": ["sentry-traces"]` / `["sentry-logs"]` to `observability.traces` /
      `observability.logs` for staging in both Workers. (Not added yet: a deploy that names
      a destination that doesn't exist fails.)
- [ ] Optional (`notify.claimsale.net` is onboarded):
      `wrangler secret put TRACE_PROBE_TO --env staging` (in `apps/engine`) with a verified
      address, so the probe ends with a real email.
- [ ] Open `https://staging.claimsale.net/debug/trace`, run both buttons, and check the
      trace, its logs and the linked issue in Sentry. Record the result under S38.

Owner steps are scripted in **`scripts/setup.sh`** (a guided wizard run on your own
machine, using `cf`, `gh` and `infisical`). It covers: Infisical sign-in and project link,
default branch and protections, GitHub Environments and variables, the Cloudflare API token
and Access service token (stored in Infisical, synced into GitHub), queues, the
`workers.dev` subdomain, Cloudflare Access for previews and staging, and Renovate.
