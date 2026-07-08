# WP5 — Corpus mining subsystem

## Goal

Learn what is normal vs. unusual from the corpus itself, in four stacked levels. Feed insights back into (a) storyline rules, (b) reviewer UI ("this is unusual for deals like this"), (c) the drafting canon and background drafter (WP8, WP9).

## Cohort definitions

All mining stratifies on:

- `deal_structure` — one-step, two-step tender, stock-for-stock, PE take-private, going-private (13E3), consent solicitation
- `target_industry` — normalize PM's `sector` values into ~15 buckets
- `size_tercile` — target's equity value in thirds of the corpus (bottom, middle, top)
- `era` — 3-year windows (2013-2015, 2016-2018, 2019-2021, 2022-2024, 2025-present)
- `is_contested` — bool from WP1

If a stratum has < 20 deals, do not compute outliers. Label the answer `insufficient_data` and say so.

## Level 1 — feature outliers (MAD)

Deal-level numeric features. For each, compute the **median** and **MAD** within the deal's cohort; flag as outlier if `|value − median| / MAD > 3.5`.

Features:

- `days_to_sign` — first negotiation event to `agreement_signed`
- `days_bidder_count` — how many distinct bidders contacted
- `days_to_market_check` — announce to first outreach to competing bidder (for topping-bid deals)
- `board_meeting_count`
- `special_committee_meeting_count`
- `price_delta_pct` — first offer vs signed price
- `advisor_switch_count`
- `nda_signed_count`
- `termination_fee_pct_of_equity` — target-pays, full tier
- `reverse_termination_fee_pct_of_equity` — buyer-pays

## Level 2 — sequence motifs (PrefixSpan-style)

Mine the event graph for common event-type sequences (windowed within 60 days). Emit motifs occurring in ≥ 30% of the cohort. Attach counter-examples for reviewer UI.

Examples the sample corpus should produce:
- `nda_signed → indication_received → board_meeting → negotiation_meeting`
- `financial_advisor_engaged → financial_advisor_conflict_cleared → indication_received`
- `special_committee_formed → special_committee_meeting × N → board_meeting → agreement_signed`

Absent motifs (the deal skipped a common step) are the actionable output.

## Level 3 — phrasing anomalies (domain LM)

For each event's `verbatim_span`, compute perplexity under a small domain LM trained on the corpus's `verbatim_spans`. Top-1% highest perplexity spans surface for reviewer attention. The Apogee "*unless the parties reached agreement.*by 5:00 p.m., Central Standard Time*" is exactly what this catches.

## Level 4 — LLM concept discovery (bounded)

Once a quarter, sample 200 high-perplexity spans + 200 unclustered `narrative_summary` values and prompt the enterprise Claude to propose new candidate `event_type`s or new candidate rules. Output goes to a `concept_candidates` table for human review before promotion to the enum or rule pack.

## Cross-deal query surface

Build a `/query` API that answers:

- "Show all deals with a `financial_advisor_conflict_cleared` event whose paired advisor also appeared as a `bidder_financial_advisor` on another deal within 12 months."
- "Show all deals where `termination_fee_pct_of_equity` was in the top decile for its cohort."
- "Show all deals with `management_rollover_disclosed` in the biotech cohort, 2022+."

Results always come with citation spans, never bare rows.

## Verify

- [ ] Feature outlier report generated for the seed corpus with cohort labels.
- [ ] Every "outlier" row cites its cohort and the median/MAD it deviated from.
- [ ] Any stratum with n < 20 is labeled `insufficient_data`, not silently pooled with adjacent strata.
- [ ] `/query` returns Dyax and Covance for "deals with financial advisor conflict clearance" from the seed corpus.

## Exit criteria

Level 1 runs weekly on the whole corpus; Level 2 runs monthly; Level 3 runs on ingest; Level 4 runs quarterly. Concept candidates from Level 4 are only promoted with a human-in-the-loop decision.
