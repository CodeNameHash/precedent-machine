# Governance progress

Programme: architecture-entropy reduction, commissioned directly by the owner
(Ben). The commissioning prompt is the workstream brief for this branch, in
place of a `docs/workstreams/<id>.json` brief; no roadmap, feature or
workstream register was edited for it.

- Worktree: `/home/user/worktrees/ds-governance-v2`
- Branch: `governance/entropy-reduction-v2`
- Base: `6d43566` (`codex/baseline-audit-20260903`)
- Not pushed. No database, network, EDGAR or model call was made. Every
  command ran with `SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`,
  `SUPABASE_SERVICE_ROLE_KEY` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` unset
  (`env -u …`, abbreviated `E=` below).
- Independent review: this run had no way to start a separate reviewer agent.
  Every round below was reviewed only by its author. That is recorded as an
  open gap, not a pass.

## Round 0: baseline (untouched tree)

The baseline ran on a byte copy of `6d43566` (`git archive HEAD`) in the
session scratch directory, with `node_modules` linked and an empty
`.extract-runs/` directory, so that edits in the worktree could not leak into
it. Private run packages under `.extract-runs/` do not exist in this
environment.

| Gate | Command | Result at base |
|---|---|---|
| tests | `E pnpm test` | exit 1. The runner stops at the first failing group. See below. |
| typecheck | `E pnpm typecheck` | exit 0 |
| lint | `E pnpm lint` | exit 0, React-hook warnings only |
| programme | `E pnpm validate:programme` | exit 1: `W0A route inventory must contain exactly these keys: audit_commit, routes, schema_version` |
| build | `E pnpm build` | exit 1 in 6 s: `scripts/compile-company-profiles.cjs write` fails with `COMPANY_DEAL_UNAVAILABLE inphi INPHI_PRIVATE_PACKAGE_UNAVAILABLE` before `next build` starts |
| Next build only | `E NEXT_TELEMETRY_DISABLED=1 pnpm exec next build` | exit 0, "Compiled with warnings" |

Because `pnpm build` cannot reach `next build` here, the build gate for every
round is `pnpm exec next build` plus a check that no tracked file changed.
The three compile steps were not executed on this branch.

`pnpm test` stops at the first failing group, so it cannot show whether a
later group regressed. Every group was therefore also run on its own (same
files, same no-network preload) on base and on the final tree; see "Final
verification".

## Round 1: architecture boundaries and dead modules

Why: nothing stopped new cross-layer imports or cycles; three modules had no
caller.

What:

- `tests/helpers/import-graph.js` and `tests/architecture-boundaries.test.js`
  (ADR 0001), registered as the first group of `scripts/run-active-tests.js`.
- Deleted `components/storylines/deal/DealBannerConnected.jsx`,
  `components/storylines/library/DealsGrid.js`,
  `lib/server/inphi-preview-read-access.js`. Proof of no caller: no static
  importer in `lib/ components/ pages/ scripts/ tests/`; `git grep` of each
  base name finds only comments (two, updated) and the
  `server-data/prepared-search-inputs/index.json` code-hash inventory (a
  whole-`lib/` hash list, not a caller; see TASK-POOL P2/P3).
- Mutation check: a temporary `lib/zz-tmp.js` importing `pages/index.js` and a
  missing file made the resolve, layer and package tests fail; removed.

Commit: `e9fb8eb`. Verification on the staged tree exported with
`git checkout-index -a`: `node --test tests/architecture-boundaries.test.js`
exit 0 (7 tests), `node --test tests/active-reader-test-catalog.test.js` exit 0,
`E pnpm typecheck` exit 0, `E pnpm lint` exit 0 with the same 27 warnings as
base. Full suite and Next build: see the final verification section.

## Round 2: vocabulary single source

Why: three JavaScript copies of the event vocabulary, one fed to a prompt.

What (ADR 0002): `lib/ui/constants.js` re-exports `ACTOR_ROLES` from
`lib/extract/constants.js`; its header no longer claims to mirror the DDL.
`tests/vocabulary-single-source.test.js` added to the first test group.
Event-type alignment is pending the owner (TASK-POOL P1).

Behavioural baseline: SHA-256 of `JSON.stringify` of the whole
`lib/ui/constants.js` export plus both lists is
`0c6e2a2c…b3e135` on base and on the branch.

Commit: `10ff3f9`. Verification on the staged tree:
`node --test tests/vocabulary-single-source.test.js` exit 0 (3 tests),
`tests/architecture-boundaries.test.js` exit 0, `tests/draft-gaps.test.js`
exit 0, `tests/review-units.test.js` exit 0 (19 pass).

## Round 3: configuration ownership

Why: 49 of the 64 operator-set variables the application reads were
undocumented; nothing recorded which files may read credentials.

What (ADR 0003): template completed with owner files;
`tests/config-ownership.test.js` added to the first group. No runtime code
changed.

Commit: `c16cb9e`. Verification on the staged tree:
`node --test tests/config-ownership.test.js` exit 0 (4 tests); architecture,
vocabulary and runner-catalogue tests exit 0.

## Round 4: one deal summary row and artefact contract checks

Why: the same served row was defined three times with different fields; the
committed export was never checked in CI.

What (ADR 0004): `lib/export/deal-summary.js` added; `pages/api/deal-objects.js`,
`scripts/export-deal-objects.js` and `lib/ui/deal-objects.js` use it and their
local copies are deleted. `tests/deal-object-artefacts.test.js` added to the
first group. `docs/governance/ARCHITECTURE-MAP.md` added.

Behavioural baseline: base `lib/ui/deal-objects.js` loaded beside the new one;
every one of its 13 fields equals the new row's value for all 12 deals; the new
rows add `cvrs` and `storylinesDealUrl`. The API handler could not be imported
under plain Node (its ES-module syntax mixed with `require` only works under
Next's bundler), so the API change is verified by inspection plus the
`dealSummaryRow` equality with the committed `public/deal-objects/index.json`.

Live check (built tree, `next start -p 3999` on localhost, stopped after):
`GET /api/deal-objects` rows equal `public/deal-objects/index.json` rows and
`generated_at` matches the export; `?id=4f015417-…` returns the export entry;
`POST` returns 405; `GET /` returns 200 and its props carry the new fields.
`E pnpm exec next build` on the staged tree: exit 0.

Commit: `abb7d4c`.

## Round 5: truthful headers, reference graph, unreferenced experiments

Why: two module headers claimed a mirror that the code did not provide; the
orphan check missed references made with `require.resolve`.

What:

- `components/CorrectEvent.js` header said its list mirrors
  `lib/extract/constants.js`; it lags by four values. Comment corrected; the
  list itself is TASK-POOL P1.
- `tests/helpers/import-graph.js` counts literal `require.resolve('…')` as an
  edge (test harnesses load experiment scripts that way). No application file
  uses a relative `require.resolve`, so layer results are unchanged.
- `docs/governance/unreferenced-experiments.txt`: the 207 experiment scripts
  whose stem appears in no other tracked text file, for the owner decision in
  TASK-POOL P4. Nothing deleted.

Commit: `c094d9c`.

## Round 6: service command logic out of `scripts/`

Why: `lib/server/ordinary-analysis-service-supervisor.js` lazily required
`scripts/run-ordinary-analysis-service.js` for `main()`, so library code
depended on a CLI file.

What: the file's logic moved unchanged to
`lib/server/ordinary-analysis-service-cli.js` (only the runtime require path,
the shebang, the `require.main` launch line and a header changed);
`scripts/run-ordinary-analysis-service.js` is now a five-line entry point.
Callers migrated: the supervisor, `tests/run-ordinary-analysis-service-cli.test.js`,
`tests/ordinary-analysis-service-supervisor.test.js` and the in-process half
of `tests/ordinary-analysis-service-process.test.js` (its spawn half still runs
the script). The layer exception was deleted from the boundary test.

Verification: the 14 service test files from the active runner plus
`tests/ordinary-analysis-supervisor-launch-agent.test.js`: base 148 tests,
147 pass, 1 skip; branch 155 tests (the same plus 7 boundary tests), 154 pass,
1 skip, 0 fail.

Commit: `d69671b`.

## Finding recorded: prepared search cache pins all of `lib/`

Measured with `createPreparedSearchLoader()` from the worktree root: base
loads the committed cache for 12 of 12 deals, the branch for 0 of 12; the
Process loader accepts 12 of 12 on both. See ADR 0005 (proposed) and
TASK-POOL P2/P3. The eight search test files that use the default provider
(`completed-deal-catalogue`, `completed-search-client`,
`completed-search-research`, `completed-search-wording`,
`general-agreement-search`, `ordered-pattern-query`, `prepared-search-inputs`,
`public-combined-preview-read-access`) give the same result on base and
branch: 69 tests, 68 pass, 1 fail (`all installed deals give identical …
through prepared search`, which needs the private Inphi package).


## Final verification (tree at `11f1bc4`; later commits are documentation only)

Both trees were byte copies (`git archive`) with `node_modules` linked and no
`.extract-runs/` directory at start. Every group of `scripts/run-active-tests.js`
was run separately with `E NODE_OPTIONS='--require=./tests/helpers/ci-no-network-guard.cjs' node --test <group files>`.

| | groups | tests | pass | fail |
|---|---:|---:|---:|---:|
| base `6d43566` | 19 | 6,220 | 5,569 | 151 |
| branch | 20 | 6,238 | 5,588 | 150 |

The branch adds group 1 "Architecture and contract constraints" (4 files, 18
tests, all pass). The failing-test names are identical in both runs except one
base-only failure, `manifest cleanup preserves a foreign replacement inode`
(`tests/inphi-reviewed-connected-manifest.test.js`). Run alone twice on each
tree it fails every time on both (`ENOENT … chmod …/saved`), so it is a
pre-existing environment-dependent failure that passed once under load, not a
fix. All 150 remaining failures are pre-existing; the large majority report
missing private packages (`INPHI_PRIVATE_PACKAGE_UNAVAILABLE`, `ENOENT` under
`.extract-runs/`).

Other gates on the final tree:

| Gate | Command | Base | Branch |
|---|---|---|---|
| tests | `E pnpm test` | exit 1 (stops in "Source-checked reader presentation") | exit 1, same group (now third); the new first group and "Retained extraction diagnostics" passed first |
| typecheck | `E pnpm typecheck` | 0 | 0 |
| lint | `E pnpm lint` | 0, 27 warnings | 0, 27 warnings |
| programme | `E pnpm validate:programme` | 1, W0A route inventory keys | 1, identical message |
| build | `E pnpm build` | 1 at `compile-company-profiles.cjs` (Inphi package) | 1, identical; no tracked file changed |
| Next build | `E NEXT_TELEMETRY_DISABLED=1 pnpm exec next build` | 0 | 0 |

Not verified here: anything needing Supabase, EDGAR, a model, or the private
packages; the three compile steps of `pnpm build`; the deployed site.

## Review

No separate reviewer could be started in this run, so there was no
independent review. The author's own adversarial pass over the diff found and
fixed: `require.resolve` references being missed by the orphan rule,
down-migration directories being read as enum sources, and three wrong counts
in these documents. Before merge, an independent reviewer should check at
least ADR 0004's API row change and the deletion list in round 1.

## Independent review of this round (2026-11-29)

A reviewer that did not write this work examined `6d43566..77c49f1`. The API
route and the export script emit identical bytes, the three deletions have no
user, the service-command move is clean, and no committed data artefact
changed. It also found that this record claims more than the work delivers.
Those claims are corrected here rather than rewritten above.

- **This round is not behaviour-preserving in two places.** The older home
  page's props gain two fields (`cvrs`, `storylinesDealUrl`), and the prepared
  search cache is unusable until recompiled (0 of 12 deals), because its index
  pins every file under `lib/`. Search falls back to live computation, which
  for one deal needs the private reading package. A build that runs the
  compile steps regenerates the index.
- **A guard removed by the summary-row change is restored.** A row with a
  missing optional field would have made the older home page fail to
  serialise its props. `lib/ui/deal-objects.js` turns undefined into null
  again.
- **The configuration test does not see every read.** It matches `env.NAME`
  and `env['NAME']` only. It misses `STORYLINES_REVIEWER_SECRET_HASH_OVERRIDES_JSON`
  (an authentication variable, read through a constant),
  `STORYLINES_ANALYSIS_SERVICE_MAX_ITERATIONS` (required by the service) and
  `CODEX_HOME`, none of which is in `.env.local.template`. Two more files read
  the analysis-job database variables through key lists and are not recorded
  as readers. "Every variable the app reads is listed" and "owner files are
  the only readers" are therefore not yet true.
- **The boundary test is weaker than ADR 0001 says.** The browser-safety rule
  checks direct imports only, and one `lib/client` module already reaches
  `lib/server` through `lib/storylines`. Imports made through
  `__non_webpack_require__`, `createRequire` or a variable are invisible, so
  the real `lib/server` to `lib/query-nl` dependency is unrecorded. The package
  allow-list is per package, so a new `lib/storylines` to `lib/server` import
  passes. Twenty-nine scripts and `next.config.js` are outside the graph.
- **The vocabulary test compares sets, not order**, and covers three copies of
  the event-type list; three other per-value tables are unchecked. The header
  in `lib/ui/constants.js` calls the UI's ordering drift, but it is the
  database's order; `lib/extract/constants.js` is the one that differs.
- **Parts of the deal-object test cannot fail**: one assertion compares a
  value with itself, and two are satisfied by a comment or evaded by a spread.
- **The new test group runs first and the runner stops at the first failing
  group.** A stray untracked file under `lib/` now stops every other group.
- **Two edited files are reserved by workstream briefs that have not started**
  (`pages/api/deal-objects.js`, `lib/ui/deal-objects.js`).
- **Counts in `ARCHITECTURE-MAP.md` section 1 are partly wrong** (`lib/server`
  365, test files 1,160, migrations 32).
- **Task-pool item P7 should not be read as "safe to delete"** for
  `scripts/import-corpus-published.cjs` and
  `scripts/build-inphi-compiled-reader.cjs`, which appear to produce committed
  artefacts.
