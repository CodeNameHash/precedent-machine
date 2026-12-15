# Technical specification

Status: draft for the W2 structural gate. No implementation branch may treat a
draft field name as approved. The invariants below are current requirements.

## Approved private combined-reading amendment, 2026-09-13

The decision in `DECISIONS.md#2026-09-13-combined-private-sale-process-product`
and active `docs/core/PLAN.md` govern the immediate Background-only private work.
They supersede the one-source-unit-per-model-call restriction below for this
scope only. A call may read an explicit ordered set of related admitted passages.
Every evidence quotation still binds to one exact original passage and byte
range. Multiple supporting passages remain separate references. No source-unit
identity, quote verification, correction identity or legal-trust state is weakened.

Source-led and detailed first readings are independent. Their comparison produces
explicit proposed fact changes and event relationships. It does not overwrite
original outputs or infer matching identity from a date or source overlap alone.
The existing occurrence/revision/evidence identities remain authoritative; a
display event groups them without becoming a replacement comment owner. Summary
claims and query answers retain references to exact selected fact revisions.

Meaning-based search and source-grounded question answering are permitted alongside
the existing typed-query path. These are separate capabilities, not a typed
query compiler guessing an unsupported concept. Preserve reviewed/draft and
unknown/failed distinctions. A model meaning-check result is evaluation evidence,
not a human approval. Search does not silently write extracted facts. A fact
correction invalidates affected derived views and marks saved answers stale.

In the initial existing-profile experiment, buyer-origin offers use `bid.proposal`.
Target-origin requested terms use `negotiation.event` with explicit position owner
and recipient in its actors/position text, plus supported calculation records.
Do not treat the saved `bidder` field as evidence of who sent the proposal. This
is a newly explicit extraction instruction, not a rule the old validator enforced.
The shared event account must retain both directions distinctly. Any richer
profile revision requires its own compatibility tests and cannot silently change
the interpretation of saved profile 2.1.0/2.4.0 records.

## System boundary

This repository owns the shared product shell, Sale Process, module
integration, search federation, evidence display, corrections, and programme
administration.

Precedent Machine owns Deal Terms authoring and its internal storage. It
is read-only to this programme. Integration uses released, versioned,
content-addressed packages. There is no shared runtime code, database, CI or
credential.

## Shared identities

An identity is a stable address for an object. It does not change because an
answer changes.

### Deal identity

The proposed canonical deal ID is:

```text
contentId('PUBLIC_MA_DEAL/V1', {
  target_cik,
  announcement_source_key,
  announced_transaction_ordinal
})
```

`announcement_source_key` identifies the first admitted official source that
announces the signed transaction or launched offer. For an SEC filing it is
issuer CIK, accession number and document name. If an official issuer release
precedes the SEC filing, it is the admitted release-byte digest plus its stable
publisher identity. The later SEC source becomes an alias and corroborating
source. The ordinal distinguishes two transactions announced in one document.

An amendment keeps the deal ID. A later bidder's signed transaction or launched
offer gets a different deal ID. A process-group relationship links competing
transactions for the same target. An unsigned proposal stays an action in the
relevant process and does not become a deal merely because it appears in a
Background section.

W2 must test this payload against:

- an original signed transaction from a later competing transaction;
- an amendment from a new transaction;
- a withdrawn bid from the signed deal;
- a changed acquirer or merger subsidiary;
- multiple bids for the same target;
- the same deal described by target and acquirer filings.

Precedent Machine IDs remain recognised aliases. A released package must carry
the shared canonical deal ID and its source-system aliases. This programme does
not silently remint a different deal when an alias changes.

### Document identity

A filing identity uses issuer CIK and SEC accession number. A document within a
filing also uses its SEC document name and governed document role. An immutable
document version identifies the exact admitted bytes by SHA-256.

### Fact identity

An occurrence identifies what the fact is about:

```text
document version + byte span + module + concept + role + ordinal
```

It excludes the answer. A revision identifies the occurrence plus answer,
evidence, state and producer. A changed answer creates a revision and keeps the
occurrence.

## Source admission and evidence

Every external source has:

- a fetch receipt with URL, host, request time, command or producer, response
  status, headers needed for verification, and byte digest;
- immutable admitted bytes;
- an admission result that proves the allowed source and expected identity;
- canonical text and a verified map back to admitted bytes;
- half-open UTF-8 byte ranges `[start, end)` for all evidence.

No downstream module reads unadmitted text. A JavaScript string index is not a
byte offset. Migration from current character positions keeps the old passage
and sends a non-exact relocation to review.

The proof intake permits SEC hosts, approved official party publication hosts,
and approved official regulator hosts. Each publisher has an allowlisted stable
identity and fixture. A redirect or mirror does not inherit approval. W3A owns
the common receipt and admission layer for all three source classes.

## Filing selection and document history

The 50-deal internal proof uses a manually reviewed source manifest. Each
entry fixes the transaction ID, filer CIK, accession, SEC document name, form,
document role, admitted byte digest and any known relationship to another
document. A reviewer opens each selected document. A form name alone is not
proof of its legal role.

The proof manifest distinguishes:

- an amendment to an SEC filing from an amendment to a merger agreement or
  another legal instrument;
- a proxy or tender supplement from a replacement of the complete earlier
  filing;
- identical document bytes filed more than once from a new document version;
- a competing signed transaction from an amendment to the existing
  transaction.

Each proof feature maps to a selected document or a typed not-applicable state.
The proof does not wait for automated EDGAR discovery. No module runs its own
independent SEC search.

After the internal proof, W6F, W6G and W6I automate discovery, transaction
binding, document-role classification, amendment and supersession
relationships, expected-document coverage and live updates. The automated
system must reproduce the reviewed proof manifests before it can replace
manual selection.

W6F discovery must cover recent and historical SEC submissions for target,
issuer, bidder and reporting-person paths. Its governed form-role registry must
classify or explicitly refuse Schedule 14A and 14D-9, Schedule TO, Schedule
13E-3, S-4, F-4, 425, 424B3, EFFECT, 8-K and 6-K families. Unknown forms,
historical-shard gaps and new unbound filers are typed results. Separate SEC
accessions remain separate filing identities even when their admitted bytes are
identical.

W6F-6 must reproduce the exact final W6A 50 source, binding and document-role
set with zero blocking mismatch or refusal. W6G-5A must bind every accepted
version relationship that can change disclosure to exact prior and later
evidence, effective scope and a changed, no-change or blocking effect result.
W6G-6 must reproduce every reviewed relationship and effect in the same 50.

W6H-4 must derive format coverage from the final W6A admission closure. Every
admitted source identity maps exactly once to its actual MIME type, parser path,
matching fixture and supported result. One HTML fixture cannot prove a PDF or
text source.

W6I-1 prepares the expected-document rule catalogue and approval candidate.
W6I-1A cannot run unless the direct Ben record is `ben_approved` for the exact
unchanged candidate. No execution task owns
`docs/reports/w6i-expected-document-rules-approval.json`. Test, AI and review
outputs cannot approve the catalogue. W6I-1A writes a separate technical
closeout that binds the exact candidate and approval digests. A pending direct
record can coexist with an open decision, but it cannot enable execution.

W6I-4 SEC polling uses a durable cursor, overlap window, lease, retry and
historical backfill. A failure or missed window cannot advance the successful
watermark. W6I-4A polls only W3A-approved official party and regulator sources.
W6I-8 closes only on the exact W6A 50 when every governed expected role is
terminal, every required change has invalidation evidence, review is resolved,
and SEC and official-source observation windows contain no gap.

## Fact state and resolution

Every fact uses one state:

- `PRESENT`: value and evidence exist;
- `ABSENT`: a recorded examination scope supports absence;
- `NOT_APPLICABLE`: the fact cannot apply to this deal or document;
- `NOT_EXAMINED`: the source or scope was not checked;
- `FAILED`: the examination failed.

Model output is a candidate. Resolution assigns it to exactly one result:

- resolved;
- review queue, when the concept exists but cannot be certified;
- open world, when evidence exists but the vocabulary has no approved name.

These three result classes are mutually exclusive legal-trust states. A later
publisher, consumer or reviewer may rank or display them, but it must not
collapse one into another or hide a failure, ambiguity or unknown concept by
renaming it.

## Source-unit extraction and provenance

One model proposal may read exactly one admitted source unit at a time. The
same call may not join multiple sections, cells or documents into one implied
evidence scope. Each proposal must carry its own verbatim quote, exact source
unit identity and half-open UTF-8 byte range before candidate resolution can
run.

Exact byte verification is a hard gate before candidate resolution. The
validator must re-slice the admitted UTF-8 bytes for the proposed range and
reject the proposal when the quote, byte range or source unit does not match
exactly.

Classification and extraction provenance must survive every hand-off through
these fixed route constants:

- `rule_classified`;
- `defined_term_anchored`;
- `model_classified`;
- `manifest_assigned`;
- `model_unverified`.

These constants distinguish how the system reached a candidate. They are not
confidence scores and later stages must not merge or rename them.

Governed concept and vocabulary lists are closed and versioned. Model output
cannot extend them. A candidate with no approved mapping enters open world or
review according to the governed resolution rule. It never creates a new
governed concept by assertion.

If an extractor first works in source-unit-local coordinates, exactly one
shared module may convert those coordinates to document-absolute byte ranges.
That module must re-slice the admitted bytes after conversion and reject a
mismatch. No producer, publisher or consumer may mint a second coordinate
system or skip the re-slice check.

## Corrections and legal review

A correction is an append-only overlay on an occurrence or on a governed
absence scope. It records author identity, time, reason, before and after state,
and evidence. It never overwrites the extraction record.

Replay applies accepted overlays after new extraction. If the source occurrence
cannot be matched exactly, the overlay enters review with both old and new
evidence. It is never silently dropped or applied to the nearest answer.

## Module contract

Each module publishes a versioned manifest containing:

- module ID, version and release digest;
- supported concepts and query capabilities;
- deal-level readiness state;
- fact and evidence envelopes;
- correction capability;
- user-interface routes;
- dependencies and minimum compatible shared-contract version.

Every derived published manifest must also carry
`active_w6a_document_release_digest`, the exact W6A document-release digest
used for its document inputs. A missing or mismatched digest makes that
manifest stale and unavailable until a successor replay is verified.

Publication must preserve result class, classification provenance constant,
source-unit identity, verbatim quote, byte evidence and release lineage from
the upstream module record. Publication may add indexes and serving helpers,
but it must not discard or replace that provenance.

The core shell shows a module only when its manifest says that the module is
ready for that deal. Overview facts name their owning module. The shell can show
an important fact without loading the full module interface.

## Deal Terms package

Each released Deal Terms package contains:

- package schema version and package digest;
- canonical deal ID and source aliases;
- admitted agreement document identities and byte digests;
- either the content-addressed admitted byte, canonical-text and source-map
  artefacts, or references from which this repository retrieves those artefacts
  and verifies exact digest equality against its own admission;
- provision occurrences, revisions, typed states and evidence;
- an explicit semantic fact state that keeps absence, non-applicability,
  non-examination and failure distinct from zero and false;
- complete provision source units and an exact admitted SEC document locator;
- a displayable limitation for each approved-limited claim;
- summary, search and comparison index versions;
- producer version and release time;
- explicit release lineage for deterministic activation and rollback;
- readiness and failure information.

The producer has committed through the Git channel to one package schema for
all corpus sizes and to an exporter after its first real V2 run. A-0007
delivered contract draft 3 at package schema version 1.2.0 and a synthetic
package that passes its supplied verifier with 566 checks. It includes
transaction identity, typed fact states, full source units, limitations,
release lineage, transaction cardinality and the immutable
selection/admission split. W2 may seal the consumer contract against draft 3
or a later numbered answer. It must treat every other producer field as
non-existent.

The shared proof corpus contains exactly 50 transaction IDs. It can contain
more than 50 agreement documents because amendments and other required
agreements retain the transaction ID but have separate document keys. The
approved transaction selection, not the current document set, defines the
stable corpus ID.

## Opinion and projection identities

An opinion occurrence identifies the deal, opinion document or disclosure
section, adviser, opinion date, board recipient and opinion ordinal. Each
analysis used by that opinion is a separate typed child occurrence. Examples
are selected public companies, selected transactions, discounted cash flow and
premiums paid. Ranges, assumptions and selected sets are revisions with direct
evidence. They are not flattened into one opinion summary.

A projection set occurrence identifies the deal, source document version,
preparer or provider where disclosed, as-of date, delivery event and ordinal.
Each metric and period is a child fact. A change record links two projection
set occurrences and states which disclosed values, periods or assumptions
changed. One disclosed set is a valid result. The system does not infer an
earlier undisclosed version.

An adviser-form reference is a separate admitted document with its own version
and evidence. Form comparison links a deal opinion or disclosure occurrence to
an exact form version and governed comparison rule. This lets later drafting
reuse the same facts without making the form library part of the extraction
identity.

The importer verifies the package without contacting Precedent Machine. Missing,
unsupported, stale or corrupt packages cannot appear ready. Rollback selects a
previous verified package digest.

## Query contract

A federated query sends a typed request to module-owned indexes. Each result
contains module, concept, occurrence, revision, fact state, evidence, release and
comparability basis. The core router does not reinterpret a module's legal
meaning.

Natural-language compilation produces the typed request or a typed refusal. It
does not fill missing concepts with a nearest guess.

## Closing Status

The product reports last disclosed Closing Status, not unknowable actual
status. Each Closing Status result has an observation time, allowed source,
evidence, and stale-state rule.

The initial allowed source classes are SEC filings and exhibits, official party
press releases admitted with receipts, and official regulator publications.
Whether a filing or approval is legally required is a governed rule with source
and jurisdiction. The technical state does not infer legal requirement from the
absence of a filing.

The closing-condition set for the proof is narrow: filing effectiveness,
stockholder vote or tender completion, HSR, and specifically named regulatory
approvals disclosed in the filing or other allowed source. It excludes MAE
conditions, ordinary-course covenants, general agreement closing conditions,
and broad legal conclusions about whether all conditions to closing are
satisfied.

## Overview conflict attention

Overview conflict attention does not create a second conflict extractor. Sale
Process owns conflict classifications through ST-007. W6E consumes the released
ST-007 conflict classification for Overview attention state and preserves its
owner, release identity, typed state, evidence and ambiguity or unavailable
state. Correction routes back to Sale Process.

## Security

The internal proof has authenticated users, reviewer identity, and roles. Every
private read, mutation, review, correction, administrative action and cron route
fails closed when authentication or its configuration is absent.

Public EDGAR facts and later private drafting data use separate data boundaries.
Private drafting requires a separate enterprise design for privilege, GDPR,
retention, audit, tenancy and model-provider controls.

## Approval candidate identity

An approval candidate is a frozen review input. It has two different digests:

- `candidate_manifest_digest`: SHA-256 of the candidate JSON file bytes.
- `candidate_id`: SHA-256 of one stage-specific canonical identity payload.

The validator must recompute both values. It rejects a stale manifest digest,
a missing candidate ID, a stale candidate ID, or a candidate that uses the
wrong stage identity shape.

The canonical identity payload uses compact `JSON.stringify(...)` over an
explicitly ordered normalised object:

- W1, `W1_SCOPE`: one ordered object with:
  - `prototype_artifacts`, the ordered array of `{ path, digest }` pairs for
    the demonstrated W1-2 review package. It must contain exactly the review
    note, the programme page and stylesheet, the workflow route and stylesheet,
    and the static Metsera preview. Order is preserved as written in the
    manifest.
  - `proof_features_artifact`, exactly `{ path, digest }`, and the path must be
    `docs/core/FEATURES.json`.
  - `proof_feature_statuses`, the sorted proof-horizon feature `{ id, status }`
    rows from the referenced `FEATURES.json`. The manifest records this same
    sorted list. The validator recomputes it from live register bytes and
    rejects a mismatch.
  - `required_case_ids`, the sorted fixed set of 17 technical W1 cases.
  - `ben_review_case_ids`, the sorted set of 16 scope and interface cases that
    require a direct Ben disposition. The real internal sign-in and session
    boundary remains in `required_case_ids` as a mechanical team requirement,
    but it is not a Ben product judgement.

  Every referenced path must be a normal repository-relative path to a regular
  file. The validator rejects absolute paths, path escape, symbolic links and
  missing files. It recomputes every artefact digest from the current file
  bytes before it computes the candidate ID. W1-3 may freeze the live status
  set, including `proposed` rows, as review input. W1 and W1-4 close only when
  every proof-horizon feature is `approved` or `retired`.
- W8, `W8_FIVE_DEAL`: an object with:
  - `deal_ids`, sorted ascending, exactly five unique deal IDs;
  - `workflows_artifact`, exactly `{ path, digest }`;
  - `readiness_matrix_artifact`, exactly `{ path, digest }`;
  - `measurements_artifact`, exactly `{ path, digest }`;
  - `forecast_artifact`, exactly `{ path, digest }`;
  - `adversarial_review_artifact`, exactly `{ path, digest }`;
  - `closeout_artifact`, exactly `{ path, digest }`;
  - `run_receipt_artifacts`, an array of `{ path, digest }` references for any
    run receipts carried into final W8 approval;
  - `code_release_identities`, sorted by `id`, each item `{ id, digest }`;
  - `data_release_identities`, sorted by `id`, each item `{ id, digest }`;
  - `module_release_identities`, sorted by `id`, each item `{ id, digest }`;
  - `required_workflow_case_ids`, sorted ascending, derived from required
    approval-case rows only;
  - `closeout_state`, exactly `pass`.
- W10 uses two content-addressed identities:
  - W10-1 writes the immutable build at
    `docs/reports/internal-proof-release-candidate.json`. Its canonical payload
    follows `docs/reports/w10-frozen-build.schema.json`. It binds the exact code
    commit, safe repository release artefacts, live FEATURES bytes, the fixed
    approval-case catalogue, canonical W6A selection, W9 frozen universe,
    tranche plan, processing ledger, review ledger, completion evidence,
    proof-feature readiness, typed DA-I50 milestone evidence and the DA-R50
    package receipt.
  - W10-4 writes the approval candidate at
    `docs/reports/internal-proof-release-approval-candidate.json`. Its canonical
    payload follows `docs/reports/w10-final-approval-candidate.schema.json`.
    It binds the immutable build plus W9 completion, both external evidence
    classes, smoke, structured adversarial results, the schedule reserve,
    workflow results, the exact demonstrated runtime and the technical closeout. The W10 approval record
    binds this second candidate.

The immutable build derives its 50 deal IDs from the included members in valid
W9 completion evidence. The same set must appear in the canonical W6A selection,
W9 plan and ledgers, feature-readiness record and all downstream W10 records.
The validator rejects an invented 50, an alias-only 50, a missing member, a
duplicate member, an extra member or any non-`ready` W9 member.

Required proof features are the live `FEATURES.json` rows whose horizon is
`proof` and status is `approved`. The readiness record must contain the exact
Cartesian product of those feature IDs and the governed 50 deal IDs. Each pair
has state `ready` and a safe evidence path with a recomputed digest. A candidate
cannot define a smaller required-feature set.

`docs/reports/w10-approval-case-catalogue.v1.json` contains 14 fixed required
cases: Overview, Documents, Deal Terms, Sale Process, Opinions and Projections,
Management and Interests, Search, Comparison, Evidence, Corrections, Closing
Status, Admin, Security and whole-corpus integrity. Smoke, workflow and runtime records
must contain their exact applicable case sets with no omissions or duplicates.

DA-I50 and DA-R50 are different evidence classes. DA-I50 is a typed producer
feature and internal-cutover gate receipt. It is not a package. A-0009 requires
a passed outcome, producer commit SHA and branch, governing record path, schema,
record ID, byte count and SHA-256, the same evidence digest, and any superseded
milestone receipt. DA-LG receipts also carry `ben_approval_id`. DA-R50 is a
package delivery receipt whose member set must equal the W9 frozen 50. Its
permitting-gate bindings must be exactly DA-C50, DA-I50 and the 50-deal DA-LG
rerun.

Every W10 artefact path is a safe repository-relative path. The validator rejects
path escape, symbolic links and missing files and recomputes the file digest.
The runtime receipt must report the same code commit and exact release artefact
identities as the immutable build. The technical closeout recomputes readiness,
finding and workflow summaries from their source records. It can state only
`ready_for_ben_approval` or `blocked`; it cannot create a Ben disposition.

W8 and W10 do not fall back to `prototype_artifacts`. They may omit
`prototype_artifacts` if and only if they satisfy their own stage identity
shape.

Roadmap foundation lock is the durable lock for the current adversarial pass.
It is not W1 product approval. It does not require all proof features or the
current W1 candidate. Those belong to W1 scope or candidate close, not
foundation lock. A locked roadmap therefore requires:

- the PASS programme plan-lock record;
- the exact next-runnable checked leaves only: `W0A`, `W0P`, and `W1-1`.

`W1-2`, `W1-3`, and `W1-4` are checked just in time before assignment because
they are later sequential W1 execution leaves. `W2R` is a later shared-contract
structural closeout before W3 and later implementation waves start. It is not
the roadmap foundation-lock reviewer.

## Offline and paid-run behaviour

`CI=true` actively blocks unapproved network access. Tests replay recorded
sources and model responses. A live run is an explicit command. Its dry run
reports the document set, model, proposed call count and estimated spend before
any paid call.

### Recorded AI evaluations

An AI evaluation may test deterministic product output against a fixed rubric.
It is machine evidence, not legal authority or Ben approval. Gate-relevant
evaluations use an injected provider and a recorded response. Each record pins
the candidate, provider, model, prompt, rubric, input, output, raw response and
evaluator commit by identity or SHA-256 digest. The same recorded response is
replayed at least twice. Any different replay hash is drift and fails the
evaluation.

Changing a prompt, rubric, fixture set or evaluator creates a new evaluation
record. An earlier record is not overwritten. Source text is treated only as
quoted input data. Model output cannot create an approval disposition, even if
the source or model output contains approval language. Records validate against
`docs/core/AI-EVAL-RECORD.schema.json` and have
`can_satisfy_approval: false`.

### Candidate-bound product approval

W1, W8 and W10 use separate candidate manifests and approval records. The
candidate ID is stage-specific. It is the content-addressed identity of the
demonstrated build or release input for that stage. For W1, it binds the ordered
repository artefact paths and their recomputed file digests, the live
proof-feature bytes and status rows, and the full sorted case catalogue content.
For W8 and W10, it binds the canonical stage fields listed above. It is not the digest of the
entire candidate manifest. The candidate manifest digest separately binds the
full file bytes, including authority references and required demonstrated
cases. A changed manifest byte creates a new candidate manifest digest. A
changed canonical identity payload creates a new candidate ID. Either change
makes the earlier approval binding stale. For W1, a pending direct record that
binds earlier bytes is reported as `pending_stale`. It remains a visible block
on W1-4 and cannot close the decision. It does not make the programme invalid
before Ben reviews the new candidate. A non-pending direct record with either
stale binding fails closed. Pending W1 records still validate every current
Ben-review case and its required flag. A row for a current mechanical-only
case is reported by exact ID as an obsolete migration row only while the record
is pending and stale. Any invented row, missing Ben-review row or changed
required flag fails validation. Ben must replace the direct record before it
can become current.

Only a direct Ben decision recorded in `docs/core/DECISIONS.md` can populate a
`ben_approval` record. Delivery agents produce worked examples, readiness
evidence and an approval request. They cannot infer or generate the decision.
The approval record validates against
`docs/core/APPROVAL-RECORD.schema.json`. Automated checks and AI evaluations
use separate result fields and cannot satisfy this record. Ben dispositions
are `ben_approved`, `ben_rejected`, `ben_needs_revision` and `ben_pending`.
Recorded AI evaluation results are `pass`, `fail` and `error`.

Candidate creation and direct approval verification are separate leaf tasks.
W1-3 creates the W1 candidate, then W1-4 requires
`D-W1-SCOPE-INTERFACE`. W8-4A creates the five-deal candidate, then W8-4B
requires `D-W8-FIVE-DEAL-APPROVAL`. W10-4 creates the internal-proof
candidate, then W10-5 requires `D-W10-INTERNAL-PROOF-APPROVAL`. No execution
leaf owns `w1-approval-gate.json`, `five-deal-gate-approval.json`,
`internal-proof-release-approval.json` or
`public-release-approval.json`. The same rule protects
`sale-process-taxonomy-approval.json`, `proof-corpus-50-approval.json`,
`deal-terms-public-expansion-approval.json`, `PROOF-QUALITY-POLICY.json`,
`PUBLIC-PRODUCT-POLICY.json` and `PUBLIC-INCLUSION-POLICY.json`. The closing
leaf can only read and verify the matching direct authority record.

W3B-0 prepares the versioned Sale Process taxonomy catalogue, exact worked
passages and content-addressed taxonomy candidate. The separate direct record
at `docs/reports/sale-process-taxonomy-approval.json` uses stage
`SALE_PROCESS_TAXONOMY`. It binds the exact candidate ID and file digest. The
central validator recomputes every catalogue, worked-passage and source digest.
W3B-3, W3B-8 and W3B-9 cannot publish governed classifications unless that
direct record is complete and `ben_approved` for the unchanged candidate.

### Measured public-scale quality gate candidate

This W11Q gate is distinct from the direct four-case internal-proof policy at
`docs/core/PROOF-QUALITY-POLICY.json`. W11Q derives new public-scale thresholds
from completed W8 through W11 evidence, so it keeps a content-bound candidate
and a separate technical closeout only.

W11Q uses the same candidate-bound pattern, but with two child tasks and no
separate Ben decision. W11Q-1 writes:

- `docs/reports/public-quality-gate-candidate.schema.json`, the exact candidate
  shape for the public-quality gate;
- `docs/reports/public-quality-gate-candidate.json`, the digest-bound candidate
  for the exact W8, W9, W10 and W11 evidence set.

The W11Q candidate must bind:

- exact `{ path, digest }` references to the W8, W9, W10 and W11 artefacts used
  for calibration;
- the fixed threshold-field set for corpus and module scope, blocker classes,
  module completeness, evidence validity, legal-review residuals, search and
  compare quality, runtime and alert quality, and severity rules;
- the exact approval-case set for the public-quality technical gate; and
- calibrated numeric threshold proposals derived from the completed W8 through
  W11 evidence, with recorded derivation basis for each proposal.

W11Q-1 must calculate and record those numeric proposals from the evidence when
the task runs. It must not guess them and must not leave them for W12 to set
after measurement.

W11Q-2 verifies that the exact candidate, threshold set, governed W8 through
W11 closeouts and named identities still match current bytes. It writes the
technical closeout at
`docs/reports/public-quality-gate-closeout.json`. That closeout can state only
`ready_for_w12` or `blocked`. It cannot create a Ben disposition. The earlier
`docs/reports/public-quality-gate-proposal-2026-09-04.md` note is historical
context only. It is not current authority.

For W11Q, a technical closeout becomes stale if any of these change:

- any bound artefact path or digest;
- any threshold field or approval-case id;
- any calibrated numeric proposal or recorded derivation basis; or
- any named code, module, data or package identity carried by the candidate.

W12 starts after the W11Q parent only. Because W11Q-2 cannot complete until
the exact candidate validates and the closeout is current, W12 cannot start
before the technical gate closes. W12-1 must bind the exact validated
candidate and W11Q-2 closeout. A different candidate or a stale closeout fails
closed.

For `DA-R250` and `DA-RU`, the delivery receipt carries a `request_binding`
with the exact repository-relative request path and SHA-256 digest. Consumer
validation recomputes that digest. A receipt for a different request cannot
close the external dependency even when its package member count is correct.

## W2 items still to seal

- approval or amendment of the proposed canonical deal identity payload and
  alias rules after fixture testing;
- exact JSON schemas and version negotiation;
- exact module and concept IDs;
- source-map representation and migration procedure;
- readiness thresholds and review roles;
- authentication provider and role names;
- query relevance and factual-quality thresholds.

Seal these items through an adversarial review before broad implementation.
For W8, each referenced artefact path must be a safe repository-relative path.
The validator resolves the file inside the repository root, rejects path escape
and symbolic links, recomputes the file digest from current bytes and rejects a
stale digest.

For W6A, `docs/reports/w6a-manifest-pilot.json` is the retained-five measured
receipt. Its `receipt_id` is the SHA-256 of the canonical JSON object payload
with `receipt_id` removed, not the exact stored-file bytes. When ROADMAP marks
`W6A-3P` complete, the central validator must require that receipt, recompute
its bound digests, pilot medians, pilot maxima, totals and formula outputs, and
then require exact equality for `W6A-3P`, `W6A-3`, `W6A-4` and parent `W6A`
ranges. The parent formula is
`max(W6A-1, W6A-2) + W6A-3P + W6A-3 + W6A-3A + W6A-4 + W6A-4A + W6A-5`.
W6A-4A adds 1-2 fixed days after review. It writes a content-addressed
exact-50 candidate that binds the selection, source manifest and review ledger.
The separate direct approval uses stage `PROOF_CORPUS_50`. W6A-5 verifies the
current candidate and approval into `proof-corpus-50-closeout.json`. The
historical proof-corpus proposal, tests and AI evaluation cannot satisfy this
decision.

The internal-proof quality rules use one direct core policy record at
`docs/core/PROOF-QUALITY-POLICY.json`. It contains four stable case IDs:
factual accuracy, required-field completeness, review queue and query quality.
Only direct Ben fields in that record can approve `D-PROOF-QUALITY`. W8-1 must
copy the exact `policy_id`, `policy_version`, path and current SHA-256 digest
into its workflow matrix. Tests and AI results can measure the rules but cannot
approve or change the policy record.

Public access and login use one direct core record at
`docs/core/PUBLIC-PRODUCT-POLICY.json`. It covers unresolved public-route
authentication, account-scoped access and explicit allowlisting only. Alerts
are already approved product scope. W11 owns defaults, subscription safety,
unsubscribe, delivery audit and account binding. The 2010-present corpus rule
stays separate at `docs/core/PUBLIC-INCLUSION-POLICY.json`. That record can be
approved only after it binds current W6F-1 discovery evidence. W6F-2 must pin
the approved inclusion policy before generating governed public candidates.

W8 is a measured gate, not a collection of self-reported status files. Each
W8 child must publish and test a closed JSON schema for the artefacts it owns.
The final candidate validator must compile those canonical schemas and then
recompute these rules independently:

- The workflow artefact contains exactly five unique approved deal IDs. Its
  cases use unique `case_id` values and valid `approval_case_id` values. The
  matrix covers Overview, Documents, Deal Terms, Sale Process, Opinions and
  Projections, Management and Interests, Closing Status, Search and Comparison,
  Evidence and Corrections, and Security denial. Each module has normal, difficult and
  correct-refusal coverage.
- Each workflow case binds its expected outcome and exact evidence input. A
  matching content-addressed run receipt records the actual outcome, producer
  identity, code identity, input digests and output digests. Empty receipt
  lists and receipts that do not cover every case fail.
- The readiness matrix covers the exact five deals across every required
  module. Each cell binds its supporting run receipt and uses only governed
  terminal states. A typed refusal can satisfy only a case designed to test
  correct refusal. It cannot make an otherwise missing module ready.
- W8-4A independently recomputes the correction and review matrix. The matrix
  must contain exactly these producer classes: W6A documents, W3B Sale Process,
  W6B Closing Status, W6C Opinions and Projections, W6D Management and
  Interests, W6E Overview and external W4 Deal Terms. It must bind each class
  to its evidence and release lineage, prove that a stale derived release is
  hidden or `dependency_blocked`, and prove that only a verified successor
  release becomes visible. A missing producer class, self-declared substitute,
  stale-release matrix, or absent successor proof fails the candidate.
- Measurements are derived from the run receipts and review records. They
  carry the numerator, denominator, unit, basis and evidence references for
  each approved quality case. Empty or arbitrary `measured_values` fail.
- Forecast inputs are recomputed from the measured processing, review and
  repair work. They cannot be free-form estimates or duplicate reserve.
- The adversarial result is structured evidence. It names the independent
  reviewer and every finding, severity, affected case, disposition and repair
  evidence. The closeout recomputes the finding counts and quality thresholds.
  It can pass only with no open critical, high or medium finding.
- The approval candidate is content-addressed over the exact workflows,
  receipts, readiness matrix, measurements, forecast, adversarial result and
  closeout. Direct approval binds that candidate. A later byte change makes
  the approval stale.

Every referenced W8 artefact must carry the same exact five-deal set. The
central validator must reject duplicate rows, missing modules or cases,
unknown states, stale digests, unbound receipts, self-reported measurements,
unrecomputed finding counts and a Markdown-only review.

## Public-scale external package and release contracts

DA-RP is the public re-release of the shared 50 only. It does not supply Deal
Terms coverage for W12 or W13.

W12-1 freezes exactly 250 unique transaction IDs in
`docs/reports/w12-frozen-sample.json`. It binds the exact W11Q candidate and
technical closeout, then writes `docs/reports/w12-deal-terms-package-request.json`
for DA-R250. Both records bind each other through safe repository-relative
paths and recomputed SHA-256 digests. W12-2 writes
`docs/reports/w12-deal-terms-package-binding.json`. The binding must reference
the unchanged request and delivery receipt. The receipt package must contain
exactly the frozen 250 IDs. A missing ID, extra ID, stale digest or DA-RP
substitution blocks W12.

W13-1 freezes the governed public universe before DA-RU starts. Its tranche
plan can therefore contain no DA-RU delivery pin. It writes
`docs/reports/w13-deal-terms-package-request.json`, which binds the frozen
universe digest and the exact included-member set. W13-3, not W13-1, requires
DA-RU. The completion evidence must bind the DA-RU receipt and prove that its
package contains exactly every included universe member. The W13 plan remains
bound to the pre-delivery universe and tranche partition.

DA-R250 and DA-RU are Deal Storylines planning placeholders only. They do not
name adopted Precedent Machine milestones today. Ben must first authorise a
later public Deal Terms producer branch, and PM must later adopt matching package
deliveries, before either placeholder can count as a satisfied or committed
external dependency. Their consumer rules fail closed. The package request,
receipt and frozen member set must agree exactly. Updating the later producer
name must not weaken this equality rule.

W14 uses these machine-readable records:

- `public-release-candidate.json` binds W11, W12, W13 completion and the DA-RU
  receipt by safe path and recomputed digest;
- `public-release-rollback.json` binds the exact candidate and a tested rollback
  commit plus evidence;
- `public-release-gate.json` binds the candidate and rollback and records the
  structured adversarial result;
- `public-release-closeout.json` binds the unchanged candidate, rollback and
  gate records and recomputes open-finding totals;
- `public-release-approval-candidate.json` freezes the final post-repair
  candidate that Ben reviews;
- `public-release-approval.json` records Ben's direct decision on that final
  candidate and is owned by no execution task; and
- `public-release-verification.json` binds the approved candidate, authorised
  cutover, live release identity and rollback identity.

W14-1 cannot complete without both candidate and rollback. W14-2 cannot
complete without a passing gate. W14-3 cannot complete while a critical or high
finding remains open and must freeze the exact final approval candidate. W14-4
cannot complete without `D-PUBLIC-RELEASE`, a direct `ben_approved` record for
the same approval-candidate bytes and a passing live verification record. AI
output, test output and roadmap status cannot satisfy the approval.
