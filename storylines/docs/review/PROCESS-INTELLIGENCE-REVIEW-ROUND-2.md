# Adversarial review, round 2 — revised Process Intelligence design + plan

Scope: the revised drafts (design citing PM `3a39885`, disposition sections
for my `383ffee` review and three Sol cold reviews). Two questions, per Ben:
(1) does the revision hold up adversarially; (2) was too much hardening
added. Answers: (1) the substance is stronger and my ten findings are
genuinely fixed in the text, not just acknowledged; (2) yes — five areas are
now hardened past the point where the armor buys risk reduction, and in two
of them the armor contradicts the design's own stated principles.

## Part 1 — Disposition verification (prior findings F1–F10)

All ten dispositions are substantive: the participant-to-deal traversal is a
named WP2 deliverable with a live-vs-pinned equivalence proof (F1); the
per-deal view became an honestly-named `Exclusivity history` with the general
timeline deferred and the Storylines Merger Brief kept as labelled read-only
prototype until a real replacement or express removal (F2 — the best of the
three options I offered); the consumed-contract freeze manifest and
divergence gate exist with WP4 blocked until the subset freezes (F3); the
identity-bridge contract with `NAMED / GOVERNED_BRIDGE_CONFIRMED /
SOURCE_LOCAL_ONLY / CONFLICTING` states is exactly right, including serving
as "Party 1 (not publicly identified)" (F4); discovery now has a real second
enumerator — deterministic lexical for exclusivity — with the structural
pass explicitly not counted and the disagreement rate retained as evidence
(F5); drafting-pattern diversification is out of release one (F6); the
owner-hour budget exists with delegation rules (F7); the ledger snapshot is
content-addressed (F8); post-activation sampling and drift-triggered
recertification exist with concrete numbers (F9); adviser sparsity has
typed states and non-vacuous fixtures (F10). No disposition is cosmetic.

## Part 2 — Over-hardening: where armor now exceeds risk

### O1 — Dual implementation-disjoint SEC *acquisition* paths import redundancy into the wrong layer

Dual enumeration earns its cost in **semantic discovery**, where a model can
miss silently and correlated priors are the threat. Acquisition from EDGAR
is a deterministic walk of an authoritative index. Two disjoint
implementations (submissions-history vs full-index accession traversal) both
sit on the *same authority*; they do not protect against the real acquisition
risks (wrong CIK mapping, missed incorporated references, non-SEC sources) —
and the plan already concedes the point: "common under-inclusive endpoints
do not prove independence." That sentence is the tell that the mechanism
doesn't deliver what it costs. Two acquisition enumerators is permanent
double maintenance for redundancy-theatre.

**Recommendation**: one acquisition path, reconciled against EDGAR's own
independent count oracle (daily/full index totals vs submissions JSON), plus
the existing receipt/disposition discipline. Keep dual enumeration where it
pays: semantic discovery.

### O2 — The clock-expression AST is a v1 abstraction designed before the evidence exists

Anchors, timezones, versioned business-day calendars, earlier-of/later-of
conditional branches — for exclusivity windows that in proxies are mostly
"a 30-day exclusivity period" or "through September 15, 2025." The design
already contains the correct safety valve ("unresolved clock semantics
remain unresolved; a computed duration cannot replace the stated
formulation"). Given that valve, freezing a full AST *before observing the
corpus distribution of clock expressions* is the riskier move: a wrong
abstraction frozen into a successor bundle is itself a drift source, and
successor-bundle changes are now maximally expensive (see O4).

**Recommendation**: release-one floor = verbatim stated formulation + a
coarse typed state (explicit date / stated duration / unresolved), with the
AST reserved as a named successor slot to be shaped by the observed pilot
corpus.

### O3 — Whole-release atomicity turns every Process defect into a platform event, contradicting "fails closed and locally"

"Process ships only inside one whole PM successor release" plus the
containment rule — credible material defect → route kill switch in 15
minutes → **whole-tuple revocation or rollback within 60 minutes** — means a
Process semantic error takes down the working Agreement product. The design
says, in its own words, the system "fails closed and **locally**"; the
release model now guarantees the largest possible blast radius for the
newest, least-proven domain. The urgency argument is already discharged by
the route switch: once Process serving is off, no user is exposed, and the
60-minute whole-tuple clock protects nobody while forcing an
Agreement-affecting operation under time pressure — the classic recipe for
a second incident.

**Recommendation**: keep the 15-minute kill switch (and make it automatic on
a credible report — a human 15-minute SLA is fiction for this team's
staffing); replace the 60-minute whole-tuple mandate with "route off
immediately; canonical resolution (domain-admission revocation if the
platform gains one, else whole-tuple rollback) within one business day." If
the canonical model truly cannot revoke one domain's serving admission
without revoking the tuple, that is a platform gap worth one successor
contract — cheaper than accepting whole-platform coupling forever.

### O4 — The review process itself has no convergence rule and is already eating the budget

Three cold reviews, three REJECTs, 29 accepted findings, three successor
roots, no approved root — and each amendment invalidates the prior review
while WP3A requires a *fresh full-bundle freeze plus re-running both
vertical slices* per successor pair. There is no scope discipline (a
reviewer may lawfully demand new machinery each round, growing the root it
must then re-review), no stopping rule, and no delta-review tier. Note the
plan's own evidence: WP0's owner budget is 2–4 hours for design
adjudication; three full-root review cycles have already consumed more than
that, which under the plan's replanning rule would itself force a written
replan. The hardening loop is currently the biggest schedule risk in the
programme — bigger than any technical item.

**Recommendation**: fix the review contract: (a) round N+1 reviews the
deltas plus regressions of prior dispositions; a full-root cold review
happens at defined milestones only (pre-freeze, pre-activation); (b) a
reviewer finding is classified "unsoundness" (must fix) or "scope
expansion" (goes to Ben as a costed option, not an auto-accepted
amendment); (c) two-round convergence target per milestone with escalation
on miss. Without this, the fresh-slice-per-root rule (WP3A) multiplies:
every review round that touches a contract re-triggers freeze + dual slice
re-runs.

### O5 — `programme-gates.yaml` as sole authority blockades work that has no authority to abuse

"With an absent, stale or failing status artefact, only specification review
and emergency containment may proceed" — read literally, a stale YAML halts
gold reading, sampling-frame pre-registration, and the Storylines snapshot:
human evidence work that touches no canonical state and *is itself input to
the specifications*. The plan simultaneously says the evidence lane
"does not wait for extractor implementation." Both cannot be true.

**Recommendation**: scope the gate rule to work classes that exercise
authority (writes, extraction, serving, release). The evidence lane — 
reading frozen sources, sealing golds, exporting the prototype snapshot — 
proceeds on its own frozen inputs regardless of programme-status health,
because its outputs are inert artifacts until a gated class consumes them.

## Part 3 — New defects introduced by the revision

### N1 — WP6's gate contradicts the design's own holdout fallback

Design: a holdout failure means "the product may claim only the exact
enumerated certified corpus and no broader generality" — i.e., shipping
with enumerated-corpus claims is a defined honest outcome. Plan WP6 gate:
"All mandatory predicates pass the untouched holdout" — i.e., holdout
failure blocks the release outright. Pick one. I'd pick the design's
version: the holdout governs the *generality claim*, not the release; a
candidate that is perfect on 25 enumerated deals and says only that is a
shippable, honest product. As written, the plan converts an epistemic
instrument into a ship-blocker, which (combined with one-shot permanence
and a finite universe of suitable deals — 2–3 failed candidates exhaust
the strata) creates the incentive to never run the holdout until
over-verified. Also state the generation plan up front (a fixed sequence of
sealed batches) so a failed candidate has a pre-registered path.

### N2 — WP2 quietly absorbs a platform-scale entity-mastering programme

The revision correctly refuses legacy `deals` columns and name maps as
canonical authority — but the remedy makes *Process* build PM's entire
entity master: `EntitySubject`, name occurrences, aliases, bridges,
conflict/supersession, adviser assignment relationships, carriers, writer
actions, serving projections. That is Canonical-V2-scale infrastructure
(the 100–180h estimate is optimistic by multiples; entity mastering is
famously deep), it is not Process-specific (Agreement needs the same
objects), and putting it inside WP2 hides a platform decision inside a
domain plan. **Recommendation**: split it out as a PM programme workstream
with its own plan and owner; Process's WP2 shrinks to the projection, the
participant traversal, and typed-missing behavior when the upstream isn't
ready — which the design already specifies ("omit the affected filters
rather than project legacy strings"). That fallback is good; let it carry
more weight so entity mastering isn't on Process's critical path at full
generality.

### N3 — Share links that die on every release change trade a small integrity risk for a large product cost

`RELEASE_NOT_ACTIVE` on any superseded release means every link pasted into
a memo breaks at the next corpus update. Deferring *durable historical
serving* is right; a dead link is not the only honest alternative. A link
that re-compiles the same governed query against the active release, with a
visible "results may differ from when this was shared" state, preserves
integrity (nothing is served from a dead release) and utility. Worth one
line in WP8.

### N4 — Independence roles exceed the available staff

The RACI forbids the same agent acting as ordinary and independent
enumerator or certifying its own independence — correct — but the actual
staff is Codex, this reviewer, and Ben. For the mechanical lanes the plan
already solves this properly (deterministic lexical enumerator). For the
"independent evidence reader" and "holdout custodian" roles, say
concretely what independence means (different model family? different
context with no access to extractor artifacts? a human?) — otherwise two
prompts on the same model will silently satisfy a requirement written for
two minds.

## Part 4 — Hardening that is correctly sized (keep, do not prune)

To be explicit that this review is not a general call for softening — the
following additions all buy more than they cost and should survive any
pruning pass: the mandatory predicate floor with legally distinct
`EXPRESS_REFUSAL / COUNTERPROPOSAL / CONDITIONAL_ACCEPTANCE` states; the
exclusivity-subject dimension (negotiation vs data-access exclusivity is a
real practitioner distinction and a real confusion risk); the identity-bridge
states and their serving rules; the frozen utterance suites (cheap, directly
attacks the known lexicon failure mode); the participant traversal with
live-vs-pinned proof; the versioned paragraph-segmentation projection; the
no-padding rule for under-populated result sets; the content-addressed
snapshot; the post-activation sampling audit with numeric floors; the
`PROCESS_NARRATION` occurrence identity rules (identity from source
intervals, never extracted values — this is the deepest correct idea in the
revision); and the narration-vs-event split itself, which resolves the
retelling/duplicate tension cleanly.

## Verdict

Adopt with the five prunes (O1–O5) and four corrections (N1–N4). The
revision's substance is the strongest version of this design yet; its
process wrapper is now the main threat to it. The single most valuable
change Ben can make is O4 — a review-convergence contract — because every
other cost in this document compounds through that loop.

## Round-2 reconciliation (Codex dispositions, 2026-07-27)

Codex accepted O4, N1, N2, N4; narrowed O1 (one acquisition pipeline + an
independently derived SEC completeness oracle — as recommended), O2 (lossless
temporal expression: verbatim + coarse state + corpus-proven structured
nodes, extensible to a PM-wide temporal contract — better than this review's
version), O3 (whole-release atomicity retained as a present V2 constraint;
kill switch automated; local-failure semantics clarified as requests/rows vs
release-integrity; domain-only revocation deferred as a platform change) and
N3 (exact-release citation links with an explicit rerun-against-current
action, never a silent redirect — better than this review's auto-recompile);
and rejected O5.

This reviewer's dispositions of the dispositions:

1. **Factual correction conceded.** The three REJECT cycles were reviews of
   a planning document; no successor bundle was frozen and no vertical slice
   was rerun. The round-2 text's present-tense framing was wrong. The
   surviving point is forward-looking only: the convergence contract matters
   because the loop's cost multiplies through WP3A once freezes exist — and
   that contract is now accepted.
2. **O5 rejection accepted.** The V2 gating constitution governs and was not
   in this review's evidence base. Residual, addressed to V2's owner rather
   than the Process plan: classify deliberately whether sealed-gold reading
   of frozen public filings is gated "data work" or inert evidence
   production; if gated, amend the plan's "gold sealing does not wait for
   extractor implementation" to say it waits for `canonical_work_start`.
3. **O3 residual.** With the kill switch automated, confirm whether the
   60-minute whole-tuple SLA survived; a pressured Agreement-affecting
   operation on a fixed short clock is a second-incident generator once user
   exposure is already zero. "Route off immediately, whole-tuple resolution
   deliberately" retains all the protection the clock was buying.

All other narrowings accepted without reservation.

## Round 3 — closing verification of the final drafts (2026-07-27)

Verified against the latest pair (design incorporating the fourth Sol PASS
on root `53bbb31d…`, plan with the review-convergence section). Every
accepted disposition is faithfully in the text: the convergence contract
(delta reviews pre-freeze, full-root at WP3A and pre-activation,
UNSOUNDNESS vs SCOPE_EXPANSION, two-round target with third-round
escalation); one acquisition path plus an independent SEC completeness
oracle with exact-membership reconciliation (stronger than the count oracle
this review proposed — and cheap, since both sides are lists); the
lossless `TemporalExpression` with four coarse states and a PM-wide node
registry; the policy-bound canonical-disposition deadline replacing the
hardcoded 60-minute clock, with the automated no-reenable serving fence;
the honest surfacing that gold work waits for `canonical_work_start`
pending a V2 decision; the generality-claim/enumerated-corpus split at the
WP6 gate and checklist; entity mastering as a separate estimated-elsewhere
PM workstream with the WP3A "present or expressly removed from scope"
coupling rule; `RERUN_ON_ACTIVE_RELEASE` as an explicit non-substituting
action; operational independence definitions ("two prompts to the same
model family do not satisfy independence"); and the pre-registered finite
holdout generation schedule. The factual correction is recorded verbatim.

Verdict: converged; no unsoundness. Four notes, none blocking:

1. **Batch the temporal-node admissions.** WP3 admits structured nodes
   "only for pilot-observed forms," but WP3 freezes before the pilot is
   extracted, and post-freeze "any changed contract byte" costs a full
   re-review plus both slices. Either admit nodes at WP3 from the
   Metsera+tuning gold reading (possible only if that reading precedes the
   freeze under `canonical_work_start` sequencing), or — cleaner — freeze
   the empty registry at WP3 and plan ONE post-pilot successor amendment
   admitting the observed node set as a single batch, so node vocabulary
   costs one re-review cycle, not one per node. Say which is intended.
2. **Scope-condition the Metsera acceptance items.** Acceptance 10–11
   (adviser/economics filters, PM-supplied counsel and equity value) must
   inherit the WP3A scope decision: if upstream fields are expressly
   removed from the release scope, the corresponding acceptance items are
   scoped identically rather than failing an intentionally reduced release.
   One sentence in WP5.
3. **The delta review must regress the Sol dispositions where the
   narrowings touched their mechanisms.** The clearest case: Sol round one
   accepted "source-universe completeness"; the O1 narrowing changed the
   completeness *mechanism* (two disjoint paths → one path + oracle). The
   requirement stands and the new mechanism satisfies it on this review's
   reading, but the delta reviewer should confirm against Sol's exact
   finding wording — that is precisely what "regression of prior
   dispositions" exists for.
4. **Estimate the upstream entity workstream before WP3A.** It is the one
   unestimated dependency on the full-featured release's critical path;
   its bounded plan should exist before the WP3A "present or removed"
   decision so that choice is informed rather than forced.

Procedural pointer: under the new convergence contract, the amended
planning root needs a **delta review plus disposition regression** against
the PASSed root `53bbb31d…` — not a fifth full cold review. The next
full-root review is at WP3A pre-freeze.
