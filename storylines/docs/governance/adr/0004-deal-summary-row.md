# ADR 0004: One Deal Repo summary row, and contract checks on the committed export

Status: accepted for this governance branch, 2026-11-29.

## Context

The summary row for an exported deal object (Halcyon shape) was written three
times:

- `scripts/export-deal-objects.js` writes it into
  `public/deal-objects/index.json` (15 fields, `eventCount: d.events.length`);
- `pages/api/deal-objects.js` serves it to the cross-origin Precedent IQ
  frontend (same 15 fields, guarded `eventCount`);
- `lib/ui/deal-objects.js` gives it to the legacy Deal Repo page (13 fields:
  no `cvrs`, no `storylinesDealUrl`, `pmDealUrl || null`).

The committed artefacts (`exports/deal-objects.json`, 12 deals, and
`public/deal-objects/`) were never checked by `pnpm test`; the only validator
(`scripts/validate-deal-objects.js`) needs the live database.

## Options

1. Keep three copies, add a test that they agree. Leaves three edit points.
2. One function in `lib/export/deal-summary.js`, used by all three. The API and
   the static index already agree with it byte-for-byte; the legacy page gains
   `cvrs` and `storylinesDealUrl` in its props (it renders neither).
3. Move the committed-export reader out of `lib/ui`. `lib/ui/deal-objects.js`
   is named as an owned file by workstreams W3B and W3B-4, which plan its
   retirement, so moving it would make those briefs false.

Chosen: 2.

## Decision

`dealSummaryRow` in `lib/export/deal-summary.js` is the only definition; the
three callers import it. `tests/deal-object-artefacts.test.js` checks, without
regenerating anything:

- `exports/deal-objects.json` has `{generated_at, deals}`, unique UUID
  `deal_id`s, and every summary source field defined on every deal (an
  `undefined` would vanish from API JSON and break Next.js page props);
- `public/deal-objects/` holds exactly one file per deal plus `index.json`;
  each deal file equals its export entry; the index rows equal
  `deals.map(dealSummaryRow)`;
- the legacy page's rows equal the same mapping;
- no other source file defines a row (`targetTicker: x.targetTicker`), and the
  API route uses `dealSummaryRow`.

Behavioural baseline: on the committed data, the old legacy-page rows'
13 fields are value-identical to the new rows; the API and index rows are
unchanged.

## Consequences

A change to the summary contract is one edit, and committed artefacts that
drift from each other fail CI. `lib/ui` now depends on `lib/export` while
`lib/export/deal-object.js` still depends on `lib/ui` view-model helpers
(TASK-POOL open item 5).
