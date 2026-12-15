# ADR 0002: One JavaScript mirror of the legacy event vocabulary

Status: accepted for this governance branch, 2026-11-29.

## Context

The legacy event vocabulary lives in Postgres enums created by
`migrations/202607081930_wp1_schema.sql` and extended by four
`alter type event_type add value` statements. JavaScript held three copies:
`lib/extract/constants.js` (exactly the enums), `lib/ui/constants.js` (actor
roles identical, event types 39 of 43 and differently ordered) and
`components/CorrectEvent.js` (the same 39). The UI event list is interpolated
into the review-chronology prompt (`lib/review/parse.js`).

## Options

1. Point every copy at `lib/extract/constants.js`. For event types this adds
   four values to a prompt and to the correction form: a prompt and behaviour
   change that the operating rules reserve for the owner.
2. Unify where bytes are identical, pin the rest. Actor roles are identical in
   content and order, so the UI module can re-export the extract list with no
   observable change.
3. Leave all copies and only add a test.

Chosen: 2.

## Decision

- `lib/ui/constants.js` takes `ACTOR_ROLES` from `lib/extract/constants.js`.
  The serialised module exports are byte-identical before and after (SHA-256
  of the exported object and both lists compared on base and branch), so the
  review prompt is unchanged.
- `tests/vocabulary-single-source.test.js` rebuilds each enum from the applied
  migrations (create plus later add-value statements, both migration
  directories, down migrations excluded) and requires
  `lib/extract/constants.js` to match exactly; requires the UI actor-role list
  to be the same array object; and pins the exact four-value gap of both UI
  event-type copies, so any further drift fails.
- Aligning the event-type copies is TASK-POOL P1, pending the owner.

## Consequences

A new enum value now fails the test until `lib/extract/constants.js` has it.
`lib/ui` gains a dependency on `lib/extract` (recorded in the package
allowlist).
