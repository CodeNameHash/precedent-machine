# Architecture map

The source-to-screen map of the active product is `docs/core/CODEBASE-GUIDE.md`; this file does
not repeat it. It records the layers, their dependency direction, who owns which state and
configuration, and the duplicate or deviating implementations found by this programme, with what
was done about each. Counts are tracked files at the programme base (`d8999a90`).

## Layers and dependency direction (enforced)

```
pages/  (Next.js routes: UI pages and pages/api handlers)
  |  may import
components/  (React)            scripts/  (CLI entry points; may import lib/)
  |  may import                    |
  +-------------> lib/ <-----------+
                  (domain, data access, infrastructure)
```

- `lib/` never imports `components/`, `pages/` or `scripts/`; `components/` never imports `pages/`
  or `scripts/`; `pages/` never imports `scripts/`. Enforced by
  `tests/architecture-boundaries.test.js` (in `npm run test:active`).
- Every relative import resolves; no new import cycle. Same test.

## Active product path (Phase 0 to 6 of the plan)

| Area | Files | Role |
|---|---:|---|
| `lib/product/` | 89 | intake, structure, analysis runner, draft compiler, model adapters, review state, publication, handlers behind `pages/api/product/*` |
| `components/product/` | 16 | review workspace, provision tables, published summary |
| `pages/review/`, `pages/api/product/`, `pages/deals/v2/` | 22 | routes |
| `scripts/product/` | 36 | operator scripts (cutover, ablation, comparison) |
| `contracts/product/` | – | legal schema, fact components, table shapes |
| `supabase/migrations/` | 76 | immutable once applied |

## Historical estate (retired from the active path by plan section 5)

| Area | Files | State |
|---|---:|---|
| `lib/canonical-v2/` | 520 | Stage 2Y / M-stage machinery; many modules digest-pinned by their own tests |
| `lib/programme-gates/` | 47 | M0–M10 authorities, signatures, readiness gates |
| `lib/query/`, `components/review/`, `components/review-v2/`, `pages/review-v1/` | 126 | V1 corpus Query, Compare and review UI; Query routes contained (503) |
| `evidence/` | 7,665 | recorded evidence; never regenerated in normal work |

## State and configuration ownership

| Concept | Authoritative source | Notes |
|---|---|---|
| Product database selection (URL, service key) | `lib/product/product-database-env.js` (round 5) | was five copies with three different fallback orders |
| V1 corpus database client | `lib/supabase.js` `getServiceSupabase` | ~60 scripts still build their own client (task pool) |
| Hosted model provider dispatch | `lib/product/hosted-product-model.js` (round 4) | was inside the Claude CLI adapter, closing a require cycle |
| Legal schema version | `lib/product/legal-schema-selection.js` | |
| Sidebar grouping, type colours (V1 review) | `components/review/shared.js` | drifted mirror `lib/sidebar-groups.js` deleted (round 1) |
| Ingest QA gate rules | `lib/ingest-qa-gates.js` (round 3) | were inside `scripts/ingest-qa.js` and imported upward by `lib/` |
| Test module loader (JSX, ES modules) | `tests/helpers/jsx-loader.js` (round 2) | replaced 22 hand-copied loaders, 7 of them through an undeclared `jiti` |

## Duplicate implementations and deviations

See `TASK-POOL.md` for status. Each row there names the files and the evidence.
