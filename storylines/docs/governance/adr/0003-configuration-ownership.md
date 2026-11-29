# ADR 0003: `.env.local.template` lists every variable; credentials have owners

Status: accepted for this governance branch, 2026-11-29.

## Context

Application code reads 69 distinct environment variables, mostly through an
injected `env` parameter that defaults to `process.env`. Five are set by the
platform. Of the other 64, the template listed 15. Forty-one `STORYLINES_*`
variables (feature gates, worker identity, pinned package paths and hashes,
two further Supabase credential pairs, reviewer credentials) and eight others
were documented nowhere. The session environment carries live
credentials for another project, so knowing exactly which files read which
credential matters.

## Options

1. A typed config module that all 69 reads go through. Touches about 60
   files, including authentication gates (`STORYLINES_SAVED_PREVIEW_ENABLED`
   is tested with different companion conditions in five files) and worker
   start-up validation. Too much behaviour risk for the value.
2. Document every variable in the existing template and enforce it, plus an
   owner list for credential variables. No runtime change.

Chosen: 2.

## Decision

`.env.local.template` lists every variable read in `lib/`, `pages/` or
`components/` (platform variables `NODE_ENV`, `VERCEL`, `VERCEL_ENV`,
`VERCEL_URL`, `PATH` excepted), each group naming its owner files.
`tests/config-ownership.test.js` fails when:

- code reads a variable the template does not list;
- the template lists a variable nothing reads (scripts included);
- a variable whose name looks like a credential (`KEY`, `SECRET`, `PASSWORD`,
  `CREDENTIAL`, `TOKEN`, `SUPABASE_URL`, `DB_URL`) is read outside its
  recorded owner files, or has no recorded owner;
- any `NEXT_PUBLIC_` variable is read.

## Consequences

Adding a variable needs a template line; reading a credential in a new file
needs an explicit owner change in the test. Consolidating the duplicated
feature-gate reads is left open because they are authorisation logic.
