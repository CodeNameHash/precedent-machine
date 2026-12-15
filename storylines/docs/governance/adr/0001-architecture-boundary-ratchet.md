# ADR 0001: Architecture boundaries as a ratchet test

Status: accepted for this governance branch, 2026-11-29.

## Context

No check stopped `lib/` importing `pages/`, `components/`, `scripts/` or
`tests/`, or stopped new import cycles. The base tree had nine cycles (the
largest 23 files across `lib/server`, `lib/storylines` and `lib/client`), eleven
cross-layer imports and three modules nothing imported.

## Options

1. ESLint `import/no-cycle` and `no-restricted-imports` (eslint-plugin-import
   already ships with eslint-config-next). They cannot express "these exact
   existing deviations, and no new ones" without per-file disables scattered
   through the code, and `next lint` does not lint `scripts/` or `tests/`.
2. A dependency-cruiser style config. Also a new dependency.
3. A `node:test` file that builds the static import graph and compares it with
   explicit allowlists. No dependency, runs inside `pnpm test`.

Chosen: 3.

## Decision

`tests/architecture-boundaries.test.js` with `tests/helpers/import-graph.js`
enforces:

- every literal relative or `@/` import resolves;
- `lib` < `components` < `pages` layering; `pages` and `components` never import
  `scripts` or `tests`; `scripts` never import `pages` or `tests`;
- `lib/client` and `components` never import `lib/server`;
- inside `lib`, package-to-package edges match an allowlist;
- no new import cycle; every recorded cycle still exists in full;
- Precedent Machine is reached only through `@precedent-machine/shared-source-core`;
- every `lib/` and `components/` module has an importer (page, script, test,
  experiment or another module).

Every allowlist is two-sided: a new deviation fails, and an entry that no
longer matches the code fails too, so lists only shrink and stay true.

## Consequences

Adding a package dependency or a cross-layer import now needs an explicit edit
to the allowlist, visible in review. Reads by path and computed specifiers are
outside the graph; the test says so in its header.
