# Integrated plan adversarial audit

Date: 2026-09-04

Audit verdict: **FAIL. Do not lock the plan.**

This audit tests whether the programme can report completion while the required
product is incomplete. It covers the current core documents, development plan,
roadmap and feature registers, schemas, every workstream brief, the W1 approval
package, the programme validator, the local programme admin page and the current
code seams.

A digest is a SHA-256 value that identifies exact file bytes. A gate is a rule
that must pass before later work can start or close. A terminal outcome is a
recorded end state for a unit of work. A terminal processing outcome is not
necessarily a release-ready outcome.

## Current repair state

- **Fixed:** AI replay drift validation. Equal replay hashes can pass. Different
  hashes must produce a failed evaluation with `replay_drift`. AI evidence cannot
  satisfy Ben approval.
- **Fixed:** ROADMAP and workstream-brief parity for `start_after`,
  `completion_requires` and `decision_requires`. All current briefs now contain
  `decision_requires`, and the validator compares the sets.
- **In progress:** W8 is now designed as four sequential children. W8-4 owns the
  proposed final approval-candidate artefact. The programme approval validator
  still points at the W8-1 workflow file, so the final candidate-binding repair
  is not complete.
- **In progress:** W10 exact-50 validation now requires 50 unique deal IDs,
  cross-file selection and ledger equality, ready per-deal module coverage and
  safe referenced files. W10 four-child decomposition and final integrated
  approval flow are not yet in ROADMAP.
- **In progress:** W9 generated-tranche decomposition is being designed. Current
  ROADMAP still has W9 as one executable leaf with no generated-child completion
  contract.

All other findings below remain open.

## Critical findings

### C1. W13 can complete with one deal and total processing failure

Status: **Open**

Evidence:

- `docs/core/ROADMAP.json` lists `accepted`, `review_rejected`, `rule_excluded`
  and `typed_failure` as terminal W13 outcomes.
- `validateGeneratedChildrenCompletion()` in
  `scripts/validate-programme-registers.js` reads the plan's own
  `frozen_universe_member_ids`. It does not compare that set with
  `db/crosswalk/public-corpus-selection.json` or another governed source file.
- A plan can declare one member and one tranche. The current exact-once checks
  then prove only that the one-member plan agrees with itself.
- A tranche result contains one tranche-level outcome and an echoed member list.
  It has no result per deal, module readiness, evidence receipt or release
  receipt.
- `assertPinnedExternalRelease()` checks that DA-RP has status `complete` and
  that the supplied digest has valid syntax. It does not compare the digest with
  a producer delivery receipt.
- W14 has no machine rule that rejects an included transaction left in
  `typed_failure`, `review_rejected` or `rule_excluded`.
- Existing W13 tests cover missing or duplicate tranches, repair-pending state,
  stale plan digests, result coverage and symlink escape. They do not cover a
  source-universe subset, all-failure completion or a false producer pin.

Effect:

Public launch can pass after one failed tranche. The plan treats completed
processing as release-quality coverage.

Exact repair:

1. Add `universe_source_path`, `universe_source_digest`,
   `inclusion_rule_version`, included IDs and excluded IDs with reasons to the
   W13 plan.
2. Read the governed source file, recompute its digest and require exact set
   equality with the frozen plan.
3. Add one `member_result` per planned transaction. Require outcome, module
   readiness, release identity and evidence receipt digests.
4. Treat `typed_failure`, `review_rejected` and `rule_excluded` as terminal
   processing outcomes only.
5. Require every included transaction to be `accepted` before W13 or W14 can
   pass.
6. Bind DA-RP to a real content-addressed producer delivery receipt.
7. Add negative tests for a one-deal subset of a larger source universe, all
   `typed_failure`, missing member evidence, stale source digest, omitted
   exclusion and false DA-RP digest.

### C2. W8 approval can bind a stale pre-run case plan

Status: **Repair in progress**

Evidence:

- W8 now has W8-1 through W8-4 in `docs/core/ROADMAP.json`.
- W8-1 owns `docs/reports/five-deal-gate-workflows.json` before the measured run.
- W8-2 owns readiness, measurement, forecast and run evidence.
- W8-3 owns adversarial findings, AI evidence and closeout.
- W8-4 now specifies
  `docs/reports/five-deal-gate-approval-candidate.json`, which is the correct
  final candidate concept.
- `approvalGateConfigs` in `scripts/validate-programme-registers.js` still uses
  `docs/reports/five-deal-gate-workflows.json` as the W8 candidate path.
- The active W8 candidate identity therefore does not bind W8-2 or W8-3 output
  bytes.

Effect:

Ben approval can refer to a pre-run case matrix while the measured run,
readiness result or adversarial closeout has changed.

Exact repair:

1. Point the W8 approval configuration at the W8-4 approval-candidate file.
2. Require that candidate to contain recomputed digests for the W8-1 workflow
   and demonstration artefacts, all W8-2 outputs and all W8-3 closeout outputs.
3. Bind the exact demonstrated build, data and module releases.
4. Require the W8-3 closeout result to be `pass`.
5. Add negative tests for stale W8-2 evidence, stale W8-3 evidence, a failed
   closeout and a build that differs from the demonstrated build.

### C3. W10 exact-50 release truth is not yet fully integrated

Status: **Repair in progress**

Evidence:

- The active validator now requires exactly 50 unique deal IDs.
- It now compares the candidate with referenced selection and ledger sets,
  recomputes referenced bytes, rejects unsafe paths and requires ready per-deal
  module coverage.
- Tests now reject 49 deals, 51 deals, duplicate IDs, selection or ledger set
  mismatch, stale referenced bytes, missing module coverage and symlink escape.
- W10 remains a single staged workstream in `docs/core/ROADMAP.json`.
- Four W10 child briefs have been drafted, but they are not yet integrated into
  ROADMAP and PLAN.

Effect:

The core exact-50 validator repair exists, but the final executable ownership,
approval-candidate assembly and closeout sequence are not yet the programme
contract. Locking now would freeze a mixed state.

Exact repair:

1. Integrate W10-1 through W10-4 into ROADMAP and PLAN.
2. Keep candidate freeze, smoke proof, adversarial closeout and Ben approval in
   separate sequential children.
3. Make the W10 approval candidate bind the W6A selection, W9 completion
   evidence, exact 50 deal IDs, code and data identities, module readiness,
   Deal Terms package identities and all required surface cases.
4. Require final closeout to reject pending approval, any non-ready required
   module and any open critical or high finding.
5. Re-run the exact-50 negative tests after the child migration.

### C4. W9 can be marked complete after a partial fixed-50 run

Status: **Generated-tranche repair in progress**

Evidence:

- Current ROADMAP defines W9 as one measured executable leaf with no children
  and no `generated_children` contract.
- `docs/workstreams/W9.json` requires exactly 50 reconciled deal identities,
  per-module readiness, review closure and measured outputs.
- The programme validator has no W9-specific completion rule. A status edit to
  `complete` does not require the W9 ledgers or prove exact 50 coverage.
- W9's proposed test and runner would be authored by the same broad task that
  produces the result.

Effect:

One partial batch or one hand-written closeout can satisfy roadmap lifecycle
without proving that all 50 deals reached the required release-ready state.

Exact repair:

1. Decompose W9 into frozen run plan, repeatable generated tranches, review and
   repair closure, and exact-50 reconciliation.
2. Bind the frozen W9 universe to the approved W6A selection digest and DA-R50
   delivery receipt.
3. Require one result per deal with per-module readiness and review state.
4. Permit processing failure states to remain recorded, but do not let a
   non-ready required module satisfy W9 completion.
5. Require exact-once 50-deal coverage, zero unresolved required review items
   and a completion reducer owned by a separate child.
6. Add negative tests for 49 deals, duplicate deals, a substituted deal, a
   non-ready module, pending review, stale selection digest and stale DA-R50
   package identity.

### C5. The auth plan leaves deployed private routes outside its guard inventory

Status: **Open**

Evidence:

- `docs/workstreams/W3C-2.json` covers corrections, storyline feedback and the
  retry cron.
- `docs/workstreams/W3C-3.json` covers review and trust routes.
- `docs/workstreams/W3C-4.json` covers the canonical deal route and span-context
  route.
- These current routes remain outside that inventory:
  - `pages/api/draft-background.js`
  - `pages/api/draft-background-export.js`
  - `pages/api/event-history.js`
  - `pages/api/deal-objects.js`
  - `pages/query.js`
  - `pages/classic/[dealId].js`
- `pages/api/deal-objects.js` sends `Access-Control-Allow-Origin: *`.
- `lib/db.js` creates a Supabase client with a service-role key. A service-role
  request bypasses database row-level security.
- `docs/core/TECHNICAL-SPEC.md` requires every private read, mutation, review,
  correction, administration and scheduled route to fail closed.

Effect:

W3C and W8 can pass their named tests while private corpus data and drafting
operations remain callable.

Exact repair:

1. Create a complete route inventory with an explicit public allowlist.
2. Add a static test that fails when any API or server-rendered private route
   lacks the shared guard or an explicit production-disable rule.
3. Guard or disable every route listed above before W8.
4. Add W3C dependencies to W7-5, W7-6 and each later route-owning task.
5. For public accounts, use account-scoped access and row-level security. Add
   two-user cross-account denial tests.

## High findings

### H1. Programme groups own mandatory work that no executable child owns

Status: **Open**

`docs/core/OPERATING-RULES.md` says a parent brief is context only. It cannot
authorise implementation.

Parent-only required paths include:

- W3A: `scripts/edgar-fetch.js` and `tests/network-denial.test.js`.
- W3D: `docs/reports/w3d-runtime-security-baseline.json` and
  `scripts/w3d-verify-runtime-security-baseline.js`.
- W3B: `lib/resolve-deal.js`, `scripts/resolve-deal.js` and native publication
  tests.
- W5A: `components/product/deal/DealShell.jsx`, its CSS, the canonical route and
  integration tests.

The W3A network-denial file and W3D baseline files do not currently exist.

Effect:

All child branches can complete while the parent result remains absent.

Exact repair:

Move each required path and output to one child, or add one final integration
child for each affected group. Add a validator rule that every parent required
output and non-context runtime path has one executable owner.

### H2. W3B's schedule hides its W6A and W6H critical path

Status: **Open**

Evidence:

- W3B-8 requires W6H.
- W3B-3 starts after W3B-8.
- W6H requires W6A and W3A.
- The W3B parent and PLAN show only W3A as a completion dependency.

Effect:

Lifecycle validation prevents false completion, but the top-level forecast and
admin critical path are too short.

Exact repair:

Add W6H to the W3B parent and PLAN completion dependencies. Show the resulting
W6A path and recalculate the M1 forecast.

### H3. W5B-9 and W5B-10 claim released W7 services without depending on W7

Status: **Open**

Evidence:

- W5B-9 says Deal Terms search and comparison consume released W7 query seams.
- W5B-10 says Sale Process precedent situations and exact wording comparison
  consume released W7 seams.
- Neither task nor the W5B parent requires W7.

Effect:

An agent can replace an absent released service with a fixture and still pass
its route test.

Exact repair:

Add W7 as a completion dependency for W5B-9, W5B-10 and W5B. This creates no
cycle.

### H4. W7 entity history omits required Sale Process and Management relations

Status: **Open**

Evidence:

- CORE-005 requires company, adviser, firm, lawyer, director and officer
  history.
- W7-5 consumes relations from W6C and W6E only.
- It does not consume W3B Sale Process party relations or W6D management,
  director, officer and interests relations.

Effect:

The entity-history feature can pass with incomplete deal and role sets.

Exact repair:

Make W7-5 consume released W3B, W6C, W6D and W6E relations. Add the dependencies
and duplicate-provenance fixtures.

### H5. Closing-condition and conflict ownership contradict approved scope

Status: **Open**

Closing tracker evidence:

- PRODUCT and DECISIONS say general closing conditions stay in Deal Terms.
- W6B and W6B-3 still include “other approved material conditions”.
- W6B places a tender minimum condition in local closing-condition output.

Conflict evidence:

- CORE-006 says Sale Process owns conflict occurrences.
- ST-007 assigns conflict disclosures to W3B.
- W6E-4 independently extracts conflict markers and has no W3B dependency.

Effect:

Deal Terms and Sale Process facts can be duplicated or reclassified by local
modules.

Exact repair:

1. Limit W6B to the named observable filing, vote or tender, HSR and named
   regulator milestones.
2. Remove generic conditions and tender minimum-condition satisfaction.
3. Make W6E consume the released ST-007 attention state.
4. Keep W6E ownership only for controller and special-committee structural
   facts.

### H6. CORE-011 and CORE-012 have no sufficient executable implementation plan

Status: **Open**

Evidence:

- CORE-011 requires copy-with-citation, CSV, JSON and Word-clean exports with
  access refusal.
- CORE-012 requires save, rename, reload, share, release-drift handling and
  access control.
- W7-6 only says to preserve existing export and saved-query components.
- `components/storylines/phrasebook/ExportPanel.jsx` supports copy and link
  only.
- `components/storylines/phrasebook/SavedQueries.jsx` uses browser
  `localStorage`. It has no rename, authenticated sharing or server persistence.
- No W7 child owns the persistence or access-control seam.

Effect:

Internal proof can be called feature-complete while registered proof features
are absent.

Exact repair:

Either retire these features before lock or add branch-sized W7 children for
export formats and authenticated saved-query persistence.

### H7. W11 omits saved-query alerts and is too broad for one task

Status: **Open**

Evidence:

- OPS-003 requires alerts for an approved saved-query subject.
- PRODUCT requires user-selected subjects.
- W11 implements new-deal, new-filing and status-change alerts only.
- Its owned files contain no database migration or rollback migration.
- It combines accounts, sessions, roles, subscriptions, delivery, monitoring,
  retry and rollback in one 6-10 day task.
- Current server database access uses a service-role client.

Effect:

The public feature set is incomplete, and durable cross-account isolation is
not proved.

Exact repair:

Split W11 into account/session and row-level security, subscription and
saved-query subjects, durable delivery and idempotency, operations and rollback,
and combined security proof. Own migrations. Add CSRF, session, rate-limit and
cross-account tests.

### H8. Plan lock permits fixed proof features to remain proposed

Status: **Open**

Current proof features with `status: proposed` include CORE-010, CORE-011,
CORE-012, OPS-001 and OPS-004.

`validatePlanLock()` checks M0 tasks, M0 decisions and checked briefs. It does
not receive FEATURES or require proof feature approval.

Effect:

The plan can lock while auth, runtime dependency security, trust, exports or
saved queries can still leave proof scope.

Exact repair:

At lock, require every proof-horizon feature to be `approved` or `retired`.
Bind the feature-register digest and status set into W1 approval.

### H9. External Deal Terms completion has no machine-readable delivery receipt

Status: **Open**

Evidence:

- External ROADMAP rows have only status, date and prose `external_ref`.
- DA-C3 and DA-A0008 are complete without a receipt path or content digest.
- W13 trusts DA-RP ROADMAP status when it validates the supplied release pin.

Effect:

A manual status edit can satisfy a producer release dependency.

Exact repair:

Add milestone-class delivery metadata: delivered date, receipt path, package or
release ID and digest. Validate the receipt and its exact bytes. Keep A-0008
informational only.

### H10. Public release quality thresholds are not fixed before measurement

Status: **Open**

Evidence:

- W12 records throughput, failure rate, review demand, latency and alert load.
- W14 refers to “governed public thresholds”.
- No decision or machine-readable contract defines those public thresholds.

Effect:

The release agent can select pass rules after it sees the W12 results.

Exact repair:

Add D-PUBLIC-QUALITY after W12 measurement and before W13 or W14 completion.
Define zero critical security or data failures, the accepted-deal rule, allowed
failure and review backlog, p95 latency, replay drift and alert-delivery rules.

### H11. W1 approval is not portable and does not verify its artefacts

Status: **Open**

Evidence:

- `docs/reports/w1-worked-examples.json` contains an absolute path under
  `/Users/bengoodchild/.codex/visualizations/`.
- `candidateIdFromPrototypeArtifacts()` hashes the recorded path and recorded
  digest. It does not read the artefact or recompute its digest.
- The recorded routes use mutable local ports.
- `authority_ref` points to `#open-decisions-not-approved`.
- The validator checks only the authority-reference string pattern.

Effect:

A changed, missing or machine-local prototype can retain a valid approval
identity.

Exact repair:

Copy the preview into a repository approval pack. Require safe relative regular
files, reject symlinks and recompute every artefact digest. Bind the demonstrated
commit or build. Require the authority reference to resolve to a stage-specific
W1 approval heading.

### H12. Approval identity and disposition language conflict in top-level authority

Status: **Open**

Evidence:

- TECHNICAL-SPEC first defines `candidate_id` as the digest of W1 artefact
  pairs.
- Its later candidate-bound approval section says candidate ID is the digest of
  canonical manifest bytes.
- DECISIONS gives W1 dispositions as `approved`,
  `approved_with_follow_up`, `rejected` and `pending`.
- DECISIONS gives W8 and W10 dispositions as `pass`, `defect`,
  `narrow_legal_question` and `pending`.
- APPROVAL-RECORD uses `ben_approved`, `ben_rejected`, `ben_needs_revision` and
  `ben_pending`.

Effect:

An agent cannot satisfy both the highest-priority decision text and the
implemented schema.

Exact repair:

Keep stage-specific candidate identity functions and define each one in
TECHNICAL-SPEC. Use the `ben_*` approval vocabulary throughout DECISIONS because
it cannot overlap with AI or test results.

### H13. W6A selects files but does not own an executable admission step

Status: **Open**

Evidence:

- W6A requires admitted-byte digests.
- W6A-3 owns manual filing selection and says it does not own W3A admission
  mechanics.
- W6A-4 reviews selection outcomes.
- W6A-5 assumes exact admitted identities.
- W3A is only a parent completion dependency.

Effect:

Downstream work can receive reviewed URLs and IDs without a canonical admission
receipt for the selected bytes.

Exact repair:

Add a W6A admission child after W6A-3 and W3A. It must admit each included
source, freeze bytes and write a receipt. W6A-4 must review those admitted
sources.

## Medium findings

### M1. The local admin page does not present full programme truth

Status: **Open**

Evidence:

- `pages/admin/programme.js` filters external workstreams from the visible task
  collection.
- It shows W13 contract paths and outcome vocabulary, but it does not load the
  tranche plan, tranche results or completion evidence.
- It permits direct editing of parent status although parent status is derived
  from children.
- Its schedule uses top-level day ranges. It does not show measured repair-stage
  duration as part of the forecast.

Exact repair:

Add a read-only external lane, derived parent status, validated W9 and W13
generated-work progress, open decision blockers and stage-aware timing. Add admin
tests for each state.

### M2. The Plan Lock milestone overstates corpus finality

Status: **Open**

PLAN says Plan Lock fixes the corpus. D-PROOF-CORPUS-50 depends on W6A-4 and is
an M1 decision.

Exact repair:

State that M0 fixes the corpus selection method, proposal and approval rule.
State that the exact 50 becomes fixed at M1 after W6A review and Ben approval.

### M3. Proof-corpus summary validation is incomplete

Status: **Open**

The proposal validator recomputes coverage tag counts but does not recompute
`source_state_counts` and every other derived summary map.

Exact repair:

Recompute every summary value from the 50 transaction rows and reject stale or
extra summary keys.

### M4. Proprietary temporary material has no retention boundary

Status: **Open**

`tmp/pdfs/metsera-tearsheet/` contains Deal Point Data material and lawyer names.
The directory is ignored by Git but is locally readable without a recorded
licence or retention rule.

Exact repair:

Remove the files after requirements extraction or move them to an
access-controlled private reference store. Do not copy raw pages into fixtures
or approval packs.

### M5. AI response fixtures are not byte-verified

Status: **Open**

AI replay drift handling is fixed. The programme validator still does not read
`response_fixture_path` and recompute the fixture digest before accepting an AI
evaluation record.

Exact repair:

Require a safe repository-relative regular file, reject symlinks and compare the
actual bytes with the recorded response or receipt digest.

### M6. W6A pilot estimates are not linked to ROADMAP by the central validator

Status: **Open**

The W6A-3P brief says the programme validator recomputes the pilot digest and
derived medians and maxima. The central programme validator has no W6A pilot
completion rule.

Exact repair:

When W6A-3P is complete, require the pilot receipt and recompute its ledger and
manifest digests, five-deal membership, timing values and formula-derived W6A-3,
W6A-4 and parent ranges.

## Dependency, ownership and decision audit

- No dependency cycle was found. The material dependency problem is hidden
  critical-path work, especially W3B through W6H and W6A.
- No unresolved literal parallel file-ownership collision was found under the
  current `start_after` graph. The exact and glob overlap validator passes.
- The parent-only ownership gaps in H1 remain. They are missing executable
  ownership, not parallel collisions.
- Earlier extra dependencies in W5A-7 and W5B-5, W5B-9 and W5B-10 were
  ordering-only drift. They changed branch order and forecast, but not product
  scope. Brief parity is now fixed.
- Earlier missing decision gates in W1, W3B, W6A, W6F, W11 and W13 were
  substantive because an agent prompt could omit a required Ben decision. Brief
  and ROADMAP decision parity is now fixed.
- The earlier W13 parent child-list mismatch was a representation difference.
  The W13-2 and W13-3 lifecycle mismatch was substantive. Mechanical parity is
  now fixed, but C1 remains.

## Open Ben decisions, not structural defects

These are correctly open. They do not excuse any structural finding above.

- W1 interface and workflow approval.
- D-QUALITY-ACCURACY.
- D-QUALITY-COMPLETENESS.
- D-QUALITY-REVIEW-QUEUE.
- D-QUALITY-QUERY.
- D-SALE-PROCESS-TAXONOMY.
- D-PROOF-CORPUS-50 after W6A-4.
- D-PUBLIC-ACCESS.
- D-PUBLIC-ALERTS.
- D-PUBLIC-INCLUSION.

A-0008 is correctly treated as an informational delivery of ten producer rows.
It is not source admission, exact-50 approval or Ben approval.

The remaining Modiv transaction anchor, ordinal, process filing and W6A
admission are mechanical W6A work. They are not a Ben legal decision.

## Confirmed sound programme boundaries

- Internal proof is the feature-complete 50-deal product. Public launch adds
  coverage and operating capacity.
- Automated SEC discovery, amendment classification, completeness and monitoring
  start after proof.
- Deal Terms remains an external Precedent Machine package.
- A-0007 is not treated as a 50-deal delivery.
- W6A uses a retained five-deal pilot before estimating the remaining manual
  work.
- Sale Process remains text-first and preserves disclosure order, concepts,
  situations, evidence, corrections and review.
- W2-8 preserves future NDA, CVR, voting agreement, guarantee, equity commitment
  letter, private-source and drafting seams.
- W13 path escape and symlink checks are sound.
- AI output cannot satisfy Ben approval.

## Commands and results observed

Current integrated snapshot:

- `node scripts/validate-programme-registers.js`
  - Passed.
  - Output: `{"workstreams":47,"features":46,"externalDependencies":1}`.
- `node --test tests/programme-registers.test.js`
  - Passed.
  - 79 tests, 79 passed, 0 failed.

Earlier full-suite snapshot before the latest programme-only repairs:

- `env -u SUPABASE_URL -u SUPABASE_ANON_KEY -u SUPABASE_SERVICE_ROLE_KEY -u DATABASE_URL CI=true pnpm test`
  - 1,309 tests, 1,308 passed, 1 skipped, 0 failed.
- `pnpm typecheck`
  - Passed.

Passing tests do not alter the FAIL verdict. The critical false-completion and
scope-enforcement cases above are not in the current test contract.

## Repair-to-re-audit checklist

- [ ] W13 binds the complete governed source universe and accepts only
  release-ready included transactions.
- [ ] W13 verifies a real DA-RP delivery receipt.
- [ ] W8 approval configuration points to the W8-4 final approval candidate.
- [ ] W8 candidate binds W8-1, W8-2 and W8-3 bytes and the demonstrated build.
- [ ] W10 four-child decomposition is integrated and exact-50 checks still pass.
- [ ] W9 generated-tranche plan, per-deal results and exact-50 reducer are
  integrated.
- [ ] Every deployed private route is guarded or production-disabled.
- [ ] Each parent-only required output has one executable child owner.
- [ ] W3B, W5B and W7 dependency truth matches the services each task consumes.
- [ ] W6B closing-condition scope and W6E conflict ownership match PRODUCT and
  DECISIONS.
- [ ] CORE-011 and CORE-012 are either retired or assigned complete executable
  work.
- [ ] W11 is decomposed and includes saved-query alerts, durable persistence and
  account isolation.
- [ ] Every proof feature is approved or retired before plan lock.
- [ ] External Deal Terms completion uses verified delivery receipts.
- [ ] Public quality thresholds are fixed before public-scale gate execution.
- [ ] W1 artefacts are repository-local and byte-verified.
- [ ] Approval identity and disposition vocabulary are consistent across
  DECISIONS, TECHNICAL-SPEC, schemas and validators.
- [ ] W6A contains an executable admission step for every selected source.
- [ ] Admin shows external dependencies, derived parent state, generated work
  and stage-aware timing accurately.
- [ ] Every current validation command and the full offline suite pass after all
  repairs.
- [ ] A fresh independent adversarial audit finds no critical or high item.

Plan lock remains prohibited until every critical and high item is closed and
the final re-audit passes.
