# CORE-011 and CORE-012 executable plan, 2026-09-04

## Recommendation

Keep both features. Do not retire either one.

Reason: both features are already in the fixed proof product shape. They are named in [docs/core/FEATURES.json](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/core/FEATURES.json), and [docs/workstreams/W7.json](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/workstreams/W7.json) already says W7 must preserve citation export and saved or shareable query state as explicit product features.

The smallest safe execution shape is:

- keep W7-6 focused on route wiring and explicit proof states
- add one new W7 child for CORE-011 exports
- add one new W7 child for CORE-012 saved queries and authenticated share state

## Why H6 is real

H6 is correct.

Current live seams show partial behaviour only:

- [components/storylines/phrasebook/ExportPanel.jsx](/Users/bengoodchild/Documents/Claude/deal-storylines/components/storylines/phrasebook/ExportPanel.jsx) supports copy, share-link copy and print only
- [components/storylines/phrasebook/SavedQueries.jsx](/Users/bengoodchild/Documents/Claude/deal-storylines/components/storylines/phrasebook/SavedQueries.jsx) stores queries in browser `localStorage`
- no current W7 child owns server persistence, rename, authenticated sharing, release-drift handling, CSV, JSON or Word-clean export

That means CORE-011 and CORE-012 are not executable as now drafted.

## Feature decision

Add child tasks. Do not retire features.

Tradeoff: this adds two proof tasks now, but it removes a false-complete state later.

## Proposed W7 split

### Keep W7-6 as route wiring only

W7-6 should stay responsible for:

- `pages/query.js`
- phrasebook surface wiring
- trust and coverage display
- pre-run compiled-query review
- typed refusal rendering

W7-6 should stop being the only owner for CORE-011 and CORE-012 delivery.

### Add W7-7 for CORE-011

Title: Citation-bearing proof exports

Purpose: export released proof results in lawyer-safe formats without changing result meaning, citation ownership or release identity.

### Add W7-8 for CORE-012

Title: Saved proof queries and authenticated share state

Purpose: persist, reload, rename and share proof queries as query state only, with release drift handling and strict access control.

## Exact child design

### W7-7, citation-bearing proof exports

Purpose:

Implement the missing CORE-011 export behaviours for search, comparison and phrasebook results.

Dependencies:

- W3C, for read access enforcement
- W7-3, for stable result envelope and compiled query echo
- W7-4, for comparison result export
- W7-5, for entity-history result export
- W7-6, for route and UI integration

Files owned:

- `components/storylines/phrasebook/ExportPanel.jsx`
- `lib/storylines/citation-export.js`
- `lib/query-export/index.js`
- `lib/query-export/csv.js`
- `lib/query-export/json.js`
- `lib/query-export/docx-clean.js`
- `pages/api/query/export.js`
- `tests/query-export/citation-contract.test.js`
- `tests/query-export/csv.test.js`
- `tests/query-export/json.test.js`
- `tests/query-export/docx-clean.test.js`
- `tests/query-export/access-denial.test.js`
- `tests/ui/phrasebook/export.test.js`
- `tests/fixtures/query-export/**`
- `docs/workstreams/W7-7.json`

Read-only inputs:

- `docs/core/FEATURES.json`
- `docs/core/PRODUCT.md`
- `docs/core/TECHNICAL-SPEC.md`
- `lib/query-exec/**`
- `lib/server/phrasebook-data.js`
- `pages/query.js`
- released result envelopes from W7-3, W7-4 and W7-5

Acceptance behaviours:

- copy-with-citation preserves the same displayed values, exact citation block, release identity and module owner
- CSV export preserves full numeric precision and typed field meaning
- JSON export preserves the result envelope, compiled query, release stamp, coverage state and citations
- Word-clean export removes UI furniture but preserves lawyer-readable headings, values, citations and release identity
- export is refused when the caller cannot read the underlying result or tries to export a hidden result state

Security and privacy limits:

- no export may include raw source text outside the already visible cited spans or visible context
- no export may bypass result access checks
- no export may invent private metadata or internal-only predicates

Day estimate:

2-3 days

### W7-8, saved proof queries and authenticated share state

Purpose:

Implement the missing CORE-012 persistence and sharing behaviours. Keep this as query state only. Do not couple it to alert delivery.

Dependencies:

- W3C, for authenticated ownership and route access
- W7-1, for sealed query and refusal contract
- W7-2, for compiled natural-language query state
- W7-3, for release pinning and drift detection
- W7-6, for query route integration

Files owned:

- `db/migrations/*_saved_queries.sql`
- `lib/query-saved/index.js`
- `lib/query-saved/share-state.js`
- `lib/query-saved/drift.js`
- `lib/query-saved/subject-projection.js`
- `pages/api/query/saved.js`
- `pages/api/query/share/[shareId].js`
- `components/storylines/phrasebook/SavedQueries.jsx`
- `tests/query-saved/persistence.test.js`
- `tests/query-saved/rename.test.js`
- `tests/query-saved/reload.test.js`
- `tests/query-saved/share-access.test.js`
- `tests/query-saved/release-drift.test.js`
- `tests/query-saved/subject-projection.test.js`
- `tests/ui/phrasebook/saved-queries.test.js`
- `tests/fixtures/query-saved/**`
- `docs/workstreams/W7-8.json`

Read-only inputs:

- `docs/core/FEATURES.json`
- `docs/core/PRODUCT.md`
- `docs/core/TECHNICAL-SPEC.md`
- `lib/query-ir/**`
- `lib/query-exec/**`
- `pages/query.js`
- W11 alert requirements in `OPS-003`

Acceptance behaviours:

- a signed-in user can save, rename, reload and delete a saved proof query
- a saved query restores the same compiled query or typed refusal path, not only the prose prompt
- a share link resolves to query state only, then reruns under the viewer's access rule
- a share link carries no embedded results, no private source text and no hidden predicates
- when the pinned release is no longer current, the UI shows explicit release drift before the user reruns
- the same saved query record can publish a narrow alert subject projection for W11 without handing W11 proof UI state or result payloads

Security and privacy limits:

- saved query records must store query state, labels, release pin and share token metadata only
- share links must require the same read permission as the normal query route
- share links must never expose stored result rows or source excerpts in the URL
- cross-account reads and writes must fail closed

Day estimate:

2-3 days

## Saved-query to W11 interface

Recommendation: define one narrow projection from W7-8 to W11.

Projection means a small derived record that another module can consume. Example: a saved query that asks for "all deals with go-shop and topping bid" can produce an alert subject record with:

- saved query id
- owner account id
- compiled query digest
- allowed trigger mode
- pinned release or drift policy
- active or inactive status

W11 should consume only that projection. W11 should not read proof UI preferences, prior result rows, copied exports or free-form notes.

This keeps proof search independent from public delivery.

## Suggested decomposition detail

### W7-7 outputs

- export service for copy, CSV, JSON and Word-clean formats
- one guarded export API route
- UI wiring from the existing export panel
- test receipts for format integrity and access denial

### W7-8 outputs

- saved-query schema and persistence helpers
- authenticated save, rename, reload, delete and share routes
- release-drift disclosure rules
- subject-projection contract for W11 alerts
- tests for access control, drift and exact query restoration

## Recommended acceptance command pattern

Use child-owned commands only.

Examples:

- `node --test tests/query-export/*.test.js tests/ui/phrasebook/export.test.js`
- `node --test tests/query-saved/*.test.js tests/ui/phrasebook/saved-queries.test.js`
- route-level smoke for `pages/api/query/export.js`, `pages/api/query/saved.js` and `pages/api/query/share/[shareId].js`

Avoid generic build proof. A build does not prove citation integrity, release drift disclosure or share-link access rules.

## Public behaviour boundaries

### In proof now

- copy-with-citation
- CSV metrics export
- JSON result export
- Word-clean export
- save, rename, reload and delete query state
- authenticated share links
- explicit release drift notice
- narrow saved-query subject projection for W11

### Not in scope here

- alert delivery itself, which belongs to W11
- public-scale alerts UI, which belongs to W11 and W12
- private drafting outputs from query results
- unauthenticated public sharing
- embedded static result snapshots in share URLs

## Risk notes

1. `pages/query.js` is still an old surface. New child briefs should treat it as the current proof route unless W7 later retires it by an explicit route migration task.
2. Current `SavedQueries.jsx` uses `localStorage`. That can remain as a temporary convenience cache, but server persistence must be the source of truth for CORE-012.
3. Current export panel can stay as the UI shell, but not as the whole CORE-011 implementation.

## Exact recommendation

Add W7-7 and W7-8. Keep CORE-011 and CORE-012.

Estimated added proof cost: 4-6 days total.

This is the smallest executable closure that makes the feature register true and gives W11 a clean saved-query subject seam without coupling proof UI to alert delivery.
