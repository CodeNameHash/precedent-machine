# Codebase guide

> **Routes moved, 2026-11-29.** This module is now served by the Precedent
> Machine app. Page files named below as `pages/...` are at
> `pages/storylines/...` in the repository root, and every route is under
> `/storylines` or `/api/storylines`. `docs/INTEGRATION.md` has the full
> old-to-new route table. Paths under `lib/`, `scripts/` and `tests/` are
> unchanged, relative to `storylines/`.
>
> **Also changed by that move.** Statements below that a route is reachable
> without authentication describe the standalone application as audited.
> Every route is now behind the host application's session gate, and the
> cron route refuses requests when `CRON_SECRET` is absent. The module's own
> per-route guards are unchanged. Commands written `pnpm ...` are now
> `npm run storylines:test` and `npm run build` from the repository root.

Snapshot prepared: 2026-09-04 at
`dd3405dc1365d5b51cdecc58289e1f5a6198a30c`. The machine-readable W0A
evidence derives its 28 non-wrapper routes from that source commit, records the
21 branch refs and 50 local recovery refs, and binds command output by digest in
`docs/reports/w0a-baseline-closeout.json`. The final attestation becomes valid
only when the evidence commit has a clean tree and contains W0A output paths
only after the audit commit.

This guide describes the code that exists. It does not claim that the product is
ready for the 50-deal internal proof.

Authority rule: this guide, the code and the tests are evidence of current
implementation only. They do not override the ordered programme and product
sources in `docs/core/OPERATING-RULES.md`. If code and a lower-authority status
document disagree, use the code to identify the present implementation, then
repair the lower-authority document. Do not use code or tests to override
`docs/core/DECISIONS.md`, `docs/core/PRODUCT.md`,
`docs/core/TECHNICAL-SPEC.md`, `docs/core/FEATURES.json`,
`docs/core/ROADMAP.json`, `docs/PLAN.md`, or `docs/core/OPERATING-RULES.md`.

## Current health

The durable repository is `/Users/bengoodchild/Documents/Claude/deal-storylines`.
The prior Trash repository remains read-only recovery evidence.

Git recovery findings:

- `origin/claude/reengineer-ground-up-fvp47j` at `4ee4dcb` is 81 commits ahead
  of `origin/main` and contains it. It is the present audit baseline.
- `origin/metsera-ingest`, `origin/ui-background-link`, `origin/wp6-ui`,
  `origin/wp8-canon`, and `trash-recovery/wp0-scaffold` are patch-equivalent to
  changes already in the baseline.
- the old `wp6-redesign` and `wp6-polish` work was integrated through later PR
  commits `25c7cfc` and `726583c`. Do not merge the old branches.
- `trash-recovery/v2-resolvers` at `292452b` is not safe to merge into the later
  v5 line. Its positions and posturing work was substantially replaced by
  `82db4bf` and later v5 commits. Recover any missing idea through a new scoped
  workstream and current contracts.
- all 50 otherwise unreachable Trash commits are addressable under local
  `refs/archive/trash-unreachable/*` in the durable clone. Those local refs are
  not durable archive proof until approved remote refs or a verified Git bundle
  can restore the same exact object set without this clone or the Trash repo.
- an independent object-graph check found no Trash commit missing from the
  durable repository. The selected baseline is 81 commits ahead of the Trash
  main branch; the Trash main branch is zero commits ahead.
- the Trash Deal Storylines working tree is clean. The Precedent Machine items
  in Trash are orphaned worktree directories whose Git metadata paths no
  longer exist. They cannot support an equivalent worktree audit.

The 2026-09-03 audit session reported these checks with injected Supabase
variables removed. W0A must record the exact audited commit, command, exit code
and output digest before they count as closeout evidence:

```text
CI=true pnpm test
1257 tests: 1256 pass, 1 skip, 0 fail

pnpm typecheck
pass

pnpm build
pass, with React hook warnings in DealIndex.js and a dynamic require warning in
phrasebook-data.js
```

The repository has a real v5-shaped Sale Process product. It is transitional.
Its serving layer uses much of the v5 model, but authoring and correction still
depend on legacy paths.

## Product routes

### Current Storylines routes

- `pages/storylines/index.js`: phrasebook and deal entry surface.
- `pages/storylines/deals/index.js`: deal library, columns and market statistics.
- `pages/storylines/deals/[dealId].js`: live deal page with chronology, actions,
  advisers and citations.
- `pages/storylines/trust.js`: trust report.

### Legacy or static routes still present

- `pages/index.js`, `pages/canon.js`, `pages/deals/[dealId].js`,
  `pages/deals/[dealId]/background.js` and `pages/draft-background.js` are
  legacy private product pages. W3C must guard or retire each route before
  internal proof. This work does not belong to the post-proof W6F filing
  intake.
- `pages/api/deal-objects.js` serves `exports/deal-objects.json` with open CORS.
- `/canon`, `/query`, `/draft-background`, `/review-chronology`, and
  `/classic/[dealId]` expose earlier tools and demonstrations.
- `pages/api/draft-background-export.js` exports the earlier draft-background
  output. `pages/api/review-docx.js` exports the earlier chronology-review
  output. These are delivery paths for future drafting and review features,
  not separate proof features.
- `pages/api/draft-background.js` accepts chronology text for drafting.
- `pages/api/event-history.js` reads superseded event history.
- `pages/api/review-chronology.js` accepts chronology review input and can call
  the model path.
- `pages/api/review-docx.js` and `pages/api/draft-background-export.js` accept
  user-supplied output text and return Word documents.
- `pages/api/storylines/span-context.js` reads filing evidence with the server
  service credential.
- `pages/api/trust/report.js` reads trust and coverage data.
- `pages/admin/prototype/deal-workflows.js` is a development-only
  server-rendered admin page. `pages/api/admin/programme-brief.js`,
  `pages/api/admin/programme-features.js` and
  `pages/api/admin/programme-proposal.js` are development-only API routes. All
  four have a production-disable rule. The three APIs also have loopback and
  exact same-origin gates.
- `pages/admin/programme.js` is different. It is disabled in production, but it
  remains reachable in preview as a read-only admin page with no user guard. It
  does not have the loopback and exact same-origin gate that protects the three
  admin APIs. W0A must record it as a private-route finding, not as a closed
  development-only surface.

The route family must be named when someone says that a feature “exists”. The
live Storylines pages and static deal-object pages are different products today.

## Current data path

1. `lib/ingest.js` fetches an EDGAR filing. It follows an application-level
   no-update convention for filing-version rows and stores raw HTML, normalised
   text, and classified Background paragraphs. The database does not enforce
   append-only filing versions.
2. `lib/extract/extractor.js` extracts legacy `events` and related actor rows.
3. `lib/mapping/map-corpus.js` maps the legacy corpus into v5 `actions`, lineage,
   and revisions.
4. `lib/publish/index.js` produces L3 serving records such as phrase index,
   aggregate statistics, coverage, and deal summaries.
5. `lib/query-exec` serves published query results. The live deal page also
   reads L2 records through `lib/server/deal-page-data.js`.

The target path is native v5 authoring. The current legacy-to-v5 mapping bridge
is not the final architecture.

## Evidence and positions

The current system freezes normalised text by filing version and recomputes
positions from the stored text instead of trusting model positions. Published
phrase results compare stored span hashes and can identify stale evidence.

Positions are JavaScript character offsets. `lib/normalize.js`, ingest,
extraction, correction, serving, migrations, and tests use `char_start` and
`char_end`. The product decision is UTF-8 byte offsets into admitted document
bytes. This conversion is a cross-cutting migration, not a field rename.

The current EDGAR intake has rate limiting and a no-update application
convention. It looks up an existing version by global `content_hash`, while the
database makes that hash globally unique. Identical bytes filed under another
accession can therefore reuse the earlier filing identity. The current intake
also does not enforce append-only filing-version rows or implement the required
fetch receipt, SEC source admission proof and canonical-text verification
chain.

## Identity, revisions and corrections

The v5 migrations define lineage keys, `l2_revisions`, `row_version`,
`produced_by_run_id`, releases, and edit overlays.

The live implementation is incomplete:

- `lib/resolve/persist.js` can delete same-version rows, supersede earlier rows,
  and mint IDs with `randomUUID()`.
- `lib/feedback/corrections.js` corrects legacy events through supersession.
- no product write path uses `edit_overlays`;
- the deal-page edit control states that saving is not implemented.

The 50-deal proof requires stable occurrence identity, append-only revisions,
and corrections that survive re-extraction.

## Query and publishing

The repository includes:

- typed Query IR in `lib/query-ir`;
- deterministic natural-language compilation in `lib/query-nl`;
- typed execution in `lib/query-exec`;
- L3 publishing, coverage and trust reports in `lib/publish` and `lib/trust`;
- phrase, concept, sequence, filter, aggregate and deal-view paths.
- current user-facing trust reporting, citation-bearing phrasebook export and
  saved-query components. Their existence does not prove the internal-proof
  routes, release binding or access rules are complete.

The deterministic natural-language tests perform no file or network I/O. The
test suite does not contain full API-route integration coverage.

The full-suite run with credentials removed did not show a network call, but the
test harness does not actively deny network access. Zero-network CI is not yet
certified.

## Scaling risk

`lib/server/library-data.js` loads all live actions, all action participants and
adviser actors for deal columns on each request. It then runs aggregate queries
sequentially. `lib/server/rest-client.js` pages full result sets into memory.
The phrasebook entry page also requests the corpus-wide column load.

This conflicts with the v5 rule that request-time work must not grow with the
whole corpus. Replace it with published projections or bounded server queries
before corpus expansion.

## Security risk

These write surfaces have no user authentication:

- `pages/api/corrections.js`;
- `pages/api/storyline-feedback.js`.

`pages/api/cron/retry-pm-misses.js` accepts unauthenticated requests when
`CRON_SECRET` is absent. It also has no allowed-method check. W3C must make the
secret fail closed and restrict the route to its intended method. This current
route hardening does not belong to the post-proof W6F filing intake. API route
integration tests do not currently prove the required denial behaviour.

The baseline also has unauthenticated private or potentially private routes:

- the legacy product pages `/`, `/canon`, `/deals/[dealId]`,
  `/deals/[dealId]/background` and `/draft-background` need an explicit W3C
  guard-or-retire result;
- `pages/api/draft-background.js` and
  `pages/api/draft-background-export.js` accept drafting content;
- `pages/api/review-chronology.js` and `pages/api/review-docx.js` accept review
  content;
- `pages/api/event-history.js`, `pages/api/storylines/span-context.js` and
  `pages/api/trust/report.js` reach service-role data without a user guard;
- `pages/api/deal-objects.js` exposes the committed corpus with wildcard CORS.

W3C owns the route fixes. W0A owns the source-derived inventory that proves
every API route and every client-rendered or server-rendered product page is
classified exactly once.
Each route row must state its authentication rule, allowed methods, CORS rule,
request-size limit, rate-limit rule, cache rule, data sensitivity,
bounded-serving result and service-role access. Development-only admin routes
need a proved production-disabled classification, not an implied exception.

W3C route ownership is exact:

- W3C-2 owns corrections, storyline feedback, the GET-only PM retry cron, the
  draft-background page and both draft-background APIs;
- W3C-3 owns the review and trust pages and APIs;
- W3C-4 owns the canonical deal and span-context routes, event history,
  deal-objects, query, classic deal, legacy index, canon, legacy deal and legacy
  deal-background routes;
- W3C-6 owns the Storylines library and phrasebook pages together with their
  bounded shared loader;
- W3C-7 verifies the exact non-admin route set and its behavioural proof paths.

The exact `pages/api/admin/**` namespace and the prototype route
`pages/admin/prototype/**` stay development-only and outside W3C route
ownership. `pages/admin/programme.js` is preview-visible, so W3C must treat it
as a private route until a later workstream proves a closed guard or retirement
result. Later W5B and W7 tasks that own a route file run after W3C. They must
preserve the sealed W3C guard seam and keep the applicable W3C behavioural
route test green.

Do not treat the present deployment as public-launch safe.

The command `pnpm audit --prod --json`, run on 2026-09-03, also reports
critical or high advisories against the installed Next.js 14.2.21 runtime and
transitive Nano ID, PostCSS and Undici packages. Some advisories are conditional
on application paths. W3D must upgrade the affected runtime or record tested
non-applicability. A package being installed is not by itself proof that the
application is vulnerable.

## Database and migrations

Migrations live in `migrations/`. The sequence contains legacy tables, v2
positions, and v5 registry, lineage, action, track, economics and serving
layers. Down migrations exist for the initial v5 sequence.

No agent may alter production data merely to prove a code path. A schema
workstream must include forward and rollback behaviour, fixture migration, and
an adversarial review before activation.

## Precedent Machine technology boundary

Pinned commit `99d9e952e039b2853320a5faafd1ee710945c41d` may inform design
learning about canonical bytes, content identity, SEC admission, source maps,
typed states, revision identity and recorded model responses. It is not a
producer-consumer contract and does not authorise a Deal Storylines dependency
on Precedent Machine code or internal fields.

Any future copying or adaptation requires an explicitly approved,
licence-cleared brief. That brief must name the exact source pin, complete a
byte-for-byte review and prove the consumer-owned copy independently. Until
then:

- implement Deal Storylines technology through consumer-owned contracts and
  tests;
- do not import or build against Precedent Machine runtime modules, internal
  fields, database state, CI output or credentials;
- consume Deal Terms only through released, content-addressed outputs.

Never modify the Precedent Machine repository.

Producer-consumer contract facts come only from `PROTOCOL.md`, `PINS.md` and
numbered answers on the Git coordination branch. Those records state that the V2 rule engine is being
replaced, the prior candidate was proved only on synthetic text, no released
package exists, and 31 of 50 sampled V1 items failed legal review. The first
real ten-agreement run is issue-only and review-only. Typed extraction follows
in a later phase.

The producer will supply one schema for one, five and 50-deal packages. The
first one-deal and five-deal packages are wiring inputs, not user-facing release
evidence. A-0007 corrected an earlier description: 40 transactions is a future
certification target, not a fixed corpus. Ten transactions are fixed. No
candidate list or owner exists for the other 30. The shared proof counts 50
unique transaction IDs. An amendment or restatement is an additional document
under the same transaction, never another transaction. Dates after the first
real run remain unknown. Do not use any other Precedent Machine file or field
as a consumer fact.

A-0007 supplied package contract draft 3 at schema version 1.2.0, a corpus
manifest input contract, a machine-readable schema, an offline verifier and a
synthetic one-deal package. The supplied verifier passes 566 checks. Draft 3
implements transaction identity, typed fact states, full source units,
limitations, release lineage, transaction cardinality and the immutable
selection/admission split. A-0008 supplied ten producer selection rows. Those
rows are not admission receipts or shared-50 approval, amendment_status remains
NOT_EXAMINED, and Deal Storylines still must fill target_cik,
transaction_anchor and ordinal.

## Known documentation drift

`docs/M1-GATE.md` and older work-package documents record valid history, but
some status statements are stale. For example, later commits added capabilities
that the M1 document calls unbuilt. Use the core documents and current code for
present state. Keep historical documents as evidence of earlier gates.

## Preserved branch audit

The selected baseline is `origin/claude/reengineer-ground-up-fvp47j` at
`4ee4dcb`. It is the only known branch that contains the later phrasebook,
query, publisher, trust, UI, review, and process-intelligence work.

Preserved branch decisions:

- patch-equivalent and already represented in the selected baseline:
  `origin/metsera-ingest`, `origin/ui-background-link`, `origin/wp6-ui`,
  `origin/wp8-canon`, and `trash-recovery/wp0-scaffold`;
- `origin/wp6-polish` at `4e11369`: superseded. It changed
  `components/ProcessChart.js`, `lib/ui/deal-view.js`,
  `pages/deals/[dealId].js`, `styles/globals.css`, and tests. The selected
  baseline contains a later deal page, later chart work, later phrasebook
  entry, and later review rounds on top of the same surface area.
- `origin/wp6-redesign` at `0b6f1a1`: superseded. It added a prior UI redesign,
  overview SQL, and test coverage on files later replaced in the selected
  baseline. Recover ideas from it only if the present UI audit identifies a
  missing behaviour, not by merge.
- `trash-recovery/v2-resolvers` at `292452b`: recover later as a scoped new
  workstream, not a cherry-pick. It added substantive resolver, schema, and
  persistence ideas for positions, postures, recap links, and
  `background_statement`, but it depends on older migrations and write-path
  semantics that conflict with the later v5 lineage model.
- the preserved draft-background commits `b82d7f1`, `d9e1133` and `f0827f2`
  are not lost. Their product behaviour is carried forward by feature
  `FUT-003` (chronology-to-Background drafting) and `FUT-018`
  (phrasebook-to-draft handoff). Their old schema and routes are not a current
  implementation contract.
- the preserved chronology-review commits `0be1814`, `2b77d39` and `e4b846a`
  are not lost. Their product behaviour is carried forward by feature
  `FUT-017` (chronology review and comparator analysis). W3B also keeps
  regression coverage for the existing reviewer while native Sale Process
  authoring replaces its old data path.

Unsafe recovery rule:

- do not merge or cherry-pick preserved schema, resolver, or persistence work
  into the selected baseline without a fresh module contract, migration plan,
  and adversarial review;
- treat useful retired behaviour as a new scoped workstream with new tests and
  current core-document updates.

## First technical workstreams

The baseline audit supports these first workstreams. Their order belongs in
`docs/PLAN.md`.

- source admission and UTF-8 byte positions;
- native v5 identity, authoring, correction and replay;
- authenticated API boundary and route-level security tests;
- production dependency upgrade and advisory disposition;
- bounded or precomputed deal-library serving;
- shared deal and document release contract with Deal Terms;
- 50-deal intake and quality-gate automation;
- core product shell and module availability contract.
