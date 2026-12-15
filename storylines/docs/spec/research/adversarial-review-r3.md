# Adversarial review round 3 (Fable) — lineage tie-through & comparability

12 findings; 1–6 were DDL-shaped and are now closed in the roadmap (see Part VIII round-3 table). Highlights:
1. FATAL: release_id was a stamp with no referent over an in-place-mutating substrate — as-of reconstruction impossible; drill_query was a pointer into mutable data. FIXED: releases table + deal_watermarks; l2_revisions append-only full-row history; drill-reproduces-n invariant.
2. SERIOUS: produced_by_run_id appeared in zero enumerated schemas; the 12-deal corpus had no runs to point at. FIXED: column enumerated per table (incl. events); retroactive legacy-run backfill from ingest_log + checkpoints; chain_exception='pre-ledger' grading, visible + counted.
3. SERIOUS: every char offset anchored to normalized text with no hash/version (only raw HTML hashed) — a normalizer bump would silently mis-anchor everything while the walk-back claimed proof. FIXED: normalized_text_hash + normalizer_version; re-normalization mints a new filing_version.
4. SERIOUS: pre-edit values unrecoverable (overlays store patches; substrate mutates; corrections log lived only in a UI packet gate). FIXED: overlay application appends an l2_revision; predecessor revision is the before-value; corrections view derives from revisions.
5. SERIOUS: "per-deal snapshot" contract undefined (PM's run-history is capped-at-40 jsonb, not an audit substrate). FIXED: collapsed into l2_revisions with the every-row_version-explained invariant.
6. SERIOUS: comparability table with no assignment rules; stat identities free text; six-count semantics undefined for action-derived stats; COMPLETE undefined. FIXED: stat_registry (signed per-stat specs: eligibility/applicability/examined rules in a DS vocabulary, denominator semantics, normalization, value-basis policy); FK'd stat keys; deal COMPLETE definition; builder implements specs.
7. MODERATE: trust "% covered" denominator undefined; examined-vs-never-examined indistinguishable; sparse actions ≠ tiling provisions. FIXED: DS-native denominator over event+context paragraphs w/ excluded regions (pct+rawPct), retells covered, consumed_paragraph_ids per run, threshold calibrated on 12 deals.
8. MODERATE: release stamp decorative for SEQUENCE/FILTER (read live L2). FIXED: publish boundary declared; executors read through the active release watermark; drift invariant.
9. MODERATE: basis_ref/_basis inputs untyped (could be bare numbers). FIXED: typed {table,id}; _basis.inputs must be position/action row ids; deal_summaries envelope enumerated.
10. MODERATE: crash semantics — updates can't be "excluded" like inserts. FIXED: per-deal L2 write is one transaction (receipt = integrity witness); L3 disposable + idempotent republish.
11. MINOR: action_links omitted from lineage contract. FIXED: added.
12. MINOR: span_hash staleness at serving; phrasebook comparability exemption implicit. FIXED: serve-time hash check → republish flag; exemption stated with mitigations.

Verified chain (post-fix all hops KEYED): raw bytes —sha256→ filing_versions(content_hash) —normalize→ normalized text(normalized_text_hash, normalizer_version) —offsets→ section_paragraphs —extract run(model, prompt_hash, consumed paragraphs)→ mentions(produced_by_run_id) —resolve run→ actions(source_mention_ids[], lineage_key, revisions) ←positions/postures(action_id) —R9→ overlay-applied revisions(cause=overlay) —publish run→ L3(release_id) + releases(deal_watermarks) —serve→ {value, unit, basis_ref{table,id}} → export(release_id + citations).

Verdict quote: "With 1–6 fixed, the chain is provable end-to-end and the comparability model reaches the PM bar it claims."
