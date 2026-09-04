# W11 production automation decomposition, 2026-09-04

## Purpose

This note closes adversarial finding H7 in [docs/reports/plan-adversarial-audit-2026-09-04.md](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/reports/plan-adversarial-audit-2026-09-04.md). H7 means the current W11 brief is too large for one coding task and does not fully cover public-launch alert scope.

Public launch means the first external release. It must support account-safe alerts for released proof outputs. It must not reimplement SEC discovery, filing classification, or proof extraction.

## Evidence used

- [docs/workstreams/W11.json](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/workstreams/W11.json)
- [docs/core/FEATURES.json](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/core/FEATURES.json), especially CORE-012, OPS-002, OPS-003, OPS-004
- [docs/core/PRODUCT.md](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/core/PRODUCT.md)
- [docs/core/TECHNICAL-SPEC.md](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/core/TECHNICAL-SPEC.md)
- [docs/workstreams/W6F-1.json](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/workstreams/W6F-1.json) through W6F-5
- [docs/workstreams/W6G-1.json](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/workstreams/W6G-1.json) through W6G-6
- [docs/workstreams/W6I-1.json](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/workstreams/W6I-1.json) through W6I-7
- [docs/workstreams/W3C.json](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/workstreams/W3C.json)
- [docs/workstreams/W3D.json](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/workstreams/W3D.json)

## Diagnosis

The current W11 brief mixes six different jobs:

1. account and session boundary
2. row-level data isolation
3. subscription and saved-query subject handling
4. delivery, retry, idempotency and audit trail
5. operations, monitoring and rollback
6. final public cutover proof

That is too broad for one simple agent. It also misses one required trigger type.

Required trigger type means a subject that a user picked from a saved query. PRODUCT says public alerts include user-selected subjects. OPS-003 says a saved-query subject must create one alert per matching subscription.

W11 must also own database change files. The current brief owns no migration files. That makes rollback and cross-account proof weak.

## Scope rule

Recommendation: keep SEC discovery and amendment logic in W6F, W6G and W6I. W11 must consume their released outputs.

Reason: CORE-008 and CORE-009 already assign filing discovery, amendment handling, completeness and live updates to W6F, W6G and W6I. W11 should prove production automation around those outputs, not duplicate those engines.

## Recommended W11 child split

Use six executable child tasks. Keep the parent non-executable.

### W11-1, public accounts, sessions and row-level security

Purpose: create the public account boundary for launch. Prove that one account cannot read or mutate another account's subscriptions, saved alert subjects, delivery history or account settings.

Depends on:

- W3C for auth and route guards
- D-PUBLIC-ACCESS

Files owned:

- `db/migrations/*_public_accounts.sql`
- `db/migrations/*_public_alert_rls.sql`
- `lib/public-ops/accounts.js`
- `lib/public-ops/account-policy.js`
- `pages/api/public/accounts.js`
- `tests/w11-public-ops/accounts-boundary.test.js`
- `tests/w11-public-ops/rls-isolation.test.js`
- `tests/fixtures/public-ops/accounts/**`
- `docs/workstreams/W11-1.json`

Read-only inputs:

- `docs/core/FEATURES.json`
- `docs/core/TECHNICAL-SPEC.md`
- `docs/workstreams/W3C.json`
- existing auth helpers and session guards

Acceptance outputs:

- migration receipt for public account tables and policies
- proof that account A cannot access account B rows
- proof that unauthenticated public routes fail closed

Estimate: 2-3 days

### W11-2, subscriptions and saved-query alert subjects

Purpose: connect public subscriptions to released saved-query subjects without recreating saved-query persistence.

Depends on:

- W11-1
- W7 saved-query release surface, especially CORE-012 outputs
- D-PUBLIC-ALERTS

Files owned:

- `db/migrations/*_public_alert_subscriptions.sql`
- `lib/public-ops/alerts.js`
- `lib/public-ops/subscription-subjects.js`
- `pages/api/public/alerts.js`
- `tests/w11-public-ops/subscription-lifecycle.test.js`
- `tests/w11-public-ops/saved-query-subject-alerts.test.js`
- `tests/fixtures/public-ops/subscriptions/**`
- `docs/workstreams/W11-2.json`

Read-only inputs:

- `docs/core/FEATURES.json`
- `docs/core/PRODUCT.md`
- W7 query and saved-query modules
- released query subject contract from W7

Acceptance outputs:

- typed subject contract for deal, filing, status and approved saved-query subjects
- proof that an approved saved-query subject creates one alert per matching subscription
- proof that unchanged and duplicate triggers create typed suppressions

Estimate: 1-2 days

### W11-3, delivery ledger, retries and idempotency

Purpose: make delivery durable. Durable means every trigger is recorded, retried by rule, deduplicated, and safe to replay.

Depends on:

- W11-2
- W6I released live update outputs

Files owned:

- `db/migrations/*_public_alert_delivery.sql`
- `lib/public-ops/alert-delivery.js`
- `lib/public-ops/retry-policy.js`
- `lib/public-ops/delivery-ledger.js`
- `tests/w11-public-ops/delivery-idempotency.test.js`
- `tests/w11-public-ops/retry-policy.test.js`
- `tests/w11-public-ops/replay-deduplication.test.js`
- `tests/fixtures/public-ops/delivery/**`
- `docs/workstreams/W11-3.json`

Read-only inputs:

- `docs/core/FEATURES.json`
- `pages/api/cron/retry-pm-misses.js`
- W6I polling and filing-state outputs

Acceptance outputs:

- persistent delivery ledger with attempt history
- proof that replay or double enqueue does not duplicate delivered alerts
- proof that retry policy preserves evidence for failed and suppressed attempts

Estimate: 2-3 days

### W11-4, intake consumers, monitoring and rollback

Purpose: consume released filing events from W6F, W6G and W6I, expose operator state, and prove bounded rollback.

Depends on:

- W11-3
- W6F, W6G, W6I released outputs

Files owned:

- `lib/public-ops/monitoring.js`
- `lib/public-ops/rollback.js`
- `lib/public-ops/intake-consumers.js`
- `pages/api/public/admin/ops.js`
- `tests/w11-public-ops/intake-consumer-state.test.js`
- `tests/w11-public-ops/monitoring-summary.test.js`
- `tests/w11-public-ops/rollback-boundary.test.js`
- `tests/fixtures/public-ops/ops/**`
- `docs/workstreams/W11-4.json`

Read-only inputs:

- `scripts/edgar-watch.js`
- W6F release receipts
- W6G amendment and supersession outputs
- W6I replay and rollback outputs

Acceptance outputs:

- proof that new deal, new filing and last-disclosed status change triggers consume released upstream states
- proof that amendment or supersession updates create the correct replacement or suppression behaviour
- bounded rollback receipt that restores the public alert consumer to a known earlier watermark

Estimate: 2-3 days

### W11-5, public security and operations proof

Purpose: run the hostile checks. Hostile means tests that try to break the boundary.

Depends on:

- W11-1
- W11-2
- W11-3
- W11-4
- W3D

Files owned:

- `tests/w11-public-ops/csrf-boundary.test.js`
- `tests/w11-public-ops/session-fixation.test.js`
- `tests/w11-public-ops/rate-limit.test.js`
- `tests/w11-public-ops/cross-account-mutation.test.js`
- `tests/w11-public-ops/admin-ops-authorisation.test.js`
- `docs/reports/w11-security-ops-proof.md`
- `docs/workstreams/W11-5.json`

Read-only inputs:

- `docs/core/TECHNICAL-SPEC.md`
- `docs/core/FEATURES.json`
- W3C auth boundary
- W3D dependency and runtime baseline
- W11-1 through W11-4 outputs

Acceptance outputs:

- security proof report
- proof that public account routes fail for CSRF-like cross-account actions, invalid sessions and unauthorised admin calls
- proof that rate limits and audit trails exist for public operations

Estimate: 1-2 days

### W11-6, W11 operational package freeze

Purpose: freeze the W11 public automation package for handoff into the final public release gate.

Depends on:

- W11-5

Files owned:

- `docs/reports/w11-operations-freeze.json`
- `docs/reports/w11-rollback-runbook.md`
- `tests/w11-public-ops/operations-freeze-smoke.test.js`
- `docs/workstreams/W11-6.json`

Read-only inputs:

- W11-1 through W11-5 outputs
- release and environment procedures already in the repo

Acceptance outputs:

- frozen W11 operations package that names exact code, migration and upstream release identities
- rollback runbook for W11-owned automation
- operations-freeze smoke receipt

Estimate: 1-2 days

## Parent shape

Keep W11 parent as a non-executable programme row.

Parent should own only:

- `docs/workstreams/W11.json`

Parent should require child outputs, not runtime files. Parent acceptance should be limited to:

- brief schema validation
- programme validator
- confirmation that W11-1 through W11-6 are complete and no critical or high adversarial findings remain open

## Dependency graph

Recommended order:

1. W11-1
2. W11-2
3. W11-3
4. W11-4
5. W11-5
6. W11-6

Upstream requirements:

- W3C before W11-1
- W7 saved-query release surface before W11-2
- W6I live-update outputs before W11-3
- W6F, W6G and W6I released filing states before W11-4
- W3D before W11-5
- W14 consumes the frozen W11 package together with W12 and W13 outputs for final public cutover

Critical path estimate: 9-15 days

Reason: each child is small. The path stays sequential because later tasks prove the boundary built by earlier tasks.

## File ownership rule

Each migration file must belong to one child only.

Each public runtime file must belong to one child only.

Shared end-to-end tests should live in W11-5 or W11-6, not in earlier children. This keeps earlier tasks branch-safe.

## Public launch versus future work

### Public launch

Include now:

- public accounts and sessions
- row-level security for public account data
- subscriptions for new deals, new filings, status changes and approved saved-query subjects
- durable delivery ledger
- retries and idempotency
- monitoring and bounded rollback
- security proof
- frozen W11 operations package and rollback runbook

### Future work

Keep out of W11:

- new proof features
- private drafting workflows
- enterprise tenant controls beyond basic public account separation
- advanced alert types beyond OPS-003, such as unusual term pattern alerts if later added as a future feature
- reimplementation of SEC discovery, amendment classification, or proof extraction engines already owned by W6F, W6G and W6I

## Exact brief-level recommendations

When the programme is next edited:

1. Replace single W11 with W11 parent plus W11-1 through W11-6.
2. Move migration ownership into W11-1, W11-2 and W11-3.
3. Make W11-2 explicitly consume W7 saved-query subject outputs.
4. Make W11-4 explicitly consume released W6F, W6G and W6I event states, including amendment and supersession states.
5. Make W11-5 own hostile tests for CSRF, sessions, rate limits and cross-account mutation.
6. Make W11-6 own the frozen W11 operations package and rollback runbook. Keep final public cutover in W14.

## Recommended acceptance command pattern

Each child should use only commands that prove its own claim.

Examples:

- targeted test commands for its owned test files
- migration dry-run or schema diff command for owned migration files
- route or API smoke command for owned public endpoints

Avoid generic build commands. A generic build does not prove public account isolation, saved-query subject triggering, or delivery idempotency.

## Recommendation

Adopt the six-child split above.

It is the smallest shape that closes H7, keeps W6 discovery where it belongs, gives saved-query alerts first-class ownership, and makes the public automation path small enough for simpler agents to execute safely.
