# deal-storylines — session rules

## Subagent model policy (BINDING — cost control, set by Ben 2026-07-24)
Every `Agent` launch MUST set an explicit `model` parameter. Never let a
subagent inherit the session model by default.
- `model: "sonnet"` — mechanical work: appliers, seed/SQL generation, UI
  builds, test runs, data pulls, file transforms.
- `model: "opus"` — drafting/reasoning work: code packets, corpus analysis,
  context-aware proposal passes, research.
- `model: "fable"` — ONLY the roadmap-mandated lanes: adversarial review
  rounds and legal-semantic gate reviews (VII.1 rule 5). State the
  justification in the agent description. Anything else on Fable is a
  policy violation.
An Agent call with no `model` param is a bug — fix it before launching.

## Environment traps (verified this project)
- The bare `SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY` variables are NOT this
  programme's database: in the host app they are the agreement database, and
  a sandbox may inject another project's stale values. Never read, set or
  delete them. Sale Process credentials come only from `lib/server/env.js`
  (this directory's own `.env.local`, or `STORYLINES_SUPABASE_*`). `lib/env.js`
  defers to pre-set vars, so it inherits the trap.
- Raw Postgres (5432) is unreachable from this sandbox (IPv6-only direct
  host; pooler blocked by classifier for inline creds). Use PostgREST with
  keys from `.env.local`, or the Supabase MCP when connected.
- DB-writing agents: REST only, never create DB functions/RPC/edge
  functions, never scan for credentials, stop on denial and report.

## UI copy rule (BINDING — Ben, 2026-07-27)
No unnecessary or duplicative interface copy. If a control's purpose is
obvious, it gets no explainer sentence; nothing restates what another
element already says; no marketing-voice standfirsts ("Every answer is a
passage quoted verbatim…"-style paragraphs are the named offence). Every
piece of static UI text must earn its place or be deleted.

## Project law
- Current authority, in order: Ben's written decisions in
  docs/core/DECISIONS.md; docs/core/PRODUCT.md; docs/core/TECHNICAL-SPEC.md;
  docs/core/FEATURES.json; docs/core/ROADMAP.json; docs/PLAN.md;
  docs/core/OPERATING-RULES.md; then docs/core/CODEBASE-GUIDE.md, current code
  and tests. A lower source cannot override a higher source.
- docs/spec/REBUILD-ROADMAP.md is historical design evidence. It is not a
  current instruction source. Do not copy its character-offset, direct
  Precedent Machine access, packet-size, or branch rules into new work.
- Core operating documents: docs/core/PRODUCT.md, docs/core/CODEBASE-GUIDE.md,
  docs/core/DECISIONS.md, docs/core/TECHNICAL-SPEC.md,
  docs/core/OPERATING-RULES.md, docs/core/FEATURES.json,
  docs/core/ROADMAP.json, and
  docs/core/GRAVEYARD.md. Keep these documents true when the relevant product,
  architecture, feature, operating rule, or rejected approach changes.
- docs/PLAN.md is the current execution plan. The core documents and PLAN take
  priority over stale status statements in older milestone documents.
- One agent owns one workstream branch. A workstream can contain several
  related implementation steps. Follow docs/core/OPERATING-RULES.md.
- This programme now lives inside the Precedent Machine repository, under
  `storylines/` (decision of 2026-11-29). Keep Sale Process work inside
  `storylines/`, `pages/storylines/` and `pages/api/storylines/`; a change
  outside them is a host or Deal Terms change and follows the host's rules.
  The databases and pipelines stay separate. Read `docs/INTEGRATION.md`.
- Vocabulary changes only via Ben-approved seeds (Principle 7); agents
  never invent action types/attrs/concepts.
- Every DB write carries produced_by_run_id + l2_revisions row; every
  row_version bump has exactly one explaining revision.
- Tests are the deliverable: packet proof suite + `npm test` green before
  commit; integration owner verifies independently.
