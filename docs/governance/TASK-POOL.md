# Optimisation task pool

Status: DONE (commit named in `PROGRESS.md`), OPEN (safe, not yet done), PENDING (needs the owner),
BLOCKED (touches files owned by the concurrent design-unification effort). Evidence is from this
tree (`governance/entropy-reduction-v2`), not from the abandoned earlier attempt.

## Done

| # | Item | Round |
|---|---|---|
| D1 | `lib/sidebar-groups.js`: drifted, unimported mirror of `components/review/shared.js` tables; deleted, test loads the real tables | 1 |
| D2 | Dead modules with no importer, path read or registry entry: `components/product/ReleasedV2Strip.jsx`, `lib/programme-gates/pilot-integration-preflight.js`, `lib/programme-gates/vertical-slice-permission.js`, `lib/section-ref.js` | 1 |
| D3 | 22 hand-copied SWC test loaders (7 through undeclared `jiti`) → `tests/helpers/jsx-loader.js` | 2 |
| D4 | `lib/` → `scripts/ingest-qa.js` imports (deals API bundled a CLI) → `lib/ingest-qa-gates.js` | 3 |
| D5 | `lib/market-metrics/section-rows.js` → `components/` imports → moved to `components/review/table-configs/market-section-rows.js` | 4 |
| D6 | Require cycle `claude-cli-model` ↔ `anthropic-api-model` (provider dispatch inside one adapter) → `lib/product/hosted-product-model.js` | 5 |
| D7 | Cycles `ReviewWorkspace` ↔ `FocusedReview` and `EvidenceSidebar` → `PublishedSummary` → `ProvisionTables` → `EvidenceSidebar` → `ReviewRequirement.jsx`, `ComponentLayer.jsx` | 6 |
| D8 | Enforcement: `tests/architecture-boundaries.test.js` in `test:active` (layer direction, dangling imports, cycle ratchet, single test loader) | 7 |

## Open (safe, independent)

| # | Item | Evidence | Next step |
|---|---|---|---|
| O1 | Product database selection rule in five places with three fallback orders | `lib/supabase.js` `getProductSupabase` and `lib/product/released-index.js` (`PRODUCT_SUPABASE_URL` → `SUPABASE_URL` → `NEXT_PUBLIC_SUPABASE_URL`); `lib/product/run-handler.js` and `lib/product/ablation-handler.js` resolvers (no `NEXT_PUBLIC_` fallback); `pages/api/health.js` (`NEXT_PUBLIC_` before `SUPABASE_URL`) | see round 8 |
| O2 | `scripts/lint/component-reuse.js` prints `INVARIANT-6: PASS` on every path (a no-op invariant, plan section 9) | the file's two branches print the same line | Delete with its entries in `scripts/ci/run-all-invariants.sh` and `tests/lint/phase-minus-one.spec.js` (that spec is itself phase machinery; see P3) |
| O3 | `lib/review-parity/views.js` loads table configs through `jiti`, a package not in `package.json` | `require('jiti')` at the loader | Reuse the shared SWC loader logic, or declare the dependency (package.json is out of scope here) |
| O4 | The three historical import cycles in the ratchet | `tests/architecture-boundaries.test.js` `HISTORICAL_CYCLES` | Break each with a leaf module; `lib/canonical-v2` modules are digest-pinned by their own tests, so check those first |
| O5 | ~60 scripts build their own Supabase client and parse env by hand | `git grep -l "createClient(" -- scripts` = 63 files | Only after O1; each script touches a live database, so migrate in batches with a dry-run path |

## Pending owner confirmation

| # | Decision needed | Evidence |
|---|---|---|
| P1 | Retire `lib/programme-gates/` (47 files), its scripts and tests: M0–M10 authorities, signatures, readiness gates that plan section 5 retires. Ten of its modules have no importer at all; they are kept alive only by `validator-executable.js` and `test-executable-registry.js` listing their paths for digests | importer table in `PROGRESS.md` round 1 notes |
| P2 | Retire the contained legacy Query and broad-corpus route bodies (`lib/query/contained-routes/*`, `lib/broad-corpus/contained-routes/*`): kept as dormant implementations behind 503 handlers. Plan section 7 builds Query anew on layered facts | `lib/query-containment.js` `QUERY_CONTAINED_ARCHIVE_FILES` |
| P3 | Retire the phase machinery that section 9 removed from CI but left in the tree: `lib/canonical-v2/phase1-authority-boundary-inventory.js` and its test (already red at base), `tests/lint/phase-minus-one.spec.js`, `scripts/ci/run-all-invariants.sh`, the custom shard runner | ADR 0001 |
| P4 | One deal-value formatter: `components/review-v2/DealHeader.jsx` `formatDealValue`, `components/review-v2/marketNumericFormat.js` `formatMoney`, `pages/query/[kind]/[id].js` `formatMoney`, `pages/index.js` `fmtMoney`, `pages/review-v1/[id].js` `formatDealValueCompact`, `lib/schema/formatters.js` `formatUsd` round differently; which rounding is the product's is a product decision | the functions named |
| P5 | One API error body: product handlers answer `{ error: 'CODE' }` (≈100 sites in `lib/product/*-handler.js`); the contained routes answer `{ error: { code, message } }` (`lib/query-containment.js`). A client contract | `git grep -n "json({ *error" -- pages/api lib/product` |
| P6 | Unused historical producer prompts `lib/canonical-v2/native-producer/{employee-dno,financing-guaranty,tax-dividend-appraisal}-producer-prompt.js`: no importer, not in the prompt registry. Prompts are outside this programme's authority to delete | no reference outside docs |

## Blocked on design unification

| # | Item |
|---|---|
| B1 | `.github/workflows/ci.yml` is outside this programme's files; the architecture test runs through the existing `test:active` step, so no workflow change is needed |
| B2 | The type-colour tables in `components/review/shared.js` (`TYPE_COLORS`, `TYPE_HEX`) are design tokens; any consolidation with `tailwind.config.js` belongs to the design effort |
