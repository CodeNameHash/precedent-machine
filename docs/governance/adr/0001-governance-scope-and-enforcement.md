# ADR 0001: Scope of the governance programme and how its rules are enforced

Date: 2026-11-29. Status: accepted.

## Context

- The repository holds one active product path (`lib/product/`, `components/product/`,
  `pages/review/`, `pages/api/product/`, `scripts/product/`) beside a large historical estate
  (`lib/canonical-v2/` 520 files, `lib/programme-gates/`, Stage 2Y and M-stage scripts and tests,
  7,665 files under `evidence/`). The plan's section 5 retires most of that estate from the active
  path; its section 9 removes "phase allowlists", "source-code regular-expression checks" and
  "authorities, registrations, receipt chains" from blocking CI, and says every check must name the
  failure it prevents.
- The owner's goal asks for machine-enforced architecture rules.
- `CLAUDE.md` forbids new status documents, programme authorities, registrations, receipts and phase
  allowlists. The owner asked this programme for a progress file, ADRs and a task pool.

## Decision

1. All programme records live in `docs/governance/` only. Nothing else in the repository becomes a
   registry, receipt or allowlist because of this programme.
2. Architectural rules are enforced by a structural (AST) contract test over the import graph, run in
   the existing `npm run test:active` step of the existing CI workflow. It parses with the SWC build
   that `next` already ships (no new dependency) and reads real `import`/`require` edges, never
   comments or strings. Each rule in it names the failure it prevents. It is not a source-text
   regular-expression check and keeps no per-file allowlist. The one list it holds is the three
   import cycles that already existed in historical surfaces (`lib/canonical-v2/`,
   `components/review-v2/`); it is a ratchet: a new cycle fails, and removing one of the three
   requires deleting its line.
3. `lib/canonical-v2/phase1-authority-boundary-inventory.js` and its test are a Phase 1 allowlist of the
   kind section 9 retires. The test is not in CI and was already failing at this programme's base
   (`UNCLASSIFIED_CHANGED_SOURCE: components/chrome/PwBar.jsx`). This programme does not add entries
   to it. When a file it lists is deleted, the entry is removed in the same commit so the list does not
   start naming missing files.
4. Large retirements of the historical estate (whole directories, their tests and evidence readers)
   are recorded under "Pending owner confirmation" in `TASK-POOL.md`, not executed: the plan keeps
   historical tools as optional diagnostics, and deleting them is a programme decision, not a
   refactor.

## Consequences

- A new cross-layer import, import cycle or dangling relative import fails `test:active` with the
  rule's name and the offending edge.
- The historical estate stays in place until the owner decides; this programme only removes pieces of
  it that are verifiably unreachable.
