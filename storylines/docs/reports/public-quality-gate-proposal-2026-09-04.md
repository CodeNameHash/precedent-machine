# Public quality gate proposal, 2026-09-04

## Purpose

This note closes adversarial finding H10 in [docs/reports/plan-adversarial-audit-2026-09-04.md](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/reports/plan-adversarial-audit-2026-09-04.md).

H10 means the programme has no fixed public-quality decision package before W12 measurement and W13 expansion.

## Recommendation

Add one new decision package, `D-PUBLIC-QUALITY`.

Place it before W12 starts, and before:

- W12 can run its measured 250-deal validation against fixed public thresholds
- W13-1 can freeze the public universe for expansion
- W14 can pass final public release

Do not let W12 set the pass rule after it sees the results.

## Why this is needed

Current evidence:

- [docs/workstreams/W12.json](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/workstreams/W12.json) records throughput, failure, review load, replay behaviour, latency and alert load
- [docs/workstreams/W13.json](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/workstreams/W13.json) expands the public corpus from W12 measured outputs
- [docs/reports/plan-adversarial-audit-2026-09-04.md](/Users/bengoodchild/Documents/Claude/deal-storylines/docs/reports/plan-adversarial-audit-2026-09-04.md) says W14 refers to governed public thresholds, but no machine-readable contract defines them

Effect:

The team could choose the release rule after it sees the W12 numbers. That is not a gate. That is a post-hoc judgement.

## What `D-PUBLIC-QUALITY` is

`D-PUBLIC-QUALITY` is a governed release-threshold package.

Governed means the package is approved by Ben and then reused by later work. It is not tuned inside W12, W13 or W14 code.

The package should define:

- what must be measured
- what counts as a blocker
- which checks are machine pass or fail
- which items need Ben legal judgement
- which artefacts must be attached to the decision
- how proof-stage measurements calibrate each public threshold field before W12 starts

## Exact placement

### Inputs to the decision

`D-PUBLIC-QUALITY` should be prepared from proof-stage evidence before W12 starts.

Calibration inputs should come from:

- W8 five-deal gate measurements and adversarial closeout
- W9 fixed-50 processing and review measurements
- W10 candidate freeze, live smokes, security smokes and adversarial closeout
- W11 public alert and security design where the threshold field depends on public delivery semantics

### Dependencies from the decision

`D-PUBLIC-QUALITY` should be a required dependency for:

- W12, before the measured run starts
- W13-1, before the frozen expansion plan is accepted
- W14, before final public release closeout

Recommendation: W12 should test against the fixed decision package. It should not define it.

## Decision package contents

The package should have eight sections.

### 1. Corpus and module scope

This section fixes the exact measured scope.

Required fields:

- measured run identity
- code identity
- migration identity
- DA-RP or equivalent upstream package identity
- module list included in the public gate
- exact deal-set identity for the measured run

Reason:

The threshold package must bind to one known system shape. It cannot float across unknown code or data.

### 2. Machine blocker classes

This section defines failures that always block W13 or W14 until repaired.

Required blocker classes:

- critical security failure
- critical data-integrity failure
- cross-account data leak
- duplicate or missing public alert delivery where the governed trigger rule says one outcome only
- replay failure that changes governed state without an allowed typed reason
- amendment-collapse failure that merges distinct filing-history states incorrectly
- evidence-invalid result where the public page claims a citation but the cited span, offsets or provenance do not resolve
- bounded-serving failure that requires whole-corpus loading outside an allowed measured path

Recommendation:

Keep blocker classes typed. Do not define them as prose only.

### 3. Module completeness thresholds

Completeness means how much of the governed public module contract lands in an accepted state.

This section should cover at least:

- Documents intake completeness
- Deal Terms completeness
- Sale Process completeness
- Opinions or Projections completeness if in public launch scope
- Management and Interests completeness if in public launch scope
- Search and compare availability over released public states

Do not invent numeric thresholds here in this note.

Instead require the decision package to contain:

- one explicit completeness denominator per module
- one explicit accepted-state numerator per module
- one typed list of excluded or unavailable cases
- one rule for when legal review residuals reduce completeness rather than silently passing

Reason:

The threshold structure is fixed now. The numeric values are calibrated from W8, W9 and W10 evidence before W12 starts.

### 4. Evidence-validity thresholds

Evidence validity means the visible claim still resolves to its governed source basis.

This section should require:

- citation resolution success rule
- provenance-chain validity rule
- no hidden fallback from missing citation to narrative-only assertion
- typed unresolved state when evidence exists but is not yet admissible or not yet reviewed

Machine rule:

Every public-visible claim must end in one of these states:

- valid evidence
- typed unavailable
- typed review-required
- blocked defect

Silent null state is not allowed.

### 5. Legal-review residual rules

Residual means remaining work that a lawyer must still inspect.

This section must separate machine checks from Ben judgement.

Machine checks should record:

- residual count by module
- residual age
- residual severity
- whether the residual touches a public-visible claim

Ben judgement should decide:

- whether the remaining residual set is acceptable for public release
- whether a residual is legally material even if low count
- whether a temporary exclusion is acceptable for public scope

Recommendation:

The decision package should force a plain-English residual summary for Ben, not just counts.

### 6. Search and compare quality rules

This section covers recall and precision where measurement is possible.

Do not invent threshold numbers before calibration.

Require the package to specify:

- which search and compare tasks are measured
- the labelled sample identity
- the scoring method
- what precision means for this product
- what recall means for this product
- what cases are excluded as out of scope
- what becomes a blocker versus what becomes a tracked medium or low issue

Machine rule:

The measurement method, labelled sample and threshold fields must be fixed before the W12 run starts.

Ben judgement:

Ben approves whether the measured quality is acceptable for public release.

### 7. Runtime and alert quality rules

This section covers:

- page latency and serving bounds
- alert duplication and suppression correctness
- retry and idempotency behaviour
- replay drift
- queue backlog and review backlog

Do not set numbers in this note. Set the fields and the comparison rule now.

Required measured fields:

- p50, p95 and max route latency for named public routes
- queue depth over time
- alert attempts, deliveries, suppressions and duplicates
- replay drift count and typed reasons
- unresolved review backlog count and age bands

Machine rule:

The gate must say which of these are hard blockers and which are warning bands.

### 8. Security and severity rules

This section fixes the severity vocabulary.

Recommendation:

- critical: always blocks W13 and W14
- high: blocks W14, and blocks W13 if it affects expansion safety or correctness
- medium: may proceed only with named owner, bounded effect and review date
- low: may proceed only with named owner and bounded effect

Ben judgement belongs only where the defect is legally material but not machine-classifiable.

## Machine thresholds versus Ben judgement

Use a split model.

### Machine-owned rules

Machine-owned means a validator, test or measured report can say pass or fail without legal judgement.

Machine-owned items:

- corpus identity binding
- module denominator and numerator definitions
- evidence resolution state
- duplicate and suppression state
- replay drift state
- latency field presence and measured route identity
- security severity class presence
- blocker-class presence
- residual counts and age bands

### Ben-owned rules

Ben-owned means only Ben can approve the policy or legal materiality call.

Ben-owned items:

- acceptable residual legal-review envelope
- acceptable public incompleteness by module
- acceptable search or compare quality for lawyer use
- acceptable temporary exclusions from public scope
- final decision that the package is good enough for W13 expansion and W14 release

## Recommended artefacts for the decision package

The decision package should bind these artefacts by path and digest:

- W8 five-deal gate approval candidate and measurements
- W9 completion evidence and quality sample outputs
- W10 release-candidate freeze, live-smoke and security-smoke outputs
- W11 public alert and delivery design summary, where needed for threshold semantics
- residual legal-review summary from proof-stage closeout

Reason:

This keeps the decision portable. It also stops later edits from changing what Ben approved.

## Recommended placement in the programme

### In roadmap terms

Add `D-PUBLIC-QUALITY` as an open decision gate before W12.

It should depend on:

- W8
- W9
- W10
- W11, for public alerts and operations evidence where threshold semantics need it

It should be required by:

- W12
- W13-1
- W14

### In workstream terms

- W8, W9 and W10 should emit the calibration evidence package
- W12 should consume the fixed decision package and report pass or fail against it
- W13 should refuse to freeze the expansion universe without a decided `D-PUBLIC-QUALITY`
- W14 should refuse release sign-off without the same decided package

## What this decision should not do

It should not:

- redefine module scope
- waive missing proof features
- invent calibrated numbers before W12 runs
- let AI approval stand in for Ben approval
- let one blended throughput number hide correctness, legal review, or evidence failures

## Threshold design rule

Use fixed threshold fields now, and fill numeric values only after W8, W9 and W10 calibration evidence exists.

Example:

- field name: `p95_public_route_latency_ms_max`
- status now: `pending_calibration`
- later value source: W8, W9 and W10 calibrated route evidence, then W12 verification against that value
- approver: Ben

This avoids fake precision now, while still preventing post-hoc gate design later.

## Recommended next edit set

When the programme docs are next changed:

1. add `D-PUBLIC-QUALITY` to the decisions register
2. make W12 depend on decided `D-PUBLIC-QUALITY`
3. make W13-1 depend on decided `D-PUBLIC-QUALITY`
4. make W14 depend on decided `D-PUBLIC-QUALITY`
5. make W8, W9 and W10 own the calibration evidence that feeds the decision
6. add a portable artefact contract for path and digest binding

## Recommendation

Adopt `D-PUBLIC-QUALITY` as a fixed decision package before W12.

That is the smallest change that stops threshold shopping after measurement, keeps machine proof separate from legal judgement, and gives W12, W13 and W14 one governed public-quality boundary.
