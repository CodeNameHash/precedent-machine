# db/seeds/vocab — registry seed files (v1.1)

Seed data for the II.1 registries (REBUILD-ROADMAP.md), prepared for step 3/5
(WP-V5-002 Taxonomy & concept sign-off → WP-V5-010 schema DDL).

## Provenance

Built from **`docs/spec/research/taxonomy-report.md`** (v1.0 draft: 76
enumerated keys, 16 families, attribute dimensions, reconstructed ≈evidence
counts) **as amended by `docs/spec/research/taxonomy-v1.1-amendments.md`**
(binding: drops/merges/moves, 9 new types, attribute renames, the display-label
rule, boundary-rule revisions). The term-key and posture registries are carried
verbatim from `lib/resolve/taxonomy.js` per II.1 ("37 keys carried from
resolver taxonomy.js"), plus `dadw_waiver` per amendments item 35. Evidence
counts are transcribed, never invented; ≈counts are the report's reconstructed
per-type approximations.

## Files

| File | Contents |
|---|---|
| `action_types.json` | 78 action types across 15 populated families (F5 empty after merges) |
| `attributes.json` | 20 attribute dimensions, 121 values, all with display labels |
| `link_types.json` | 13 link types with target_kind + display labels |
| `boundary_rules.json` | 10 boundary rules as revised by amendments §D (and §A key merges) |

**`concepts.json` is deliberately absent** — the concepts seed is deferred
until the Query IR (WP-V5-009) lands, since concept predicates are written and
validated in that IR. Do not draft concepts here.

## Key arithmetic (and one discrepancy)

- v1.0 report §2 header says "78 keys"; its family lists enumerate **76**
  (the amendments and the roadmap step-3 text both use 76 — reconciled there).
- v1.1 §A drops/merges **7** keys: reengagement_proposed, bid_revised,
  **topping_bid_submitted** (collapsed into `ioi_submitted[context=topping]`
  by §A item 1, though §G's parenthetical omits it), merger_agreement_executed,
  nda_executed, nda_negotiated, advisor_pressure_applied.
- v1.1 §B adds **9**: strategic_review_initiated, catalyst_event_occurred,
  deadline_lapsed, board_reviewed_projections, conflict_discussed_by_board,
  market_check_considered, superior_proposal_notice_given,
  regulatory_request_issued, regulatory_resolution_agreed.
- **Seeded: 76 − 7 + 9 = 78.**
- **Discrepancy (reported, not forced):** §G states "76 − 4 dropped … + 9 added
  = ~80" while itself naming six dropped keys; with the seventh (topping)
  implied by §A item 1, the correct total is 78. The §G arithmetic does not
  reconcile with its own drop list under any reading (76−4+9=81; 76−6+9=79;
  76−7+9=78).
- Also noted: report §3.4 enumerates 16 posture keys but references the
  "17-key registry"; the seventeenth is `exclusivity_demand` (present in the
  §1 counts, boundary rule 7, and the resolver registry). All 17 are seeded.

## Status and open items (pending_owner)

`status: "active"` = Ben-approved in the 118-item sign-off. `status:
"proposed"` = the 9 new §B types plus the §G undecided items. Rows flagged
**`pending_owner: true`** await Ben's word (§G):

- `media_report_published` (undecided; needed for unaffected_price +
  leak_response — recommend approve)
- all five F16 types: `activist_position_disclosed`,
  `proxy_contest_threatened`, `shareholder_consent_delivered`,
  `interest_disclosed`, `interest_cleared_or_recused` (recommend approve as
  drafted)
- `catalyst_event_occurred` [CONFIRM on the deliberately-narrow scope], and
  its `catalyst_kind` dimension
- `term_payload` attribute dimension [CONFIRM per amendments item 22]

## Other drafting notes

- F5 (NDA) is intentionally empty: `nda_executed` →
  `document_executed[agreement_type=nda]`; `nda_negotiated` →
  `draft_exchanged[agreement_type=nda]`. Family id reserved, not renumbered.
- Moves applied: `bid_guidance_given` F2→F3; `fairness_opinion_delivered`
  F7→F8.
- `price_payload` is not seeded as a dimension — superseded by the II.3
  consideration-component structure (amendments item 18).
- Directionality is stored as a single letter (B/I/M/T/A); where the report
  gives a compound (B/M, I/M, T/M, T/B, A→I) the primary is seeded and the
  compound noted in `evidence_note`.
- `link_types` target_kind assignments for `withdraws_from` (process) and
  `terminates` (agreement) are drafted, not dictated by II.1 — confirm at the
  step-5 DDL review.
- `boundary_rules.corpus_quote` is null where the sources give no verbatim
  quote for the scenario; quotes are never invented. Rules 8 and 10 are
  transcribed with the §A key merges applied and say so inline.
