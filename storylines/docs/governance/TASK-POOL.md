# Governance task pool

Ranked by value over risk. "Done" items keep their commit. Items needing a
product decision, a prompt or behaviour change, or a regenerated artefact are
listed separately and were not done.

## Done

| # | Item | Round |
|---|---|---|
| D1 | Architecture-boundary ratchet test (layers, package allowlist, cycles, orphan modules, Precedent Machine boundary) | 1 |
| D2 | Delete three unreachable modules: `components/storylines/deal/DealBannerConnected.jsx`, `components/storylines/library/DealsGrid.js`, `lib/server/inphi-preview-read-access.js` | 1 |
| D3 | Actor-role vocabulary has one JavaScript source; vocabulary test rebuilds enums from migrations | 2 |
| D4 | Every environment variable the app reads is in `.env.local.template`; credential variables have owner files | 3 |
| D5 | One Deal Repo summary row; committed deal-object artefacts contract-checked in `pnpm test` | 4 |
| D6 | Service command logic moved from `scripts/run-ordinary-analysis-service.js` to `lib/server/ordinary-analysis-service-cli.js`; the script is an entry point only, removing a lib → scripts import | 6 |

## Open, ranked

1. **Break the `lib/storylines` → `lib/server` back-edges** (5 imports:
   `ordinary-selected-review-batch.js`, `recorded-reference-correction.js` ×3,
   `selected-reference-resolver.js`). These create the 23-file cycle. Moving the
   five target modules (`ordinary-analysis-result-package`,
   `combined-model-reference-codec`, `combined-event-grouping-generation`,
   `combined-event-grouping-packet`, `draft-correction-selection`) down into
   `lib/storylines` would break it, but they sit on the correction and grouping
   path and are code-hash pinned. Needs characterisation tests with the private
   packages present and an adversarial review.
2. **Move the pure deal-page view-model** `components/storylines/deal/lib.js`
   into `lib/`. Blocked on design unification because
   `components/chrome/fidelity/TrustStrip.js` imports it.
3. **Move programme-register validation out of the 6,000-line CLI**
   (`scripts/validate-programme-registers.js`) into `lib/admin`, leaving the CLI
   a thin entry. The validator binds command strings and digests inside W0A
   evidence; do it only with the W0A evidence owner.
4. **Move what `lib/server` imports from `scripts/experiments/`** into
   `lib/`: `saveExclusive` and the Codex `buildArgs` model-invocation builder
   from `run-metsera-output-pilot.cjs` (used by the hosted question CLI and
   jobs), `loadSavedPreparation` from `prepare-metsera-combined-search.cjs`,
   `loadCheckedInputs` from `prepare-current-metsera-meaning-answer.cjs`. The
   pilot script is frozen by hash (`tests/inphi-narrow-audit-freeze.test.js`)
   and imported by dozens of experiments, so it cannot be edited; the lib copy
   would have to be new code with the experiment left as is, which is a second
   implementation until the experiments retire (TASK-POOL P4).
5. **`lib/ui/data.js` is a database loader filed under `lib/ui`.** Its callers
   are legacy pages (`/classic`, `/deals/[dealId]/background`, `/query`) and
   `scripts/export-deal-objects.js`; `lib/export` also imports `lib/ui`
   view-model code. Fold into the W3C guard-or-retire decision for the legacy
   routes rather than relocating.
6. **LLM-reply JSON parsing** has six variants (see ARCHITECTURE-MAP §4). A
   shared helper would change accepted inputs for at least two of them
   (anchored vs unanchored fences). Only worth doing with recorded replies
   from each path as fixtures.
7. **`SEC_USER_AGENT` has three fallbacks**, one containing a personal address
   (`lib/storylines/metsera-phase1b-seed.js`). One owner function would change
   EDGAR request headers.
8. **Lint covers only Next's default directories.** `next lint` skips
   `scripts/` and `tests/`. Extending it is a config change (`.eslintrc.json`)
   and will surface existing warnings.
9. **64 `lib/` and `components/` modules are imported only by tests or
   experiment scripts** (no page or top-level script reaches them), e.g.
   `components/storylines/phrasebook/VocabularyChips.js`, whose header says it
   is retired and kept only for a historical test. Each needs a per-module
   keep-or-delete call with its test owner.
10. **`checkJs: false`**: `pnpm typecheck` checks syntax only. Turning on
   `checkJs` per directory is a later, larger programme.

## Pending owner confirmation

- **P1. Align UI event types with the enum.** `lib/ui/constants.js`
  `EVENT_TYPES` and `components/CorrectEvent.js` `EVENT_TYPE_OPTIONS` lack
  `exclusivity_extended`, `draft_shared`, `comments_shared`,
  `document_agreed`. The UI list feeds the review-chronology prompt
  (`lib/review/parse.js` "Allowed event types"), and the correction form's
  options. Aligning both is one-line each but changes a prompt and the form.
  `tests/vocabulary-single-source.test.js` pins the current gap.
- **P2. Prepared search cache pins every `lib/` file.**
  `lib/server/prepared-search-inputs.js` `requiredCodeFiles()` hashes all of
  `lib/` plus `server-data/*.json`, so any edit anywhere in `lib/` (this branch
  included) invalidates `server-data/prepared-search-inputs/index.json` and
  search falls back to live computation until it is recompiled. The Process
  cache pins only loaded modules. Narrowing the search pin to loaded modules
  restores locality of change, but changes a cache-validity rule: needs the
  owner and an adversarial review. Proposal: ADR 0005.
- **P3. Recompile the prepared search cache before this branch is deployed.**
  Measured: on base `createPreparedSearchLoader()` loads the committed cache
  for all 12 deals; on this branch it loads for none, because the branch
  changes `lib/`. Search then falls back to building each runtime from the
  reading packages, which for Inphi needs the private package. The cache
  cannot be recompiled here (`pnpm build` stops at base with
  `INPHI_PRIVATE_PACKAGE_UNAVAILABLE`), and committed artefacts may not be
  regenerated on this branch. Before merging: run `pnpm build` on a machine
  with the private packages and commit the changed
  `server-data/prepared-search-inputs/index.json` (only `code_hashes` should
  differ; check that the entries are byte-identical). The Process cache is
  unaffected (its loader accepts all 12 deals on base and on this branch) and
  no input pinned by `server-data/compiled-company-profiles.json` changed.
- **P4. 207 experiment scripts have no reference anywhere in the tracked tree**
  (their name without extension appears in no other tracked text file;
  compressed `.gz` artefacts were not searched). The list is
  `docs/governance/unreferenced-experiments.txt`. They may be the only
  runnable record of how private readings were made; deleting them loses
  nothing from Git history but removes them from the working tree. Owner to
  confirm whether experiment scripts are provenance to keep.
- **P7. Eleven operator scripts are named nowhere** (no importer, no package
  script, no mention of their stem in any tracked text file):
  `scripts/build-inphi-compiled-reader.cjs`, `build-sample-chronology.js`,
  `enrich/find-span.js`, `enrich/verify-flagship.js`,
  `import-corpus-published.cjs`, `prepare-sec-background-source.js`,
  `rebuild-completed-reading-search-eligibility.cjs`, `reextract-status.js`,
  `resolver-validation-stats.js`, `wp3-report.js`, `wp9-gate8.js`. Some are
  probably run by hand (`import-corpus-published.cjs`). Owner to say which are
  still used; the rest can go.
- **P5. `docs/core/CODEBASE-GUIDE.md` is SHA-256 pinned** by
  `docs/reports/w0a-baseline-closeout.json`, and it still describes the
  2026-09-04 snapshot (no `lib/server`, `lib/storylines`, readings, search).
  Keeping it true requires a re-attested W0A record or unpinning it. This
  branch did not edit it; no line it states was made false by this branch.
- **P6. `pnpm validate:programme` fails at base** with "W0A route inventory
  must contain exactly these keys: audit_commit, routes, schema_version".
  Programme evidence, not code; left for its owner.

## Blocked on design unification

- `components/storylines/LawyerAuthoredFactPanel.js` and
  `components/storylines/ReadScopeView.js` import
  `pages/admin/storyline-review.module.css`; a shared CSS module belongs in
  `styles/` or beside the components.
- `components/storylines/deal/lib.js` (pure view-model) is imported by
  `components/chrome/fidelity/TrustStrip.js` and by `lib/server`; moving it into
  `lib/` needs an import-path change in `components/chrome/**`.
