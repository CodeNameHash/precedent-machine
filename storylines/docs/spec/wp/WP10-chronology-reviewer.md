# WP10 — Chronology reviewer

## Goal

Attorney pastes a draft chronology (theirs or a colleague's). Tool reviews it against the corpus + Storylines' event graph and returns:

- **Coverage gaps** — canonical events / disclosures / relationships that corpus norms suggest are missing
- **Sequencing issues** — events in an order the corpus finds unusual (e.g. exclusivity before NDA)
- **Ambiguity flags** — undated events, unnamed actors, "at some point" phrasing
- **Privilege risks** — lines that read like they contain privileged content and should be scrubbed before any external disclosure
- **Storyline risks** — patterns that would fire a Storylines rule if written this way (e.g. "*bidder demanded exclusivity by 5pm*" would fire `exclusivity_ultimatum` — is that the impression the drafter wants to give?)
- **Corpus comparators** — for each event in the input, one or two corpus events of the same type, cited, so the reviewer can compare phrasing

This is a **review pass** on an existing draft, distinct from WP9 which drafts from scratch.

## Input

- Raw draft chronology (free-form, table, or structured JSON export)
- Deal facts (target, bidder, structure, announce date, PM `deal_id`)
- Review posture (optional): "adversarial" (assume opposing counsel will read this), "internal" (partner review), "regulator" (SEC readiness)

## Output structure

A single markdown review document:

### Section 1 — Coverage matrix

Table of canonical Background events for this cohort, with a column showing whether the draft contains each. From WP5 mining:

| Canonical event | Corpus presence | In draft? | Notes |
|---|---|---|---|
| `nda_signed` | 100% | ✅ (line 12) | Date present |
| `financial_advisor_conflict_cleared` | 75% | ❌ | Missing; consider Dyax phrasing |
| `management_projections_delivered` | 95% | ⚠️ (line 34) | Present but no delivery date |
| `special_committee_formed` | 30% | ❌ | Rare for this cohort; not a gap |

### Section 2 — Sequence issues

Diff the draft's event order against corpus sequence motifs (WP5 Level 2). Flag deviations:

> **Line 8 comes before Line 6 chronologically.** In your draft, "board approved retention of Goldman" (dated March 15) appears before "board discussed potential retention of Goldman" (dated March 12). Corpus norm places discussion before approval. Likely typo.

> **Missing intermediate step.** Your draft jumps from `indication_received` (line 22) directly to `agreement_signed` (line 25) with no `negotiation_meeting` events between. Corpus median for this cohort: 4 negotiation events. Consider whether this compression is deliberate.

### Section 3 — Ambiguity flags

For each event in the input:
- Missing date → flag
- Missing actor → flag
- Vague phrasing ("around this time", "at some point") → flag with proposed fix from corpus
- Multiple actors collapsed into one → flag ("who specifically at Goldman?")

### Section 4 — Privilege risk

Local-only classifier scans each line. Output categories:
- **RED** — likely privileged as written. Example markers: "counsel advised", "attorney-client", "we should not disclose", "strategy against opposing counsel". Refuse to leave the firm in this form.
- **YELLOW** — borderline. Example: bare mentions of counsel discussions without labels. Suggest rewrite.
- **GREEN** — safe as written.

Every RED and YELLOW line gets a rewrite suggestion (or "delete this line").

### Section 5 — Storyline preview

Runs the WP4 rule engine against the draft (as if it were a real Background). Any rule that would fire produces a preview card:

> If filed as-is, this Background would fire the `exclusivity_ultimatum` storyline because of the language in line 41: *"unless we agree by end of business today"*. Is that the impression you want to leave? Corpus deals with this storyline fire: Apogee/AbbVie (2026), [1 other]. Consider softer phrasing options — see corpus examples.

### Section 6 — Corpus comparators

For each event type in the input, retrieve 1-2 corpus events of the same type from the same cohort and show verbatim quotes side by side. The reviewer sees "here's how three other biopharma boards phrased their advisor conflict clearance" and can decide whether to match, diverge, or borrow.

## Method

1. **Parse draft** — LLM normalizes to structured event list with source-line pointers.
2. **Coverage check** — compare against `background_norms.yaml` for the cohort (from WP5).
3. **Sequence check** — align against corpus motifs; flag deviations.
4. **Ambiguity/privilege scan** — line-by-line classifier.
5. **Storyline preview** — feed parsed events into rule engine (dry run).
6. **Retrieve comparators** — for each event type, vector search Storylines' events for cohort-matched examples.
7. **Assemble review markdown** with all sections above.

## Corpus comparators — evidence quality gate

Comparators come with citations to real filings. If no corpus comparator exists for an event type (rare event), say so:

> No corpus comparator available for `foreign_regulator_meeting`. This event is rare in the seed corpus (present in 2/40 deals). Manual review suggested.

## Privilege preservation

Same as WP9. All processing runs against enterprise Claude on the firm's VPC. No draft leaves. Privilege classifier is local. Review document watermarked "DRAFT — Attorney Work Product".

## UI

Web UI at `/review-chronology`:

- Left pane: paste draft.
- Middle pane: renders review sections 1-6 interactively, with click-through to citations.
- Right rail: privilege flags with severity + rewrite suggestions.
- Bottom bar: "export review as .docx", "apply suggested fixes" (produces a revised draft that WP9 can further refine).

Deep link: from any deal in WP6 UI, click "review chronology" to feed the deal's Storylines events into WP10 for a self-audit.

## Verify

- [ ] Feed the Apogee AbbVie Background verbatim → tool reports it would fire `exclusivity_ultimatum`, `contingent_payout_concentrated_at_target_leadership`, `family_member_at_bidder`.
- [ ] Feed a chronology missing NDA execution date → coverage matrix flags it, cites corpus norm.
- [ ] Feed a chronology containing "our counsel advised us not to disclose X" → line marked RED with rewrite.
- [ ] Every event type in the input has ≥ 1 comparator in the output where the corpus has enough examples.

## Exit criteria

Skill file loads in enterprise Claude, `/review-chronology` route works, review document is exportable as .docx, privilege classifier catches obvious red flags, storyline preview correctly predicts what rules would fire.
