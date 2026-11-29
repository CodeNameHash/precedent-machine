# Taxonomy v1.2 — proactive expansion proposal (from Ben's adjudication round 1)

2026-07-24. Source: Ben's 59 adjudication decisions + comments. Status: PROPOSED —
each item is a one-tap approve/amend for Ben. Registry-as-data makes all of this
relabel-cheap; nothing requires re-extraction of existing rows.

## P1 — The pause/terminate fragility, solved structurally (Ben's core comment)

Ben (row 01d5efe0): "I don't love the fragility of coding paused vs terminated…
maybe we say instead communicated not progressing, then we have detail on how
firm that was, and we layer in exiting process as a result of separate data on
if there is a process being run." Also: "a pause and termination can be
assessed in hindsight… need a very clear WE'RE DONE before saying terminated";
"something softer like discussions petered out."

PROPOSAL (keeps his mental model, preserves queryability):
- F10 types stay, but the UTTERANCE captures what was said, not the hindsight
  outcome: new REQUIRED attribute on F10 actions `firmness {definitive |
  qualified | soft}` — `discussions_terminated` is only emitted with
  definitive we're-done language (BR-3 strengthened); qualified/soft
  end-language is `discussions_paused[firmness=soft]` — which IS "petered out".
- Hindsight endedness moves to the DERIVED layer where it belongs: the phase
  machine already judges dormant vs terminated from what followed; a "petered
  out" reading (pause + never resumed) is a phase-level fact, queryable as
  such, never a relabel of the utterance.
- `party_withdrew_from_process` requires deal_facts.formal_process=true
  (BR-3 addendum); without a formal process the same utterance is
  discussions_terminated/paused by firmness. (His c1d39f4c comment.)
- New attribute on pauses: `reengagement_timeline` (stated timeline for
  re-engagement, if given — his 99679420 comment); `cause` stays required-
  if-stated (reinforced, his 9456029c comment).

## P2 — Public-statement subjects (6 of his comments)

`public_statement_issued` gains a MULTI-VALUED `statement_subject` attribute
(one release can carry several — his c2326821 comment): {earnings,
financing, clinical_results, strategic_review_launched,
strategic_review_concluded_no_deal, director_nomination_window,
board_election, deal_rumor_response, process_update, other}.
- `media_report_published` gains subtype `report_kind {deal_rumor,
  process_detail, other}` (his 09f5ee69 comment).
- Where the statement's subject is itself a process-relevant corporate event
  (financing raised, board election, drug results), the mapper ALSO emits
  `catalyst_event_occurred[catalyst_kind=…]` — the event tracked separately,
  as he asked (ec0e77a8, 78f23263) — catalyst_kind gains {financing,
  board_election, nomination_window}.
- His question "transaction_announced as a subtype of public_statement?":
  RECOMMEND keeping `transaction_announced` first-class — it is a load-bearing
  phase boundary (signed → announced) and a denominator anchor — but the UI
  groups both under one "Public statements & announcements" family so the
  taxonomy reads naturally. Open for his call.

## P3 — Process scope for parallel tracks

His 1d059b1c comment (market check "was to sell a sub business" — the
Envestnet D&A divestiture running inside the same Background): actions and
tracks gain `process_scope {main_deal | divestiture | other_corporate}`;
divestiture-scope actions are excluded from main-deal stats denominators by
default and queryable separately. (This also resolves the round-3 finding
about "withdrew from WHICH process".)

## P4 — Board valence addition

His 9e77b849 comment ("this is board saying take no action"):
`board_determination_made` valence gains `take_no_action`; the crosswalk/
mapper prefers it over discussions_paused when the utterance is a board
resolution rather than a communication to the counterparty.

## P5 — Quote-span QA

His c2326821 comment ("text cut off"): one adjudication row's span appears
truncated. Action: verify that occurrence's char range against the source and
widen the mapper's span-repair rule if confirmed; add a "span looks truncated"
flag to the review UI. (QA item, not taxonomy.)

## Standing process change (his instruction)

Every future review cycle (adjudication rounds, open-world queue triage,
pilot results) ends with a v1.x expansion proposal like this one — drafted
proactively from the evidence, presented for one-tap approval.
