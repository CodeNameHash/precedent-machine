# Architecture map

Measured on branch `governance/entropy-reduction-v2`, base
`6d43566` (`codex/baseline-audit-20260903`), 2026-11-29. Counts are tracked
files. The import graph is the one `tests/helpers/import-graph.js` builds:
literal `require`/`import`/`export … from` specifiers in `lib/`, `components/`,
`pages/` and top-level `scripts/`, comments stripped. Reads by path
(`fs.readFileSync`, `require.resolve` of a computed name) are not edges.

This is a description of the code as it stands, not an approved design. It is
lower authority than every document in `docs/core/`.

## 1. Modules and responsibility

| Package | Files | Responsibility | Main dependants |
|---|---:|---|---|
| `pages/` | 81 | Next.js 14 pages-router routes; `pages/api/` (39) are API routes | entry points |
| `components/storylines` | 92 | Current private Sale Process UI (reading views, review, search) | pages |
| `components/merger`, `components/legacy`, root components | 23 | Legacy Merger Brief / Deal Repo UI | legacy pages |
| `components/chrome`, `components/ui`, `styles/` | 16+ | Shared shell and design system (owned by design unification) | all UI |
| `lib/server` | 364 | Server-side readers, route handlers, runtimes for saved readings, search, review, workers, Deal Terms | pages, scripts |
| `lib/storylines` | 211 | Domain logic of the source-backed event account: profiles, extraction response repair, source audits, reading assembly, model providers | lib/server, lib/client |
| `lib/client` | 30 | Browser-safe clients and view helpers for the reading UI | components, lib/server |
| `lib/extract`, `lib/resolve`, `lib/mapping`, `lib/publish`, `lib/query-*`, `lib/trust`, `lib/stats-semantics` | 68 | v1/v5 pipeline: legacy extraction, resolution, legacy→v5 mapping, L3 publishing, typed query IR/NL/exec, trust report | scripts, legacy pages, lib/server |
| `lib/draft`, `lib/review`, `lib/canon`, `lib/mining`, `lib/rules`, `lib/feedback`, `lib/enrich`, `lib/export` | 56 | Earlier tools: drafter, chronology reviewer, canon search, mining, rule engine, corrections, deal-object export | legacy pages, scripts |
| `lib/ui` | 7 | Legacy page helpers: labels, timeline, deal view-model, committed-export reader, a DB data loader | legacy pages, lib/export |
| `lib/admin` | 12 | Programme admin pages' server props | pages/admin |
| root `lib/*.js` | 12 | Ingest, EDGAR, normalisation, storage, env loaders, `pg`/`pm` clients | scripts, lib |
| `scripts/` (top level) | 62 | Operator CLIs, compile steps run by `pnpm build`, the active test runner, the programme validator | package.json, operators |
| `scripts/experiments` | 409 | Dated one-off run, prepare, assemble and import scripts for private readings | tests (170 imported), lib/server (4 edges) |
| `server-data/` | 314 | Committed compiled readings, search bindings, review records, prepared caches | lib/server |
| `exports/`, `public/deal-objects/` | 14 | Committed legacy deal-object export (Halcyon shape) | `/api/deal-objects`, legacy pages |
| `migrations/`, `supabase/migrations/` | 25, 49 | Applied schema (immutable) | DB |
| `tests/` | 1,076 test files | `pnpm test` runs the groups in `scripts/run-active-tests.js`; the rest are historical | — |

## 2. Dependency direction

Intended layering, now enforced by `tests/architecture-boundaries.test.js`:
`lib/` < `components/` < `pages/`; `pages/` and `components/` never import
`scripts/` or `tests/`; `lib/client` and `components/` never import
`lib/server`. Inside `lib/`, package edges are an explicit allowlist.

Recorded deviations (each is an allowlist entry in that test):

- `lib/server/deal-page-data.js`, `lib/server/merger-brief-adapter.js` import
  `components/storylines/deal/lib.js`, a pure view-model that
  `components/chrome/fidelity/TrustStrip.js` also imports (design-owned).
- `lib/server` imports three `scripts/experiments` modules from four files
  (saved-run loaders, a model-invocation argument builder); `lib/admin`
  imports `scripts/validate-programme-registers.js` (6,000 lines). The
  service supervisor's import of `scripts/run-ordinary-analysis-service.js`
  was removed in round 6.
- `lib/server/lawyer-reading-preview.js` imports a test fixture for the admin
  prototype's example mode.
- Two components import a CSS module filed under `pages/admin/`.
- `lib/storylines` imports `lib/server` in five places, so the two largest
  packages depend on each other.
- `lib/export` imports `lib/ui` (deal view-model, affiliation) while `lib/ui`
  imports `lib/export` (deal summary row) and `lib/extract` (vocabulary);
  `lib/ui/data.js` is a DB loader (`lib/db.js`, `lib/pm.js`, `lib/storage.js`)
  filed under `lib/ui`. `lib/db.js` imports `lib/server/env.js`.

Nine import cycles exist, all inside `lib/server`, `lib/storylines` and
`lib/client`; the largest has 23 files and spans all three packages. They are
recorded as allowances that may shrink but not grow.

## 3. State ownership

| State | Owner | Notes |
|---|---|---|
| Supabase L2 ledger (actions, revisions, runs) | `lib/server/env.js` credentials; writers in `lib/resolve`, `lib/mapping`, `lib/server/*-store.js` | provenance `produced_by_run_id` + `l2_revisions` |
| Review, job and worker stores | `lib/server/phase1b-review-store.js`, `lib/server/ordinary-analysis-job-store.js` | separate credential variables |
| Committed readings and caches | `server-data/**`, compiled by `scripts/compile-*.cjs` | prepared caches pin code by SHA-256 |
| Private run outputs | `.extract-runs/` (untracked, absent here) | many tests skip or fail without it |
| Legacy deal-object export | `exports/deal-objects.json`, `public/deal-objects/` | written by `scripts/export-deal-objects.js` |
| Browser state | React component state; no global store | — |

Hash-pinned code: `server-data/prepared-search-inputs/index.json` pins the
SHA-256 of every file under `lib/` and every `server-data/*.json`;
`server-data/prepared-process-summaries/index.json` pins the 259 modules it
loads; `server-data/compiled-company-profiles.json` pins its inputs. A change
to any `lib/` file makes the prepared search cache fall back to live
computation until the index is recompiled with the private packages.
`docs/core/CODEBASE-GUIDE.md` is pinned by SHA-256 in
`docs/reports/w0a-baseline-closeout.json`.

## 4. Duplicate implementations

| Concept | Copies | Status |
|---|---|---|
| Actor-role vocabulary | `lib/extract/constants.js`, `lib/ui/constants.js` | unified (round 2) |
| Event-type vocabulary | `lib/extract/constants.js` (= enum), `lib/ui/constants.js` and `components/CorrectEvent.js` (4 values short) | drift pinned; aligning changes a prompt: pending owner |
| Deal Repo summary row | `pages/api/deal-objects.js`, `scripts/export-deal-objects.js`, `lib/ui/deal-objects.js` (differing fields) | unified (round 4) |
| LLM-reply JSON parsing | `lib/extract/parse.js`, `lib/draft/parse.js`, `lib/canon/parse.js`, `lib/export/enrich.js`, `lib/mining/concepts.js`, `lib/review/parse.js` | six variants: anchored vs unanchored fence, object vs array, throw vs null. Behaviour of extraction and prompts; not merged |
| `SEC_USER_AGENT` default | `lib/edgar.js` (required), `lib/export/sec-tickers.js`, `lib/storylines/metsera-phase1b-seed.js` | three different fallbacks |
| Saved-preview feature gate | five `lib/server` files test `STORYLINES_SAVED_PREVIEW_ENABLED==='1'` with different companion conditions | authorisation logic: not merged |
| Prepared-cache pinning | search pins all of `lib/`; Process pins loaded modules | two policies for one cache idea |

## 5. Technology inventory

- Framework: Next.js 14 pages router, React 18, Tailwind; JS with `@/` alias,
  `tsc --noEmit` over JS with `checkJs: false` (syntax-level only).
- Data: `@supabase/supabase-js` (PostgREST) in 26 `lib/` files; `pg` through
  `lib/pg.js` in 3 pages and 22 scripts (migrations, legacy corrections and
  reviewer). Split: runtime product code uses PostgREST, legacy and operator
  paths use direct Postgres.
- Models: `lib/extract/llm.js` (Claude CLI or Anthropic API) for legacy tools;
  `lib/storylines/codex-cli-model-provider.js` for current readings; OpenAI
  embeddings for semantic search.
- Tests: `node:test`, a network-denying preload, no framework.
- Lint: `next lint` (`next/core-web-vitals`) only.

## 6. Cross-cutting concerns

- Errors: server modules fail with typed codes (`fail('CODE')`,
  `Error('NAME_CODE')`) and routes map them to fixed messages; only five
  `console.*` calls exist in `lib/server` and none in `lib/storylines`,
  `lib/client`, `components` or `pages`. There is no logger module.
- Retries: model calls retry in `lib/extract/llm.js` (`DS_LLM_RETRIES`);
  current Codex runs are single-attempt by configuration
  (`request_max_retries=0` in `scripts/experiments/run-metsera-output-pilot.cjs`
  `buildArgs`); workers use leases (`STORYLINES_ANALYSIS_WORKER_LEASE_MS`).
- Authentication: reviewer credentials parsed in
  `lib/server/phase1b-review-route.js` (`authenticateReviewer`), feature gates
  per route (see §4). Not changed by this programme.
- Caching: committed prepared caches under `server-data/`, an in-process LRU in
  `lib/server/prepared-search-inputs.js`, HTTP `Cache-Control` on
  `/api/deal-objects`.

## 7. Deviations from the standards in this programme

See `TASK-POOL.md`. The enforcement tests list each remaining deviation by
name, so the code and this map cannot silently diverge.
