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

## Rounds

(appended per round below)
