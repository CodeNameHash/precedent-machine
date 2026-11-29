# Resolver v2.0.0 validation — positions + posturing layer

**Corpus:** 12 deals / 13 filings, re-extracted end-to-end at extractor v0.4.0 (1,404 current mentions; every v0.3.0 row superseded, never deleted). Resolver v2.0.0 run with LLM assist on (guarded, §4.2/§9). Companion to docs/reports/resolver-v1-validation.md; architecture: docs/architecture/DATA-MODEL-V2.md §9.

## Positions and postures per deal

| Deal | Occurrences | Positions | Proposal bundles | other (escape valve) | Attributed (proposed_by) | Postures | Background stmts |
|---|---|---|---|---|---|---|---|
| Cooper Tire & Rubber Company | 102 | 15 | 12 | 1 | 14 | 13 | 2 |
| Covance Inc. | 121 | 43 | 25 | 1 | 41 | 22 | 1 |
| Dyax Corp. | 60 | 18 | 15 | 0 | 14 | 7 | 0 |
| Envestnet, Inc. | 117 | 48 | 32 | 7 | 48 | 9 | 7 |
| Forest City Realty Trust, Inc. | 215 | 94 | 71 | 19 | 93 | 22 | 8 |
| Kraft Foods Group, Inc. | 84 | 41 | 25 | 5 | 30 | 7 | 0 |
| Metsera, Inc. | 178 | 134 | 69 | 13 | 122 | 45 | 5 |
| Prometheus Biosciences, Inc. | 64 | 25 | 14 | 3 | 22 | 12 | 1 |
| Redfin Corporation | 118 | 56 | 37 | 9 | 55 | 17 | 3 |
| SecureWorks Corp. | 95 | 39 | 32 | 12 | 38 | 14 | 2 |
| SkyWater Technology, Inc. | 95 | 69 | 33 | 9 | 65 | 18 | 4 |
| TopBuild Corp. | 78 | 34 | 17 | 1 | 33 | 10 | 0 |
| **Total** | **1327** | **616** | **382** | **80** | **575** | **196** | **33** |

Attribution rate: 93.3% of positions carry proposed_by (D8 fixed: every position names WHO took it where the filing states it). Escape-valve rate: 13.0% — top candidate labels for registry promotion: special_dividend (3), third_party_consents_proposal (3), marketing_period_proposal (3), dont_ask_dont_waive_provision (2), superior_proposal_notice_period (2).

## Corpus term_key distribution (top 15 of 33)

| term_key | positions |
|---|---|
| price_per_share | 142 |
| other | 80 |
| consideration_mix | 70 |
| termination_fee | 48 |
| cvr | 37 |
| exclusivity | 35 |
| reverse_termination_fee | 24 |
| nda_standstill | 19 |
| collar | 14 |
| expense_reimbursement | 14 |
| financing_commitment | 13 |
| closing_conditions | 12 |
| premium | 12 |
| governance_social_terms | 12 |
| due_diligence_scope | 11 |

## Posture type distribution (corpus-wide)

| posture_type | n |
|---|---|
| price_floor_demand | 33 |
| deadline_ultimatum | 26 |
| other | 25 |
| price_ceiling_claim | 18 |
| best_and_final | 17 |
| exclusivity_demand | 15 |
| urgency_pressure | 12 |
| walk_away_threat | 10 |
| competing_alternative_leverage | 10 |
| improved_terms_signal | 8 |
| stalling_tactic | 5 |
| information_leverage | 4 |
| closing_certainty_demand | 4 |
| take_it_or_leave_it | 3 |
| retrade_attempt | 3 |
| litigation_threat | 2 |
| public_pressure | 1 |

## Unresolved dates after the §9 escalation

| date_kind | occurrences |
|---|---|
| stated | 932 |
| contained | 283 |
| interval | 75 |
| unresolved | 37 |

- **37 unresolved of 1,327 occurrences (2.8%)** after all three escalation tiers. Without tier 1 the residue would be 70: the escalation reclassified **33 general-practice mentions** to mention_kind=background_statement (off-timeline, queryable); 16 further undated mentions folded into occurrences as references.
- Tier 2 (assisted+verified occasion matching, widened 4-block window) contributes to the 283 contained resolutions; every assigned date is the anchor mention's guard-verified stated date (invariant replay below: 0 violations).
- 18 of the 37 unresolved sit in Metsera — the contested deal + proxy-supplement corpus, which narrates the competing-bid period in undated bursts. All 37 carry resolver_flags rows (flag=unresolved_date) for the WP7 review tray.
- v1 baseline (same resolvers minus escalation, v0.3.0 corpus): 22 unresolved of ~1,098 occurrences, with no off-timeline channel — general-practice narration then sat in the unresolved tray; it is now correctly excluded from the timeline.

## Recap analysis teaser (§9 recaps as analysis objects)

44 event_references; **20 carry recapped_in_occurrence_id** (the occasion of the retelling). What gets re-established on the record, corpus-wide:

| recapped event type | n |
|---|---|
| board_meeting | 8 |
| outreach_by_bidder | 4 |
| financial_advisor_conflict_cleared | 3 |
| negotiation_meeting | 3 |
| financial_advisor_disclosure_letter_delivered | 1 |
| outreach_by_target | 1 |

Where retellings happen: board_meeting (13), negotiation_meeting (6), legal_counsel_engaged (1) — boards re-establish process history (prior outreach, advisor clearances) on the record before decisions, consistent with the §9 pre-approval competitive-history hypothesis. Metsera alone accounts for 9 of 20 (recap density near the contested endgame).

## Guard + invariant status

| Check | Violations |
|---|---|
| L2 row missing _resolver_version | 0 |
| contained date without anchor mention | 0 |
| interval without both bounds | 0 |
| contained date differs from anchor's guard-verified date | 0 |
| interest without holder | 0 |
| interest without source mentions | 0 |
| mention with two current occurrences | 0 |
| position term_key=other without proposed_label | 0 |
| posture other without proposed_label | 0 |
| position value_text NOT verbatim in cited span (replayed over all 616) | 0 |
| posture description NOT verbatim in cited span (replayed over all 196) | 0 |
| background_statement with a timeline occurrence | 0 |

Extraction guard pass rate at v0.4.0: 97–98% per run ledger; failures stored flagged (unverified_reason), never dropped. wp4-report gate 5: PASS (exit 0) — Dyax and Covance advisor-clearance events returned with cited spans. 382/382 unit tests, tsc clean.

## Supersession note

--supersede ran per filing; 48 orphaned v0.3.0 rows re-linked post-resume (scripts/relink-superseded-orphans.js); 265 v0.3.0 rows remain superseded without successor pointers **by design** — their v0.4.0 successors carry re-typed documentation verbs (e.g. nda_signed -> document_agreed) and the WP7 matcher requires same-type successors. History view shows both rows.

## Interfaces for the exporter (M3)

- **positions**: current rows = `superseded_at is null`. Negotiation threads: `(deal_id, counterparty_actor_id, term_key)` indexed. Bundles ("bids"): `proposal_group_id`. Chart decomposition reads term_key in (price_per_share, aggregate_value, cvr, consideration_mix) per bundle per thread; firm vs contingent via term_key=cvr rows (dotted riser + hollow cap marker per §9).
- **postures**: same dating contract (stated_on + date_kind); description is verbatim-guarded — render with citation click-through via mention_id -> events(filing_version_id, char_start, char_end).
- **event_references.recapped_in_occurrence_id** -> "referenced earlier / re-established at" affordances; **events.mention_kind=background_statement** -> off-timeline tray; **event_actors.direction** + **events.channel / occurrences.channel** -> participant arrows + medium glyphs.
- **bid_terms and term_positions tables no longer exist** (dropped; unified into positions).
