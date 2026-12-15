# Decisions

This file records Ben's product and legal decisions. Add a date, the decision,
its practical effect, and any superseded decision.

## 2026-11-29: one application; two data pipelines

Ben asked for the two repositories to be integrated into one product that
people use as one application, and confirmed the plan to do it with "Ok".

Decision: Deal Terms and Sale Process are served by one web application, the
Precedent Machine app. Deal Storylines is folded into that repository under
`storylines/`. Sale Process pages are served under `/storylines` and its API
routes under `/api/storylines`, behind the application's one session gate,
under one masthead and one list of product sections.

What stays separate: the two source-to-data pipelines and the two databases.
Sale Process still consumes Deal Terms data only through the versioned,
content-addressed release contract, and no change here merges a database.

Supersedes, in part, "One modular deal product" (2026-09-03). Its instruction
"Do not merge module runtimes or databases merely to make the interface look
unified" now reads: do not merge the databases or the pipelines. The web
runtime is merged. Its naming and shared-identity rulings stand unchanged.

Supersedes the repository-boundary rules that Precedent Machine is read-only
from this programme and that the two share no runtime code, CI or credentials
(`docs/core/OPERATING-RULES.md`, `CLAUDE.md`). Those rules were written for two
repositories and are restated there for one.

Effect: `docs/INTEGRATION.md` records how the two are joined, the rules that
keep them joined, and what is still open. The largest open item is login: a
Sale Process reviewer page still asks for its own reviewer credentials after
the application's login.

## 2026-09-13: combined private Sale Process product

Ben approved the combined extraction and presentation plan in
`docs/core/PLAN.md` with "okay go ahead" after discussing its search and evidence
design. Implement two independent first readings, whole-Background event reading
and detailed related-passage extraction, then explicit source-checked comparison,
event assembly and shared reading/search. The approved B/C cards remain the UI
design. Use coded fields for repeated filtering/calculation and source-linked
text for discussion and reasons. Routine automated processing does not require
Ben's confirmation of every fact; automatic meaning checks are not human review.

This is the immediate private-product scope: Background only, Metsera first,
then suitable existing authorised deals up to five. The 50-deal run and broader
public programme remain deferred, not prerequisites to this private delivery.
Do not run a separately held deal under this approval. Production database and
deployment authority remain separate. No external Precedent Machine writes or
new shared runtime/data dependencies are authorised.

Effect: the approved sequence supersedes earlier immediate-task orders and the
single-source-unit model-call restriction for this scoped Sale Process work.
Exact evidence still resolves independently to each admitted source passage;
reading several related passages does not create an implied combined source.
The private product starts with concise events and expandable complete detail,
not an extraction-record dump. Search may use meaning-based retrieval and checked
source interpretation, separately from deterministic coded filters. It must
preserve uncertainty and must not label generated classifications as human
acceptance. This approval does not populate any historical W1/W8/W10 or public
approval record or change its direct-approval requirements.

## 2026-09-03

### One modular deal product

Deal Terms and Sale Process are products in their own right. They are
also modules in one larger product and sources of data for other modules.

Precedent Machine remains the repository and programme name. Deal Terms is its
name in the combined user interface. Deal Storylines remains a historical
project name. Sale Process is its name in the combined user interface.

Effect: use shared deal, document, party, person, evidence, correction, and
revision identities. Do not merge module runtimes or databases merely to make
the interface look unified.

### Internal proof before public launch

The internal proof contains the fixed 50-deal corpus. Across those deals, Deal
Terms and Sale Process must include their functional product features,
including evidence, corrections, legal review, timelines, search, comparison,
and the existing Precedent Machine plan through production search and cutover.

Effect: public launch is mainly a coverage and production-operations milestone.
It is not a place to defer these functions.

Public launch covers the 2010-present US public-company M&A universe and
requires Deal Terms coverage for that governed universe. That scope is already
set here. It is not a later open product decision.

### Module roadmap, not a linear feature ladder

Each module can deepen after launch. New document classes can become separate
Deal Terms branches. Opinions and Projections and Management and Interests are
separate modules that reuse shared technology and facts.

Effect: the roadmap must show parallel workstreams and dependencies.

### Deal overview rules

The overview shows transaction facts, legal structure, deal-jump and conflict
flags, advisers, opinion status, and links to available modules. Pending or
unavailable modules do not appear. Do not label a generic section “lawyer
summary”.

Effect: modules own deep analysis, but important facts flow up to the overview.

### Deal page information architecture

The deal page uses one left navigation. Overview contains one collapsible group
with Economics, Structure and Legal Deal Points. Details contains collapsible
module summaries. A left-navigation module item opens the full module page. It
does not scroll to its Overview summary.

Target and acquirer have equal prominence. Advisers sit under the party they
advise. Signed, announced, revised and closed dates sit on one short line. Deal
Terms starts with Terms Summary, Provision Analysis, Compare Deals and Search
Precedents. Sale Process starts with Bidders and Bids, Price Path, Exclusivity,
Deal Jump and Full Timeline.

Effect: implementation work can use the current Metsera / Pfizer wireframe as a
screen contract without treating its precise spacing or typography as final.

### Opinion and projection facts

An Opinions and Projections module must record the analyses included in each
opinion. It must record the number of disclosed projection versions and the
changes between versions where there is more than one. A later form-comparison
feature will compare the disclosure and opinion with a governed library of each
adviser’s forms.

Effect: current facts need stable method, assumption, projection-version and
evidence identities. Drafting uses those facts later. The product cannot call a
term unusual against an adviser form until that reference corpus exists.

### Signed-but-not-closed status

For a signed deal that has not closed, the core product must show its current
stage. This includes the required SEC filing path, vote or tender state, HSR
and each specifically named regulatory approval, with the last disclosed state,
source date and staleness. General closing conditions remain in Deal Terms
unless an admitted source reports their actual status.

Effect: build status and condition identities so later automated monitoring can
update them without changing the deal model.

### Historical public corpus

The public product is intended to cover US publicly listed M&A deals back to
2010.

Effect: the proof corpus can be smaller, but the intake and data model must not
assume a recent-only corpus.

### Curated filings for the internal proof

The fixed 50-deal internal proof will use a manually reviewed manifest of the
correct SEC filings and exhibits. Automated filing discovery, amendment
classification, completeness checking and live EDGAR monitoring come after the
internal proof.

Effect: each proof deal must have exact filer CIKs, accessions, SEC document
names, document roles and known amendment relationships before extraction. A
reviewer checks the selected documents. The proof does not wait for a general
filing-discovery system, and no module builds its own separate SEC search.

### Git-based outside-agent work

Outside coding agents work through Git branches. Ben does not relay their
messages. The integration owner writes the brief, reviews the branch, runs the
checks, and sends any follow-up through the branch or pull request.

Effect: delegate workstreams, not every small step. Use the protocol in
docs/core/OPERATING-RULES.md.

### Adversarial review at structural gates

Use an adversarial review for important architecture, contract, data-model, and
release decisions. Do not use one for routine implementation.

Effect: each major workstream brief identifies its adversarial review gate.

### Existing products set the design language

The strongest interface ideas in Deal Storylines and Precedent Machine remain
the design base. External component sites provide selected interaction patterns.
They do not define a new visual identity.

Effect: preserve the deal masthead, compact legal hierarchy, editorial source
reading, structured comparison and evidence-first interaction. Use animation
only to explain a state change. Do not ship a generic component-library or
finance-terminal skin.

### Internal-proof field locks

The lawyer-oriented Overview fields, pending-deal tracker, and Management and
Interests scope in `docs/core/PRODUCT.md` are fixed for the internal proof.
Adviser-form comparison and disclosure drafting are later extensions. The
Opinions and Projections proof still includes analyses used, disclosed fees,
projection-version count, and changes between disclosed versions.

Effect: W1 does not wait for another approval of these scopes. A model cannot
label a fact unusual without a governed comparison source. General closing
conditions remain in Deal Terms unless an admitted source reports their actual
status.

## Open decisions, not approved

### Proof corpus 50 approval

`docs/core/PROOF-CORPUS-PROPOSAL.json` is historical planning input with state
`proposed_not_approved`. It does not approve the proof corpus. W6A-4A must
prepare `docs/reports/proof-corpus-50-candidate.json` after independent review.
That candidate must bind the current selection ledger, final source manifest
and review ledger by safe repository path and recomputed SHA-256 digest. Its
`member_ids` must equal the exact 50 unique transaction IDs in the selection.

`D-PROOF-CORPUS-50` can become approved only when
`docs/reports/proof-corpus-50-approval.json` is a separate direct Ben approval
for the current candidate. The required cases are `exact-50-membership`,
`reviewed-source-manifest` and `typed-gaps-and-exclusions`. Each case must occur
once and have disposition `ben_approved`. Tests, AI output and execution tasks
cannot write or satisfy that approval. A changed member, selection, manifest,
review record or candidate byte makes the approval stale. W6A-5 must then bind
the candidate and approval in a technical closeout before downstream work can
use the corpus.

### W1 scope and interface approval

Ben has not approved the current W1 candidate. The candidate is the exact
demonstrated build identified by its content-addressed `candidate_id`. The
approval record must bind that same candidate ID and the SHA-256 digest of the
candidate manifest file. Each of the 13 required approval cases remains
`ben_pending` until Ben records a direct decision.

The only Ben approval dispositions are `ben_approved`, `ben_rejected`,
`ben_needs_revision` and `ben_pending`. A test result, readiness result or AI
evaluation cannot populate a Ben approval disposition. A changed demonstrated
artefact, artefact path, candidate manifest or required approval case makes the
earlier approval binding stale and requires a new review record. The W1
candidate also binds the exact `docs/core/FEATURES.json` digest and the sorted
proof-horizon feature `{ id, status }` set, so any proof-feature byte or status
change makes the earlier approval binding stale.

W1-3 freezes the candidate before approval. `D-W1-SCOPE-INTERFACE` depends on
W1-3. W1-4 reads, but does not own, `docs/reports/w1-approval-gate.json` and
cannot close while that direct approval or any required quality decision is
pending.

### Internal-proof quality gate

W1 cannot close until Ben directly approves the single four-case policy at
`docs/core/PROOF-QUALITY-POLICY.json`. The record stays `open` now. It uses
stable policy version `1.0.0`, keeps `can_be_satisfied_by_machine` false and
contains these four measurable rules:

1. Review a stratified sample of 250 determinations across high-importance
   Overview and status facts, Deal Terms, Sale Process, specialist modules, and
   non-PRESENT states. Require no material error in a high-importance displayed
   fact, at least 99% accuracy in that stratum, and at least 97% overall.
2. Require valid governed states for 100% of applicable high-importance
   displayed fields and 98% of all applicable required fields. A blank,
   placeholder, guessed value, unsupported absence, or unjustified state does
   not count as complete.
3. Permit no unresolved review item on a displayed fact, required workflow,
   identity, document binding, amendment relationship, or evidence mapping.
   Permit at most one other unresolved item per gate deal and three across W8.
4. Use an approved query set with named coverage classes. Require no invented
   legal answer, 100% success on the critical query subset, at least 98% success
   overall through a correct result or correct typed refusal, p95 fixture replay
   under 2.5 seconds, and p95 live candidate response under 5 seconds.

Effect if approved: `D-PROOF-QUALITY` becomes the one decision for all four
rules. The ROADMAP decision must point to that exact core record and use the
same direct decision date. W8-1 must pin its version and recomputed file digest
in the workflow matrix. A changed policy byte makes that downstream binding
stale. No execution task owns or writes the policy approval fields. Until
approval, these are proposals only and W1 and W8 cannot pass.

Approval records use a separate vocabulary from test and evaluation results.
W1, W8 and W10 Ben dispositions are `ben_approved`, `ben_rejected`,
`ben_needs_revision` or `ben_pending`. Recorded AI evaluations use `pass`,
`fail` or `error`. Scripts, deterministic checks and recorded AI evaluations
populate test, evaluation or readiness fields only. They cannot generate a Ben
approval disposition.

### W10 internal-proof release approval

Ben has not approved an internal-proof release. The W10-1 immutable build is
not the approval candidate. W10-4 must first create
`docs/reports/internal-proof-release-approval-candidate.json`. That final
candidate binds the immutable build, completed W9 evidence, typed DA-I50
milestone evidence, the DA-R50 shared-50 package receipt, smoke results,
structured adversarial results, the schedule reserve, all 14 operational workflow cases, the exact
demonstrated runtime and the technical closeout.

DA-I50 proves the external feature and internal-cutover milestone. It is not a
package. A-0009 fixes its typed gate receipt: passed outcome, producer commit,
governing record binding, equal evidence digest and any superseded receipt.
DA-R50 is the shared-50 package. It must match the governed W9 member set
exactly and bind passed DA-C50, DA-I50 and 50-deal DA-LG receipts.

The approval authority is this heading. `D-W10-INTERNAL-PROOF-APPROVAL`
depends on W10-4. A W10 approval record must use
`stage: W10_FIXED_50_RELEASE`, reference
`docs/core/DECISIONS.md#w10-internal-proof-release-approval`, bind the final
candidate ID and full candidate-file digest, and contain all 14 required case
dispositions. The current state is `ben_pending`. A delivery agent may prepare
the evidence package and pending request. Only a direct Ben decision may record
`ben_approved`, `ben_rejected` or `ben_needs_revision` with its timestamp.

W10-5 reads, but does not own, the approval record and verifies it against the
unchanged W10-4 final candidate.

### W8 five-deal gate approval

Ben has not approved the five-deal gate. W8-4A must first freeze
`docs/reports/five-deal-gate-approval-candidate.json` after the measured run and
adversarial closeout. `D-W8-FIVE-DEAL-APPROVAL` depends on W8-4A.

The direct approval record is `docs/reports/five-deal-gate-approval.json`. It
must bind the exact candidate ID and candidate-file digest and contain every
required case disposition exactly once. W8-4B reads, but does not own, that
record. A test, AI evaluation, readiness report or roadmap status cannot create
or imply approval.

### Sale Process legal taxonomy

The feature scope is approved. The exact edge-case rules are not. W3B-0 must
first freeze one versioned taxonomy catalogue, exact worked source passages and
content-addressed candidate. Ben must approve that exact package before the
W3B classification layer can publish:

- the event-type vocabulary and required actor, date, source and term roles;
- when a contacted party becomes a bidder, finalist, signed rival or withdrawn
  competing bidder;
- what counts as a price change, including proposal price, signed price and
  implied-value changes;
- exclusivity start, end, extension, waiver, lapse and partial-exclusivity
  rules; and
- ordering of same-day, partially dated and undated events.

Effect: W3B can build identity, evidence, revision, correction and review
substrates before this decision. It cannot certify the affected classifications
or derived metrics until Ben approves the rules from worked source passages.
The direct record is `docs/reports/sale-process-taxonomy-approval.json`. It
binds the exact candidate ID and candidate-file digest and belongs to no
execution task. W3B-3, W3B-8 and W3B-9 require the approved decision. Pending,
rejected, needs-revision, stale, test and AI states cannot publish governed
outputs.

### Expected-document rule catalogue approval

Ben has not approved the expected-document rule catalogue. W6I-1 prepares
`docs/contracts/expected-document-rules.json` and the content-addressed
`docs/reports/w6i-expected-document-rules-candidate.json` after W6G and W6H.
`D-W6I-EXPECTED-DOCUMENT-RULES` depends on W6I-1.

The candidate must state, for each rule, the transaction path, expected role,
filer class, permitted SEC form or W3A-approved official-source class,
effective dates, applicability, waiting period, staleness rule, authority and
rule version. Silence is not `not_applicable` and cannot satisfy an expected
role.

The direct approval record is
`docs/reports/w6i-expected-document-rules-approval.json`. No execution task
owns or writes it. It must bind the exact candidate ID and candidate-file
digest. Only a direct Ben act can record `ben_approved`, `ben_rejected`,
`ben_needs_revision` or `ben_pending`. Test output, AI output, review output and
roadmap state cannot approve the catalogue.

W6I-1A reads and verifies the record. It fails closed unless the record is
`ben_approved` for the unchanged candidate. A later rule change creates a new
candidate and makes the prior approval stale. W6I-1A writes a separate
technical closeout. That closeout binds the current candidate and approval file
digests and cannot create a Ben disposition. An open decision with a pending
direct record is valid. An approved decision is valid only with the exact
complete `ben_approved` record.

### Deal Terms public expansion

Ben has not authorised an external producer branch for Deal Terms coverage
beyond the shared 50. A-0009 and the post-A-0010 coordination status keep
`DA-RP` as the public re-release of the shared 50 only. The current producer
programme does not adopt a 250-deal package or a full public-universe package.

`DA-R250` and `DA-RU` therefore remain Deal Storylines planning placeholders
only. They preserve the future interface contract for W12, W13 and W14, but
they are not current PM commitments and cannot count as started, satisfied or
committed producer dependencies.

The approval authority is this heading. `D-DEAL-TERMS-PUBLIC-EXPANSION` is
open and has no dated evidence yet. The decision depends on W12-1 so the exact
request and exact candidate freeze before any external branch is authorised.
The approval candidate must bind the exact W12-1 request, the exact proposed
Precedent Machine branch to authorise, and the exact one-to-one placeholder
mapping for `DA-R250` and `DA-RU`.

If Ben approves, the direct record authorises only that external producer
branch. It does not create a producer commitment and it does not satisfy
`DA-R250` or `DA-RU`. A matching producer commitment must be recorded later,
after approval, before either placeholder can move beyond blocked planning
state. Each later package receipt must still bind its own exact frozen request,
member set and matching post-approval commitment.

If Ben rejects, the direct record must store the exact `ben_rejected`
disposition on the exact candidate. The placeholders stay in planning state,
their placeholder owner and reference fields stay unchanged, and public Deal
Terms expansion remains blocked until a new exact candidate is prepared and
decided.

### Public access and login policy

`D-PUBLIC-PRODUCT-POLICY` is one direct decision with one required case,
public access. Alerts are already approved product scope. W11 owns the
technical default-off alert behaviour, subscription, unsubscribe, delivery
audit and account binding.

The current direct record is `docs/core/PUBLIC-PRODUCT-POLICY.json`, version
`1.0.0`, with status `open`. No execution task owns its approval fields. If
Ben approves it, the record must name `ben-goodchild`, keep
`can_be_satisfied_by_machine` false and use the same date as the ROADMAP
decision. W11-1 must pin the approved policy path, version and recomputed
SHA-256 digest. A changed policy byte makes that binding stale.

### Public corpus inclusion policy

`D-PUBLIC-INCLUSION` stays separate because it governs the 2010-present deal
universe. It cannot be approved before W6F-1 supplies the source-derived SEC
discovery evidence used to define the bounded inclusion and exclusion rule.
The direct record is `docs/core/PUBLIC-INCLUSION-POLICY.json`, version `1.0.0`,
and is currently `open`. Approval requires at least one safe, current evidence
path and digest, direct `ben-goodchild` authority and the same decision date as
ROADMAP. W6F-2 must pin that approved record by version and digest. Tests or AI
output cannot approve it.

### Public-quality technical gate

W11Q is a measured technical gate. It is not a Ben approval lifecycle. W11Q-1
prepares the exact threshold package from completed W8, W9, W10 and W11
closeouts. W11Q-2 validates that package, rejects stale or stub evidence, and
writes one technical closeout that W12 must bind.

The candidate is the exact demonstrated threshold package identified by its
content-addressed `candidate_id`. The closeout must bind that same candidate ID
and the SHA-256 digest of the candidate file bytes as
`candidate_manifest_digest`.

Only `ready_for_w12` with no validation errors can close W11Q. W12 binds that
exact candidate and closeout pair. It cannot use a second candidate, a stale
closeout or stub evidence.

The candidate must bind, by exact path and SHA-256 digest:

- the W8 five-deal approval candidate and closeout artefacts;
- the W9 completion evidence, fixed-50 quality sample, measurements and release
  forecast artefacts;
- the W10 release candidate, smoke results and adversarial closeout artefacts;
- the W11 operations freeze and hostile-proof artefacts;
- the threshold-field set itself, including corpus and module scope,
  machine-blocker classes, module completeness fields, evidence-validity
  fields, legal-review residual fields, search and compare quality fields,
  runtime and alert quality fields, and severity rules.

The candidate must store threshold fields and approval-case IDs even when the
numeric thresholds are still pending proposal or Ben decision. The field set is
fixed before W12 starts. W12 measures against that fixed field set. It does not
change the field set after seeing the results.

An earlier W11Q closeout binding becomes stale if any of these
change:

- any bound artefact path or digest;
- the candidate field set, approval-case set or blocker vocabulary;
- the code, module, data or package identity named in the candidate;
- the W8, W9, W10 or W11 artefact digests used for calibration.

Effect: W11Q-1 prepares the exact candidate, W11Q-2 verifies the exact
candidate and writes the technical closeout, W12 starts only after the W11Q
parent completes, and later public-scale work must bind the exact W11Q
candidate and closeout rather than a looser threshold story.

### Public release approval

Ben has not approved a public release. `D-PUBLIC-RELEASE` stays open until
W14-3 has closed the gate findings and frozen one exact final approval candidate.

The approval record is `docs/reports/public-release-approval.json`. It must bind
the exact candidate ID and the SHA-256 digest of the candidate file bytes. It
must name Ben as reviewer and record a direct `ben_approved`, `ben_rejected`,
`ben_needs_revision` or `ben_pending` disposition. Test output, AI output,
roadmap status and gate success cannot create this decision.

No execution workstream owns or writes the approval record. W14-4 reads it as
an external authority input. W14-4 and milestone M3 cannot close unless the
record is `ben_approved`, matches the unchanged final approval candidate, the
cutover is authorised, and the live release and rollback identities verify.
