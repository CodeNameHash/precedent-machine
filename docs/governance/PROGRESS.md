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

Test baseline detail is in the per-group table below (filled when the full
per-group run finished).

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
