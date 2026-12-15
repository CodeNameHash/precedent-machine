# Retired tests, 15 December 2026

These tests were moved out of `tests/` when Deal Storylines merged into main (PR #494). Ben's decision: retire them and keep Product CI.

The merged branch deliberately removed the inputs they check:

- **`.github/phase-allowlists/*.json`** (438 phase allowlists from the canonical-v2 programme).
- **`docs/codex-program/programme-gates.yaml`** and **`docs/core/DECISIONS.md`** (programme governance documents).
- **The sealed parser runtime.** `lib/parser-v2/structural.js` gained SECTION-division parsing (67126aa7). Its bytes no longer match the sealed parser-runtime manifest, and the seven sealed agreement-index outputs and the modiv section pins now differ. Ben chose not to re-seal them.
- **The Phase 1 authority boundary.** `canonical-v2-phase1-authority-boundary` requires every production source changed since the fixed Phase 1 base to be classified. After the merge, thousands of files are unclassified (the first is `components/chrome/PwBar.jsx`).
- **Stage 2Y authority pins.** These cover core-doc regions and a pushed lineage tip that no longer exist. They also cover the M7 V2 candidate registration, whose bound code roles changed in the merge (`BINDING_DRIFT`).

- **The old CI shard runner.** `scripts/ci/run-unit-test-shard.js` served main's previous 8-shard CI, which Product CI replaced; its spec needs the retired registration test.

These match section 9 of the product launch plan: tests that only prove a receipt, digest or registration matches itself are removed. Nothing here runs: the test glob is `tests/**`. The library code these tests exercised is still in `lib/` and should be reviewed for dead code separately.

To revive one, restore its inputs (from git history before the merge, `5534290b`), move it back under `tests/`, and check it passes.
