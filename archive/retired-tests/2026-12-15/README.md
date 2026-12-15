# Retired tests, 15 December 2026

These tests were moved out of `tests/` when Deal Storylines merged into main (PR #494). Ben's decision: retire them and keep Product CI.

The merged branch deliberately removed the inputs they check:

- **`.github/phase-allowlists/*.json`** (438 phase allowlists from the canonical-v2 programme).
- **`docs/codex-program/programme-gates.yaml`** and **`docs/core/DECISIONS.md`** (programme governance documents).
- **The sealed parser runtime.** `lib/parser-v2/structural.js` gained SECTION-division parsing (67126aa7). Its bytes no longer match the sealed parser-runtime manifest, and the seven sealed agreement-index outputs and the modiv section pins now differ. Ben chose not to re-seal them.
- **Stage 2Y authority pins** on core-doc regions and a pushed lineage tip that no longer exist.

Nothing here runs: the test glob is `tests/**`. The library code these tests exercised is still in `lib/` and should be reviewed for dead code separately.

To revive one, restore its inputs (from git history before the merge, `5534290b`), move it back under `tests/`, and check it passes.
