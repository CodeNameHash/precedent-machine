# Adversarial review, round 2 (Fable) — on REBUILD-ROADMAP.md as committed at bdc050f

Round-1 closure audit: 17/23 honestly CLOSED. Four PAPER-CLOSED (table added,
mechanism missing) + two residuals — all now fixed in the roadmap (see Part VIII
round-2 closure table for the mapping):

1. FATAL — Overlay re-apply broken by L2 identity churn: resolver v2 persist
   replay-DELETEs rows and re-mints UUIDs (lib/resolve/persist.js:16-38,59), so
   overlays targeting row ids dangle on the first re-run. FIX ADOPTED: lineage
   matching preserves ids across replays; overlays carry lineage recovery key;
   ordering per-field last-write-wins; closed list of overlayable tables; derived
   tables never overlayable.
2. SERIOUS — Query IR undefined and unowned (concepts.compiled_predicate consumed
   by 002/015/016 with no schema). FIX: Part III.0 IR + WP-V5-009 packet blocking
   concept sign-off.
3. SERIOUS — Phrase clustering cited as REUSE but mining L3 is a bigram-perplexity
   anomaly scorer (lib/mining/phrasing.js), not a clusterer; no clustering code
   exists in either repo. FIX: MinHash-LSH method + cluster-stability contract
   specified in II.7.
4. SERIOUS — Storylines had no work packet (all 24 rules key on old event_type;
   deal_summaries/018b consume storylines). FIX: WP-V5-013b added.
5. SERIOUS — Type-level crosswalk cannot produce Phase-1 fixture data (process_paused
   conflates 3 outcomes; resumes 10x under-extracted; outreach_by_target 4-way
   noisy; fan-in needs row merges). FIX: 011 re-scoped with row-merge op + sized
   Ben adjudication list (~22 + ~148 + ~27 rows, ~3-4 hrs); M1 scope statement
   (validates UX/citations/coverage honesty, NOT recall/aggregates); low-recall
   banner mandated in Phase 2.
6. SERIOUS — Publisher had no incremental design (12 deals <5 min ⇒ ~35 hrs at 5k).
   FIX: per-deal publish unit + tranche global refresh + budgets (II.7).
7. MODERATE — Relabel promotion mutated history / broke release reproducibility.
   FIX: action_type_history + as-of releases + concept-membership checklist.
8. MODERATE — Coverage uncomputable for typed queries (no text signature on
   concepts; trigram counting unbounded). FIX: concepts.text_signature + per-kind
   coverage definitions + capped counts + budgets.
9. MODERATE — Cohort partial progression unrepresentable ("19 of 44"). FIX:
   child-track split rule (II.4).
10. MODERATE — Editor identity gap (overlay UI Phase 2, keys Phase 5). FIX:
    minimal per-person keys issued in WP-V5-001.
11. MODERATE — Permitted-files manifest promised, absent. FIX: ownership manifest
    table in Part VII.
12. MODERATE — Synthetic 5k perf fixtures unspecified (uniform data passes budgets
    real skew fails). FIX: skew-calibrated generator recipe binding (II.7).
13. MINOR — WP-V5-003 (PM-side change) on a governed critical path. FIX: gates
    backfill only; cached deals_local.pm_* fallback for Phases 1-2.
14. MINOR — TEXT_SEARCH inherited canon's in-process BM25 (request-time
    corpus-proportional). FIX: tsvector/GIN port in WP-V5-015.
15. MINOR — NL golden suite self-graded. FIX: enumerated committed suite
    (research/nl-golden-suite.md).
16. MINOR — "Zero orphan positions" unreachable (occurrence_id nullable by
    design). FIX: acceptance restated (attached or named-exception list).

Worst-5 delegability packets named: 011, 014, 015, 012, 018b — all re-scoped/
split/spec'd accordingly (011 adjudication, 014 clustering+incremental, 015 IR+
sequence algorithm+fixtures, 012 phase-transition seed table, 018b/018c split).

Budget sanity: ≤$10/deal plausible (measured single-digit $ at v0.4.0, pre-caching);
≥100 deals/day needs 3-5 parallel workers + shared EDGAR limiter (in 030);
publish cost was the unbudgeted item (now budgeted). Extraction wall-time was
measured on CLI backend (~95 s/call); API path unmeasured.

Verdict: with the above changes the document meets the delegability bar; without
them ~⅓ of packets required further design decisions.
