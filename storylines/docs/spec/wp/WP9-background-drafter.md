# WP9 — Background drafter: chronology in, first-pass Background out

## Goal

Attorney feeds a raw chronology (bullet list, email thread, dated notes, table). Tool produces a first-pass Background section in the canonical style of corpus precedents, with **explicit annotations** showing:

- what was **used verbatim** from the input
- what was **synthesized/inferred** from the input
- what corpus norms **suggest are missing** (with citations)
- what was **intentionally omitted** (and why)
- what is **flagged for legal review** before disclosure

This is a drafting aid. It never submits. It never leaves the firm's environment (see `ENTERPRISE-CLAUDE.md`).

## Input

Attorney provides via UI or CLI:

- **Chronology** — free-form; bullet dates, emails, meeting notes, or a table
- **Deal facts** — target, bidder, structure (menu), announce date, PM `deal_id` if resolved
- **Style hints** (optional) — "match X precedent's tone", "aggressive/neutral/defensive posture", "highlight the market check"

## Output structure

A single markdown document with 4 zones:

### Zone 1 — Draft Background

Reads as a lawyerly Background of the Merger. Numbered paragraphs. Each paragraph is annotated with a footnote referencing zone 2:

> On March 15, 2026, the Board met to consider the LabCorp proposal.[¹] Representatives of Goldman Sachs discussed the potential conflict of interest arising from Goldman's prior engagement with Company A.[²]

### Zone 2 — Provenance annotations

For each numbered footnote:
- **Source**: which line of the input chronology, or which piece of deal metadata, or "synthesized from context".
- **Verbatim vs paraphrase**: 100% match, paraphrase, or inferred.
- **Confidence**: HIGH / MEDIUM / LOW.

### Zone 3 — Gap report

Corpus-driven checklist of things that should probably be in a Background section for this deal type + era + industry, but weren't in the input. Each entry has:

- **Missing element** (e.g. "financial advisor conflict clearance")
- **Corpus frequency** (e.g. "present in 32 of 40 seed deals")
- **Suggested question to ask the deal team**
- **Corpus example of typical phrasing** with citation

Examples the sample corpus will surface:

- "No mention of NDA execution date — 40/40 corpus deals include this."
- "No mention of any special committee formation — 12/40 deals have one; may be required if related-party conflicts exist. Related-party conflicts appear in your chronology in 2 lines."
- "No management projections delivery — 38/40 include; required for fairness opinion narrative."

### Zone 4 — Intentional-omissions log

If the tool spotted content in the chronology it did NOT put in the draft, it says why:

- "Line 47: reference to 'CEO discussed retention with Chairman' → omitted; retention discussion typically disclosed in 'Interests of Directors and Officers', not Background."
- "Line 82: reference to 'lawyer said we should stall' → omitted; likely privileged."

## Method

1. **Parse chronology** — LLM (enterprise Claude Sonnet) normalizes to a list of `{date, actors[], description, verbatim_source_line}` items.
2. **Classify each item** — for each parsed event, pick a canonical `event_type` (from WP1 enum). Flag anomalies.
3. **Retrieve corpus norms** — for the deal cohort (structure/industry/size/era), retrieve typical Background section structure + typical event sequences (from WP5 sequence motifs).
4. **Draft** — assemble the Background in canonical order (introduction, run-up to first contact, contact and NDA, exclusivity dance, negotiation, board meetings with committee interleaved, disclosures, signing).
5. **Diff against corpus norms** — anything the corpus routinely has that the input lacks → gap report.
6. **Diff intentional omissions** — anything in the input that the draft excluded → omissions log with rationale.
7. **Privilege scan** — pre-shipped regex + LLM classifier flags likely-privileged content ("counsel advised", "attorney-client", "work product"). Never includes flagged content in the draft; puts it in a separate "flagged for review" box.

## Corpus-norm driver

The tool ships with a `background_norms.yaml` that captures cohort-typical structure:

```yaml
biopharma_2022plus_onestep:
  typical_sections_in_order:
    - initial_engagement_with_bankers
    - first_bidder_contact
    - nda
    - management_projections_delivery
    - board_committee_formation
    - competing_outreach_summary
    - price_negotiation_rounds
    - exclusivity_period
    - final_terms_and_signing
  typical_events_present:
    - {event_type: financial_advisor_conflict_cleared, presence_rate: 0.75}
    - {event_type: nda_signed, presence_rate: 1.0}
    - {event_type: management_projections_delivered, presence_rate: 0.95}
    ...
```

This YAML is auto-derived from WP5 mining output and refreshed monthly. Attorneys can override for a given draft.

## Privilege preservation

- All processing runs against enterprise Claude on the firm's VPC (see `ENTERPRISE-CLAUDE.md`).
- No draft, chronology, or annotation leaves the firm.
- Privilege scanner uses a **local-only** classifier; nothing outbound.
- Output document watermarked with "DRAFT — Attorney Work Product" header.
- Storage: firm's Supabase/S3, encrypted at rest.

## UI

Web UI at `/draft-background`:

- Left pane: chronology input (free-text or table).
- Middle: generated draft with hover-annotations.
- Right: gap report + omissions + privilege flags.
- Bottom bar: "regenerate", "adjust posture", "export .docx".

## Verify

- [ ] Feed a chronology derived from Dyax's actual events (subset only) → tool identifies missing "no prior work" advisor-clearance event as a gap, citing Dyax as the corpus example.
- [ ] Feed a chronology containing "counsel advised us to reject" → line lands in "flagged for review", not in the draft.
- [ ] Every paragraph in the draft has a working footnote to zone 2.
- [ ] Regeneration is deterministic modulo prompt seed (same input + same corpus snapshot → same draft).

## Exit criteria

Skill file loads in enterprise Claude, `/draft-background` route works end-to-end, output is a valid docx export, privilege scanner catches basic red flags, and gap report references at least 3 corpus norms with citations.
