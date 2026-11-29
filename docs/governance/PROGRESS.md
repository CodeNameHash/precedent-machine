# Architecture governance: progress

Programme: entropy reduction, branch `governance/entropy-reduction-v2`, started 2026-11-29.
This folder is the programme's only status location (owner's request); it holds this file,
`ARCHITECTURE-MAP.md`, `TASK-POOL.md` and `adr/`. It does not replace the four live
documents in `docs/core/` or the plan named in `docs/core/PLAN.md`.

## Baseline (untouched worktree, base `d8999a90`, shallow clone)

All commands run from the worktree with the four Supabase variables unset and `CI=true`.

| Command | Exit | Result |
|---|---|---|
| `npm run test:active` | 1 | 1038 tests, 1037 pass, 1 fail (pre-existing, environmental) |
| `npm run test:auth` | 0 | 164 pass |
| `npm run build` | 0 | builds |
| `node --test tests/canonical-v2-phase1-authority-boundary.test.js` (not in CI) | 1 | 35/37; 2 fail `UNCLASSIFIED_CHANGED_SOURCE: components/chrome/PwBar.jsx` (pre-existing) |
| `node --test tests/codex-program-generated-docs.test.js` (not in CI) | 1 | 3/6; CODEBASE-GUIDE names symbol `out_of_scope` absent from `provisions-preview.js`; two tests read the retired `docs/core/GRAVEYARD.md` (pre-existing) |

Pre-existing `test:active` failure: `tests/llm-cli-client-codex-jsonl.test.js`
"Codex client uses one private final-message file and removes it after capture". The test's fake
CLI captures the directory mode with `stat -f` (BSD form); on this Linux host GNU `stat -f` prints
filesystem status, so the assertion reads `File: "/tmp/codex-product-…"` instead of `700`. Not a
product defect; not caused by this programme.

Required PR CI (`.github/workflows/ci.yml`, plan section 9): `test:active`, `test:auth`, the
database migration/rollback step (needs a Postgres service; not runnable in this sandbox, and this
programme changes no database code), gitleaks, `npm run build`.

Other pre-existing failures found while verifying (none in CI):
`tests/canonical-v2-parity-serving-path.test.js` "contained routes and design-guarded pages stay
outside the real served set" fails at the base; `tests/lint/phase-minus-one.spec.js` is 8/15 at the
base. Shallow clone: no gate command above needed history beyond the clone; the authority-boundary
test reads its fixed base commit and still ran (its failures are classification, not `bad object`).

Load note: this sandbox's CPU is shared with other sessions (load average 15–23 on 4 cores during
the programme), so `test:active` took 20–40 minutes instead of about 5, and the 600-second
foreground limit killed one run (`Terminated`, exit 143; rerun, same result as baseline).

## Rounds

Each round: callers found from the AST import graph (`tests/helpers/import-graph.js`) plus a
path-fragment search over lib, scripts, pages, components, tests, infra and `.github`; options
considered; the lowest-complexity one done in full; old implementation deleted; focused tests and
`npm run build` run per round; `test:auth` and `test:active` run at the end on the final commit.

| Round | Commit | What | Gate |
|---|---|---|---|
| 1 | `76ab4d75` | Deleted `lib/sidebar-groups.js` (drifted mirror of `components/review/shared.js`; the test now loads the real tables), `components/product/ReleasedV2Strip.jsx`, `lib/programme-gates/pilot-integration-preflight.js`, `lib/programme-gates/vertical-slice-permission.js`, `lib/section-ref.js` | `review-layout` 11/11; `test:active` 1037/1038 (baseline failure only), auth 164/164, build 0 |
| 2 | `4de76a2f` | 22 copied SWC test loaders (7 via undeclared `jiti`) → `tests/helpers/jsx-loader.js` | 15 product UI tests 204/204; 7 historical tests 144/144 before and after; `test:active` 1037/1038, build 0 |
| 3 | `81c638d9` | Gate rules moved verbatim `scripts/ingest-qa.js` → `lib/ingest-qa-gates.js`; `lib/` no longer imports `scripts/` | ingest-qa, deal-quality-metrics, gap-review, demo-dryrun tests all pass; reprocess, backfill and auth-repair tests 63/63 before and after; build 0 |
| 4 | `6b8173d8` | `lib/market-metrics/section-rows.js` → `components/review/table-configs/market-section-rows.js`; `lib/` no longer imports `components/` | historical bridge and market tests pass; `market-metrics-contract` 34/34 before and after; the one failure (`canonical-v2-parity-serving-path` #25) is pre-existing; build 0 |
| 5 | `df4629b9` | Provider dispatch → `lib/product/hosted-product-model.js`; adapter require cycle closed | provider, worker-pool, attempt-resume, sandbox, phase-3 tests pass; build 0 |
| 6 | `27e6aa2f` | `ReviewRequirement.jsx`, `ComponentLayer.jsx` extracted verbatim; two component cycles closed | 278 product UI tests pass; build 0. No browser check (needs a signed-in session and a database) |
| 7 | `8a05070f` | `tests/architecture-boundaries.test.js` added to `test:active`; this folder committed | each rule negative-checked with a planted violation |
| 8 | `8d2aef3f` | Product database selection → `lib/product/product-database-env.js` (five copies, three orders) | health, ablation-wake, finalisation, phase-3, sandbox-pool, supabase tests 68/68; build 0 |
| 9 | `e72c4a6a` | Rule: one reader of the product database variables; deleted no-op `scripts/lint/component-reuse.js` | arch test 6/6; phase-minus-one spec 8/15 before and after |
| 10 | `9ec940a0` | `lib/ingest-qa-gates.js` uses `lib/expected-sets.js` `provisionCode` | 61/61; build 0 |

Final gates on `9ec940a0`: see the end of this file.

## Independent review

No independent reviewer ran. This programme ran as a single agent without the ability to start
another agent, so every diff above was checked only by its author, against its focused tests, the
build, and planted-violation checks of each new rule. A fresh-context review of
`d8999a90..HEAD` is still owed before merge, with most attention on rounds 5, 6 and 8 (active
product path).

## Final gates on `9ec940a0`

| Command | Exit | Result |
|---|---|---|
| `npm run test:active` | 1 | 1045 tests (baseline 1038, plus 6 architecture rules and 1 database-selection test), 1044 pass; the 1 failure is the baseline's environmental `stat -f` test |
| `npm run test:auth` | 0 | 164/164 |
| `npm run build` | 0 | same two page-data size warnings as the baseline |
| Database migration and rollback CI step | not run | needs the CI Postgres service; no database code changed |
| gitleaks | not run | not installed here; the diff adds no secret values, only variable names |

One earlier full run on this commit was killed from outside (`Terminated`) and, in it,
`tests/canonical-v2-sec-html-canonical-text.test.js` "converts repeated SEC-style regions without
per-region full-document scans" failed its time limit (5.6 s) under a load average above 20; alone
it passes 13/13, and it passed in the complete rerun above.

## Independent review of rounds 1 to 11 (2026-11-29)

A reviewer that did not write this work examined `d8999a90..da317688`. It
found no defect that changes production behaviour: the moves are verbatim, the
deleted files have no user, and no excluded file was touched. It did find that
this record claims more than the enforcement delivers. Those claims are
corrected here rather than rewritten above.

- **"`lib/` never imports `components/`" is not true and not fully enforced.**
  `lib/review-parity/rendered-row-preview.js` and `lib/review-parity/views.js`
  load component files through a path built at run time (the second through
  `jiti`). The boundary test sees only `require`/`import()` with a string
  literal, so it cannot see these or any new one written the same way. It also
  parses only `lib`, `components`, `pages` and `scripts`.
- **"Only one module may read the product database variables" is enforced for
  member access only.** Destructuring from `process.env`, a computed key, shell
  scripts and tests are not checked.
- **"One test loader" is not yet true.** Three files in `test:active` still
  compile JSX themselves, and the loader rule detects only an assignment to
  `require.extensions`.
- **The cycle allow-list can grow.** Nothing stops a line being added to it.
- **The database-selection change has two effects the commit did not name.**
  With neither the product URL nor `SUPABASE_URL` set but
  `NEXT_PUBLIC_SUPABASE_URL` set, the run and ablation routes used to fail with
  a 500 and now either start a worker (when that URL is the pinned disposable
  project) or answer 503. `/api/health` now reports `SUPABASE_URL` ahead of
  `NEXT_PUBLIC_SUPABASE_URL`. No changed case can write to, or send a key to,
  any host other than the pinned one.
- **A rule now lives in one place and deserves a decision.** URL and key fall
  back independently, so with only the product URL set the original database's
  service key is sent to the product host, and the reverse with only the
  product key set. This predates the work.
- **Counts in `ARCHITECTURE-MAP.md` are not all at the programme base**, and
  two round numbers there disagree with this file. Treat this file as correct.
- **Left for a follow-up:** `.vercelignore` still re-admits
  `scripts/ingest-qa.js` and `scripts/reprocess/` for a `lib/` import that no
  longer exists.

The build and the full active suite were re-run after this branch was merged
with the Sale Process integration; see the merge commit.

## Review parity loader follow-up

`Share the SWC loader with review parity` closes O3. The parity harness, eleven
rendered-row and grouping preview suites, and the product review UI suite passed.
All six architecture checks passed.

## Metsera import cycle follow-up

`Extract the Metsera checked-evidence query compiler` removes one of the
three O4 cycles. Both the phrasebook admission and the row builder use the
same query compiler. The row builder still validates full product admission.
All six architecture checks and 15 Metsera behaviour checks passed. Four
historical checks require absent files under `.github/phase-allowlists/`.
