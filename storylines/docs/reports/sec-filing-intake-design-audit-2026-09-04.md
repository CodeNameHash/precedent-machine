# SEC filing intake design audit, 2026-09-04

Status: read-only design audit of post-internal-proof filing intake.

Scope: SEC filing discovery, source admission, amendment handling, document review, and later automation boundaries after the fixed 50-deal internal proof.

## Evidence reviewed

- Current core contracts:
  - `docs/core/TECHNICAL-SPEC.md`
  - `docs/core/PRODUCT.md`
  - `docs/core/DECISIONS.md`
  - `docs/core/FEATURES.json`
  - `docs/core/ROADMAP.json`
- Current workstreams:
  - `docs/workstreams/W6A*.json`
  - `docs/workstreams/W6F*.json`
  - `docs/workstreams/W6G*.json`
  - `docs/workstreams/W6I*.json`
  - `docs/workstreams/W11.json`
  - `docs/workstreams/W14.json`
- Current implementation seams:
  - `scripts/edgar-fetch.js`
  - `scripts/edgar-watch.js`
  - `lib/edgar.js`
  - `lib/ingest.js`
  - `lib/locate-sections.js`
  - `lib/normalize.js`
  - `lib/classify-paragraphs.js`
  - `lib/server/filing-text.js`
- Founding brief in git history:
  - `git show 2e63f5d:docs/spec/PLAN.md`
  - `git show 2e63f5d:docs/spec/wp/WP2-ingest.md`
  - `git show 2e63f5d:docs/spec/wp/WP10-chronology-reviewer.md`
- Permitted Precedent Machine coordination material only:
  - `/Users/bengoodchild/precedent-machine-deal-terms-coord/docs/codex-program/handoffs/deal-terms/PROTOCOL.md`
  - `/Users/bengoodchild/precedent-machine-deal-terms-coord/docs/codex-program/handoffs/deal-terms/PINS.md`
  - `/Users/bengoodchild/precedent-machine-deal-terms-coord/docs/codex-program/handoffs/deal-terms/outbox/A-0008-sealed-ten-selection-input.md`

## Executive view

The current programme boundary is sound.

- The first 50 deals are still a manual, reviewed filing-manifest problem.
- Post-proof automation is correctly split into:
  - discovery and binding, `W6F`
  - amendment and supersession graphing, `W6G`
  - completeness, review, polling and replay, `W6I`

The main design risk is not scope drift. The main risk is silent collapse of three different questions into one machine step:

1. did we discover the filing,
2. did we bind it to the right transaction,
3. did we decide the filing member or exhibit has the right legal role.

The current core docs usually keep those separate. The old live code does not. The later decomposition must keep them separate all the way through public-scale review and alerts.

## 1. Fixed 50 proof corpus versus later automation

The current contracts are clear that the internal proof and public-scale automation are different stages.

Proof stage, manual:

- `docs/core/TECHNICAL-SPEC.md` says the 50-deal internal proof uses a manually reviewed source manifest.
- `docs/core/DECISIONS.md` says each proof deal must have exact filer CIKs, accessions, SEC document names, document roles and known amendment relationships before extraction.
- `docs/workstreams/W6A.json` and children split this into:
  - schema and validator, `W6A-1`
  - fixed 50 selection ledger, `W6A-2`
  - manual filing and exhibit selection, `W6A-3`
  - review outcomes and exclusions, `W6A-4`
  - downstream manifest handshake, `W6A-5`

Automation stage, after internal proof:

- `docs/core/TECHNICAL-SPEC.md` assigns later automation to `W6F`, `W6G`, and `W6I`.
- `docs/core/FEATURES.json` maps this to:
  - `CORE-008`, automated SEC filing discovery and amendment classification
  - `CORE-009`, automated filing completeness and live updates

This split also matches the founding brief. In `docs/spec/PLAN.md` and `docs/spec/wp/WP2-ingest.md`, the early design assumed EDGAR watch and fetch from day one. The current programme has deliberately moved that automation after proof. That is a good change, not drift.

## 2. Filing families that later automation must support

The founding WP2 and the current locator code agree on the filing-family set.

Required filing paths:

- target-filed proxy family:
  - `DEFM14A`
  - `PREM14A`
  - `DEFR14A`
  - `DEFA14A`
- tender recommendation family:
  - `SC 14D9`
  - `SC 14D9/A`
- majority-consent information statement family:
  - `DEFM14C`
  - `PREM14C`
- issuer-filed registration family:
  - `S-4`
  - `S-4/A`
  - `F-4`
  - `F-4/A`
  - `S-4MEF`
- opposition or contested path family:
  - `DFAN14A`
  - `PREC14A`
  - `DEFC14A`
  - related opposition variants already listed in `lib/locate-sections.js`

Evidence:

- Founding brief, `git show 2e63f5d:docs/spec/wp/WP2-ingest.md`
- Current locator families in `lib/locate-sections.js`
- Current watch forms in `scripts/edgar-watch.js`

Recommendation:

- Later automation should define the filing family as a first-class field on discovery records.
- It should not derive downstream expectations from raw `form_type` alone.
- `DEFA14A` and similar supplements need a family and a role in the graph, not only a filing row.

## 3. Amendment and supersession rules

The current programme has the right high-level distinctions. These must stay hard boundaries.

The system must keep separate:

- filing amendment, for example one later `DEFM14A` amending an earlier proxy filing
- filing supplement, for example `DEFA14A` or a tender supplement that updates but does not replace all earlier disclosure
- instrument amendment, for example `Amendment No. 1` to a merger agreement
- restatement, where a later document replaces the legal instrument text
- duplicate-byte repeat, where the same bytes are filed again under a different filing or member identity
- temporal effect, meaning which document or disclosure is operative for a specific question at a specific time

Evidence:

- `docs/core/TECHNICAL-SPEC.md`
- `docs/workstreams/W6A.json`
- `docs/workstreams/W6G.json`
- `docs/workstreams/W6A-1.json`
- `docs/workstreams/W6A-4.json`

Important nuance:

The PM pin set in `A-0008` shows all ten sealed agreement rows with `amendment_status: "NOT_EXAMINED"`. That means later DS automation must not treat producer input as already classified amendment truth. It must preserve not-examined and unresolved states cleanly.

Recommendation:

- `W6G` is the right owner for machine amendment and supersession logic.
- `W6I` should consume `W6G` outputs as machine candidates and still allow review correction of relationship classification.
- Alerts in `W11` should never trigger from a raw later filing alone. They should trigger from a released document-state change after `W6G` and `W6I` have reduced it.

## 4. Source admission evidence boundary

The current contract is strict and correct: `W3A` owns source admission.

Required admission record:

- fetch receipt
- immutable admitted bytes
- admission result
- canonical text
- verified source-map back to admitted bytes
- half-open UTF-8 byte ranges for evidence

Evidence:

- `docs/core/TECHNICAL-SPEC.md`
- `docs/workstreams/W6F.json`
- `docs/workstreams/W6F-1.json`

Current implementation gap:

- `scripts/edgar-fetch.js`, `scripts/edgar-watch.js`, `lib/edgar.js`, and `lib/ingest.js` are older direct-fetch seams.
- They fetch and ingest filings, but they do not implement the later W3A admission contract.
- `lib/ingest.js` still treats unchanged content by `content_hash` and inserts `filing_versions`, but this is not the same thing as a governed admission receipt.
- `lib/server/filing-text.js` still works from character offsets and storage fetch windows. It is useful for UI evidence display, but it is not itself the admission layer.

Recommendation:

- Reuse the HTTP and parsing seams from the current code.
- Do not reuse the current persistence contract as the public-scale admission contract.
- Any later automation child that reads SEC bytes should do so through one W3A-owned helper seam, not `fetchText()` or `getSubmissions()` directly.

## 5. Human review requirements after proof

The later stage still needs human review. Automation narrows the queue. It does not remove it.

Three review classes are distinct:

1. binding review
   - the filing could map to more than one transaction
   - or the deterministic basis is insufficient

2. document-role review
   - the filing or exhibit is found, but the machine cannot safely decide whether it is, for example, the operative merger agreement, an amendment, a support agreement, or only a supplement

3. completeness review
   - the machine cannot tell whether the expected document set is complete for the transaction path

Evidence:

- `docs/workstreams/W6F-3.json` keeps final filing-to-deal binding separate from legal document-role review
- `docs/workstreams/W6F-4.json` keeps intra-filing discovery separate from legal document-role decisions
- `docs/workstreams/W6I.json` routes unresolved coverage and classification cases into review
- `docs/workstreams/W6A-4.json` sets the proof-era model for typed outcomes: included, excluded, duplicate, wrong_deal, unsupported_source, source_missing

Recommendation:

- Later review queues should preserve separate queue reason codes for:
  - binding_ambiguous
  - binding_insufficient_basis
  - role_ambiguous
  - role_conflicting
  - expected_document_missing
  - expected_document_still_absent
  - history_conflict
- One generic "needs review" state will be too weak for replay, reporting, and alert suppression.

## 6. Technical reuse opportunities

The repo already has useful seams that should be reused in later automation work.

Good reuse candidates:

- `lib/edgar.js`
  - SEC submissions fetch
  - primary-document URL construction
  - bounded retry pattern
- `lib/ingest.js`
  - immutable-version habit
  - no-op on unchanged content
  - ingest logging pattern
- `lib/normalize.js`
  - deterministic HTML normalisation
  - heading synthesis for older and awkward filings
- `lib/locate-sections.js`
  - family-aware section locator
  - TOC versus body disambiguation
  - repeated-section handling
- `lib/classify-paragraphs.js`
  - cheap paragraph triage
  - extractable versus non-extractable separation
- `lib/server/filing-text.js`
  - range-window evidence loading for large filings

Reuse with caution:

- `scripts/edgar-watch.js`
  - useful form-family list
  - not yet safe as the later shared polling contract
- `scripts/edgar-fetch.js`
  - useful operator tool
  - not the later admission or discovery-ledger contract

Do not reuse as-is for later public-scale truth:

- any character-offset assumption as a substitute for admitted byte spans
- any recent-submissions-only lookup as a substitute for exact accession recovery

Evidence:

- `lib/edgar.js`
- `lib/ingest.js`
- `lib/normalize.js`
- `lib/locate-sections.js`
- `lib/classify-paragraphs.js`
- `lib/server/filing-text.js`
- `docs/workstreams/W6F-1.json`

## 7. Current design strengths

The current design already fixes several mistakes in the founding plan.

1. manual first 50
   - The founding plan assumed ingest automation early.
   - The current plan correctly blocks that for proof and uses reviewed manifests first.

2. explicit separation of binding from role review
   - `W6F-3` and `W6F-4` keep these separate.

3. exact older-accession recovery
   - `W6F-1` now names the recent-submissions window problem explicitly.
   - This was a real gap in the older code and old WP2 path.

4. replay against reviewed truth
   - `W6F-5` is the right proof that automation has earned authority to replace manual search.

5. amendment and supersession are not collapsed
   - `W6G` preserves filing amendment, instrument amendment, supplement, duplicate bytes, and temporal effect as different machine facts.

## 8. Exact recommendations for later workstream decomposition

The existing `W6F`, `W6G`, and `W6I` split is mostly right. The later implementation should keep this exact responsibility map.

### Recommended decomposition, confirmed

`W6F`, discovery and transaction binding

- `W6F-1`
  - discovery receipt capture
  - filing and filing-member candidate ledger
  - exact older-accession recovery
- `W6F-2`
  - deterministic transaction candidate generation
- `W6F-3`
  - final filing-to-deal binding or typed refusal
- `W6F-4`
  - deterministic intra-filing document discovery
- `W6F-5`
  - replay against reviewed proof manifests

`W6G`, amendment and supersession graph

- relationship contract
- filing amendment or supplement classification
- instrument amendment or restatement classification
- duplicate-byte detection
- temporal-effect graph assembly
- replay comparison against reviewed proof labels

`W6I`, document operations and review

- expected-document rules
- review queue
- affected-module invalidation
- incremental polling
- replay and rollback
- varied-deal completeness proof

### Recommended additions to the later child contracts

These are recommendations for later edits, not changes made here.

1. `W6F-1` should require a first-class `discovery_path`
   - values should include:
     - `recent_submissions`
     - `filing_index`
     - `archive_accession_lookup`
     - `intra_filing_member_index`

2. `W6F-4` should require first-class member identity fields
   - SEC document name
   - SEC sequence
   - member kind, primary or exhibit
   - candidate slot, if any

3. `W6G` should expose relationship confidence as typed machine status, not free prose
   - `classified`
   - `ambiguous`
   - `not_examined`
   - `review_corrected`

4. `W6I-2` and `W6I-7` should explicitly separate review classes
   - binding review
   - role review
   - history review
   - completeness review

5. `W6I-4` polling should record expected-still-absent observations as first-class rows
   - not only "nothing new found"
   - this matters for alerts and stale-state explanations

6. `W11` alerts should consume only released `W6I` outputs
   - not raw `W6F` discovery events
   - not raw `W6G` candidate relationship events

7. `W14` should include one public gate check for false amendment collapse
   - a filing amendment must not be served as an instrument amendment
   - a supplement must not silently replace the operative earlier filing

## 9. Specific later-state machine requirements

The later design should keep the following typed states explicit.

Discovery states:

- discovered
- duplicate_discovery
- unsupported_form
- rejected_source
- fetch_failed

Binding states:

- bound
- ambiguous
- no_candidate
- insufficient_basis
- conflicting_basis

Document-role states:

- role_confirmed
- role_ambiguous
- role_conflicting
- role_not_examined

History states:

- filing_amendment
- filing_supplement
- instrument_amendment
- restatement
- duplicate_bytes
- temporal_effect_only
- no_history_match

Coverage states:

- present
- source_missing
- still_absent
- not_applicable
- review_required
- failed

Review resolution states:

- machine_confirmed
- corrected_overlay
- deferred
- rejected_machine_result

These names do not need to be the final vocabulary. The important point is the shape. One collapsed status will not be enough.

## 10. Legal taxonomy questions that remain open

These need legal sign-off or at least explicit governed policy. They should not be invented by engineering.

1. When is a later SEC filing a supplement versus a replacement of operative disclosure for a topic?

2. When does an exhibit titled as an amendment or side letter become a distinct expected document class, versus only a related supporting instrument?

3. For tender and registration paths, which filings count as sufficient operative disclosure for each downstream module, especially when the same deal has target-side and issuer-side filings?

4. What is the legal threshold for serving a document-role label to users when the filing-member identity is clear but the legal role is still disputed?

5. Which relationship changes are alert-worthy to public users?
   - new filing only
   - new operative document
   - changed expected-document completeness
   - changed amendment or supersession view

6. For proof-manifest replay, what mismatch threshold is enough to authorise replacement of manual search for a filing family?
   - global threshold
   - per filing family
   - per role class

## Bottom line

The current programme is pointed in the right direction.

The durable rule is:

- proof uses manual reviewed manifests,
- post-proof automation discovers and narrows,
- amendment and supersession stay distinct,
- human review still decides unresolved binding, role, and completeness cases,
- public alerts and release gates consume released document state, not raw discovery noise.

The main thing to protect in later decomposition is the separation between discovery, transaction binding, document-role judgement, document-history classification, and completeness review. If those collapse back into one step, the product will lose replayability, explainability, and legal safety.
