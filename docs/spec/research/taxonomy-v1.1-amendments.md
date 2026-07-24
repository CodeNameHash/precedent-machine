# Taxonomy v1.1 — disposition of Ben's sign-off comments (2026-07-24)

Authoritative amendments to the v1.0 draft (taxonomy-report.md) based on Ben's
118-item sign-off. Every comment gets a disposition here; seed files are built
from taxonomy-report.md AS AMENDED BY this document. Items marked [CONFIRM] are
drafted per Ben's direction but await his one-word confirmation; everything else
is decided.

## A. Structural simplifications Ben proposed — ADOPTED

1. **Collapse revision/topping into `ioi_submitted` + attributes** (his comments
   on bid_revised + topping_bid flag). F2 becomes: `ioi_submitted` with
   attributes `revision {initial|revised}` (+ supersedes link giving round
   number), `solicited {solicited|unsolicited}`, `context {pre_signing|
   topping}`; plus `counterproposal_made`, `bid_withdrawn`. Concepts preserve
   query access ("topping bids" = ioi_submitted[context=topping]).
2. **Collapse re-approach into `approach_made`** (his reengagement comment):
   attribute `first_contact bool`; a re-contact after a break is
   approach_made[first_contact=false] — `discussions_resumed` (process-level)
   stays. `reengagement_proposed` dropped as a type.
3. **One `document_executed` with agreement_type** (his merger_agreement flag +
   nda comment): drop `merger_agreement_executed` and `nda_executed` as types;
   `document_executed[agreement_type=merger_agreement|nda|…]` covers all.
   Exception per boundary rule 6: the exclusivity lifecycle keys
   (exclusivity_granted etc.) still win for exclusivity docs, with a
   cites_agreement link to the executed document. Phase transitions key on
   document_executed[agreement_type=merger_agreement]. `nda_negotiated` dropped
   → draft_exchanged[agreement_type=nda].
4. **`advisor_pressure_applied` DROPPED** (his drop): represented as the
   underlying action with on_behalf_of/via-advisor participants + posture.
5. **`bid_guidance_given` moves F2 → F3** (his question; it is a response-side
   move).
6. **`fairness_opinion_delivered` moves F7 → F8** (his question; advisor→board
   act; phase/board analytics unaffected — participants still show board).

## B. New action types Ben requested — ADDED (proposed-new, evidence to accrue)

7. `strategic_review_initiated` (I/M; F1) — board/company initiates a strategic
   review/process. (His process_letter comment.)
8. `catalyst_event_occurred` (M/T; F11) — corporate/market catalyst narrated as
   process-relevant: clinical data, earnings, guidance change, CEO transition.
   Attribute `catalyst_kind`. [CONFIRM — deliberately narrow: only when the
   proxy itself ties the event to the process.]
9. `deadline_lapsed` (B; F3) — an imposed deadline passes without the demanded
   action ("the deadline passed without a revised proposal"). Pairs with
   deadline_imposed via expires link. (His "deadline not met".)
10. `board_reviewed_projections` (I; F7) — board/committee reviews or approves
    management projections. SEPARATE from `projections_delivered` (F6,
    counterparty-facing). Ben: "track very very closely and separately."
    Attribute `disposition {reviewed|approved|directed_revisions}`.
11. `conflict_discussed_by_board` (I; F7) — conflicts disclosed to/discussed by
    the board as a deliberation event, distinct from the interest_disclosed
    fact and from recusal. (His director_recused comment.)
12. `market_check_considered` (I; F9) — board/committee weighs whether to
    canvass; outcome attribute {conducted|forgone|deferred}. Plus market-check
    attributes on the outreach itself: `check_type {soft|hard}` — and timing is
    the action date (supports "check done N months earlier" reasoning). (His
    go_shop comment.)
13. `superior_proposal_notice_given` (B; F13) + expanded F13 suite via
    board_determination_made[topic=superior_proposal, valence ∈ {could_
    reasonably_lead, superior, not_superior}] — the full PM-style flow: post-
    signing approach (ioi_submitted[context=topping]) → board review →
    determination → notice → match window (match_right_exercised /
    deadline_lapsed) → amended/terminated. (His superior_proposal comment.)
14. `regulatory_request_issued` (T; F15) — second request / RFI / information
    demand. `regulatory_resolution_agreed` (T/B; F15) — consent decree, remedy
    agreement. (His regulatory comment.)

## C. Attribute amendments — ADOPTED

15. `channel`: split `filing` into `sec_filing` and `regulatory_submission`
    (his question).
16. `response_valence`: add `ignored` (explicit non-response narrated). Full
    set: accept, reject, counter, decline_to_respond, defer,
    conditional_accept, ignored.
17. `bindingness_finality` RENAMED `proposal_nature` (his suggestion):
    {binding|non_binding} × {indicative|firm|best_and_final_claimed} ×
    {solicited|unsolicited}.
18. `price_payload`: superseded by the consideration-component structure
    (II.3): components carry form incl. cvr (with milestone schedule/trigger/
    deadline), stock (exchange ratio ± collar), implied values only as derived
    with value_basis {nominal|npv|implied_at_reference} + reference price. His
    CVR/share/implied concerns are exactly what II.3 encodes; the attribute
    seed points at the component schema rather than duplicating it.
19. `conditionality`: confirmed expandable — registry rows, additions are
    inserts (Principle 7).
20. `document_stage`: KEEP markup ≠ revised_draft with sharpened definitions —
    markup = comments/changes returned on the OTHER side's draft; revised_draft
    = a new full draft issued by the drafting side. Proxies narrate both.
21. **Display language rule** (his "ugly/machine language" flag): snake_case
    keys are storage/inspector-only; every UI surface renders humanized labels
    from the registry (`date_kind: contained` renders "dated via the meeting
    that contained it", etc.). Registry gains a `display_label` column. (IV.5
    addendum.)
22. `term_payload` [answered, kept]: it is the structured term attached to a
    position — term_key (which term: exclusivity, termination_fee, cvr…) +
    value + unit — i.e. how "a 3.25% termination fee" attaches to the action
    that voiced it. Await his approve. [CONFIRM]

## D. Boundary rule amendments — ADOPTED

23. Rule 1 REVISED per Ben: `ioi_submitted` requires a written instrument
    (letter/proposal/term sheet) sent; orally indicated terms during a contact
    = approach_made with `terms_indicated=true` + attached positions.
24. Rule 2 REVISED per Ben: `board_met` only when the proxy says the board/
    committee met. Director presence at a negotiation ≠ board meeting.
25. Rule 4 REVISED: diligence_access_granted gains `scope {specific_items|
    limited|full}`; pre-NDA limited sharing is scope=specific_items/limited.
26. Rule 5 addendum: `unaffected_price_established` defers to the proxy's own
    stated unaffected date where given.
27. Rule 6 addendum: terms_agreed_in_principle[re=exclusivity] links forward to
    exclusivity_granted at execution (concurrent_with/cites_agreement chain).

## E. Concept amendments — ADOPTED (predicates tightened)

28. `exclusivity_declined`: decline-by-shortening and "with no exclusivity
    period" branches REQUIRE a prior exclusivity_requested in the same
    responds_to thread. A counter mentioning short/no exclusivity with no
    request on record does not resolve here.
29. `walk_and_return`: requires an actual walk — a terminated/withdrawn/hard-
    pause phase — before the return; soft deferral alone doesn't qualify.
30. `matching_rights_exercise`: match-period LENGTH removed from the predicate
    (it's a term payload); concept = notice given + responsive action within a
    match window of any length.
31. `best_and_final`: term of art only — posture best_and_final with the
    phrase; "would not further increase" routes to walk_away/price_ceiling
    postures and OUT of this concept.
32. `leak_response`: requires causal linkage — triggered_by media_report_
    published or explicit "in response to press reports" language; rumor
    mentions alone don't qualify.
33. `unsolicited_reopen`: requires a clear break (concluded_standalone or
    terminated phase) before the reopen.
34. `superior_proposal_flow`: rebuilt over the expanded F13 suite (item 13).
35. `standstill_negotiation` addendum per Ben: explicitly track don't-ask-
    don't-waive waiver sought/granted (term_key dadw_waiver added to term
    registry) and capture standstill terms as positions when stated.
36. `special_committee_process`: kept, marked provisional (his "not sure").

## F. Other adopted trackers

37. `discussions_paused`/`discussions_terminated`/`party_withdrew`: cause
    attribute is REQUIRED-if-stated (reasons tracked; his ask); threats are
    postures (walk_away_threat) linked to the pause/termination via
    triggered_by where narrated.
38. `party_withdrew_from_process` + tracks: deal_facts dim `formal_process
    bool` (auction/process letter present) so withdrawals read against process
    formality (his tag request).
39. Drafts and IOIs carrying terms: positions attach to draft_exchanged /
    ioi_submitted actions exactly like spoken positions (already II.2); noted
    explicitly because Ben asked where those terms live.

## G. Open items awaiting Ben (7 undecided + 2 confirms)

- `media_report_published` (F11): undecided in export — needed for
  unaffected_price + leak_response. Recommend approve.
- All five F16 types (`activist_position_disclosed`, `proxy_contest_threatened`,
  `shareholder_consent_delivered`, `interest_disclosed`,
  `interest_cleared_or_recused`): undecided — recommend approve as drafted
  (interest_disclosed consolidates 7 thin legacy types).
- `term_payload` attribute: answered in item 22 — confirm.
- [CONFIRM] `catalyst_event_occurred` narrowness (item 8).
- Net type count after amendments: 76 − 4 dropped (reengagement_proposed,
  bid_revised, merger_agreement_executed→merged, nda_executed→merged,
  nda_negotiated→merged, advisor_pressure_applied) + 9 added = **~80 active +
  proposed keys**, pending the G items.

## H. Post-sign-off round 2 (Ben, 2026-07-24 afternoon)

- §G arithmetic CORRECTED (seed-builder catch): 7 keys dropped/merged
  (reengagement_proposed, bid_revised, topping_bid_submitted,
  merger_agreement_executed, nda_executed, nda_negotiated,
  advisor_pressure_applied) → net = 76 − 7 + 9 = **78 keys** (63 active, 15
  proposed).
- `media_report_published`: APPROVED → active.
- `catalyst_event_occurred`: narrow scope CONFIRMED (proxy-linked only).
- `term_payload`: APPROVED with a binding requirement — the term registry
  must carry, per term_key: (1) a closed taxonomy of what can be included,
  and (2) a typed `value_schema` of sub-values. Examples set by Ben:
  termination_fee → {amount, unit ($ | % of equity), trigger, tail, payer};
  cvr → {milestones[{trigger, amount, deadline}], cap, transferability};
  exclusivity → {duration, extension_terms, auto_termination_triggers};
  standstill → {duration, dadw_waiver, fall_away}. An agent drafts
  value_schemas for the top ~15 term keys for Ben's review alongside the
  concepts seed; positions store values against their term's schema;
  extraction prompts and the IR's dotted paths consume the same field names.
  (Roadmap II.1 term_payload amended accordingly.)
- F16: Ben asked "what are these?" — explanation returned; decision still
  OPEN on the five F16 types.

## I. Taxonomy v1.2 — APPROVED (Ben, 2026-07-24; proposal adopted verbatim)

Ben approved docs/spec/research/taxonomy-v1.2-proposal.md as written; P1–P4
are implemented in the v1.2 seeds and the mapping-v1.2.0 pre-labeler (P5 is a
QA note, not taxonomy). Recorded dispositions:

- **P1 (pause/terminate fragility, solved structurally)**: F10 end-language
  types gain REQUIRED `firmness {definitive|qualified|soft}` — the utterance
  captures what was said, never the hindsight outcome. BR-3 STRENGTHENED:
  `discussions_terminated` only with definitive we're-done language;
  qualified/soft end-language is `discussions_paused` by firmness, and
  firmness=soft IS "discussions petered out". Hindsight endedness (a pause
  never resumed) is a phase-layer derived fact, queryable there, never a
  relabel of the utterance. New BR-3b: `party_withdrew_from_process` requires
  deal_facts.formal_process=true (actual formal process running); without one
  the same utterance routes to terminated/paused by firmness. New pause
  attribute `reengagement_timeline` (free text, required-if-stated); `cause`
  stays required-if-stated (item 37 reinforced).
- **P2 (public-statement subjects)**: `public_statement_issued` gains
  MULTI-VALUED `statement_subject` {earnings, financing, clinical_results,
  strategic_review_launched, strategic_review_concluded_no_deal,
  director_nomination_window, board_election, deal_rumor_response,
  process_update, other}; `media_report_published` gains `report_kind
  {deal_rumor|process_detail|other}`. Where a statement's subject is itself a
  process-relevant corporate event, the mapper ALSO emits
  `catalyst_event_occurred` — catalyst_kind gains {financing, board_election,
  nomination_window}. Ben's open question on transaction_announced RESOLVED
  per the proposal recommendation: **`transaction_announced` stays
  first-class** (load-bearing phase boundary signed → announced, denominator
  anchor); the UI groups it with public_statement_issued under one "Public
  statements & announcements" family.
- **P3 (process scope)**: actions and tracks gain `process_scope {main_deal|
  divestiture|other_corporate}`; divestiture-scope actions are excluded from
  main-deal stats denominators by default and queryable separately (also
  resolves the round-3 "withdrew from WHICH process" finding).
- **P4 (board valence)**: `board_determination_made` valence gains
  `take_no_action`; the crosswalk/mapper prefers it over discussions_paused
  when the utterance is a board resolution rather than a communication to the
  counterparty.
- **P5 (quote-span QA)**: carried as a QA item (span-truncation check +
  review-UI flag), not a taxonomy change; not part of this seed pass.
- **Standing process change adopted**: every future review cycle ends with a
  proactively drafted v1.x expansion proposal for one-tap approval.

Seed/artifact effects: attributes.json, boundary_rules.json, action_types.json
bumped to vocab v1.2 (additive; relabel-cheap, no re-extraction);
lib/mapping/prelabel.js is mapping-v1.2.0; the round-2 review artifact is
db/crosswalk/adjudication-list-v2.json — Ben's 59 round-1 decisions carried
LOCKED (never re-proposed; non-binding second_look notes only), the 116
remaining rows re-proposed under the v1.2 rules.
