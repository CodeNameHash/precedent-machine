# WP3 — LLM extractor

## Goal

For each `event_paragraph` or `related_party_paragraph`, extract structured `events` + `event_actors` + related rows with verbatim spans and the three-part hallucination guard applied. All processing runs against the enterprise Claude endpoint (see `wp/ENTERPRISE-CLAUDE.md`).

## Extractor contract

Input: one paragraph, its char offsets in the normalized text, filing metadata, deal metadata.

Output: zero or more `event` rows, each with:
- `event_type` (from enum in WP1)
- `date_start`, `date_end`, `date_expression`
- `verbatim_span` — the substring the extractor cites
- `char_start`, `char_end` — offsets of that substring
- `narrative_summary` — 1 sentence
- `event_actors[]` — `{actor_name, role, is_related_party?, related_party_type?, role_notes?}`
- Optional side objects — `actor_relationships`, `contingent_arrangements`, `termination_fees`, `price_terms_update`

## Hallucination guard (mandatory)

Every returned event must pass all three checks. If any fails, insert with `hallucination_check_passed=false` and `unverified_reason` set. Never silently drop.

1. **Date in span.** If `date_start` or `date_end` is set, the corresponding string must appear literally inside `verbatim_span`. If only `date_expression` is set, that expression must appear literally.
2. **Actor in span.** At least one `actor_name` from `event_actors` must appear literally in `verbatim_span`.
3. **Span size.** `char_end - char_start ≤ 800`. Larger → split into multiple events.

## Prompt structure (see fixtures in APPENDIX)

System prompt sections:
- **Role**: extract Background-of-the-Merger events into structured JSON matching the schema.
- **Filing context**: form type, filing date, deal parties, PM `deal_id`.
- **Enum reference**: the full `event_type` and `actor_role` enum from WP1.
- **Verbatim citation rule**: every event carries a substring; you may not paraphrase into the citation.
- **Party-alias rule**: pseudonyms ("Party A") are deal-scoped actors; treat them as first-class.
- **Counsel typology**: distinguish M&A counsel, regular outside counsel, specialty counsel, conflicts counsel (see APPENDIX fixture: SkyWater/Paul Weiss+Foley).
- **Conflict-vs-clearance distinction**: "a director had an ownership interest" and "no director had any conflict" are both events, of different types.

## Actor resolution

The extractor emits actor names; a post-processor resolves them to `actors.id`:

1. Exact match on `canonical_name` → use.
2. Exact match on `actor_aliases.alias` (respecting scope) → use.
3. Fuzzy match (edit distance ≤ 2, normalized): flag for review, don't auto-merge.
4. No match: create new `actors` row; if the name matches "Party [A-Z]" or "Company [A-Z]", set `is_pseudonym=true` and `deal_id` to scope.

## Party-pseudonym handling

Pseudonyms are deal-scoped. Prometheus's "Party X" is not SecureWorks's "Party X". The extractor must always emit the deal_id along with the pseudonym so the resolver scopes correctly. Rule: if `actor_name` matches `/^Part(y|ies) [A-Z]$/` or `/^Compan(y|ies) [A-Z]$/`, treat as pseudonym.

## Special event types — extraction notes

### Financial advisor conflict / clearance

Signal phrases to seed the extractor with (from real deals):

- **Clearance** (Dyax): "*a representative of Centerview confirmed for the board of directors that it had done no prior work for [bidder] and was not engaged on any current assignment for [bidder]*" → `financial_advisor_conflict_cleared`, actor Centerview, role `target_financial_advisor`, `verbatim_span` = the quote.
- **Disclosure letter** (Redfin): "*representatives of Goldman Sachs sent Redfin a customary disclosure letter regarding its relationships with Rocket and other relevant parties*" → `financial_advisor_disclosure_letter_delivered`. Note: this event usually implies a companion `actor_relationships` row for each material relationship listed; if the letter's contents aren't in the Background, do not fabricate rows — leave as event-only.
- **Live conflict** (Covance): "*this could raise a potential conflict of interest for Goldman Sachs*" followed by board deliberation → `financial_advisor_conflict_disclosed` + subsequent `financial_advisor_conflict_cleared` if resolved.

### Legal counsel conflict / clearance

Signal phrases:

- Explicit prior representation: "*[Firm] had previously represented [party] in [matter]*" → `legal_counsel_conflict_disclosed` + `actor_relationships(prior_legal_representation)`.
- Concurrent representation: "*[Firm] also acts as counsel to [affiliate]*" → `legal_counsel_conflict_disclosed` + `actor_relationships(concurrent_legal_representation)`.
- Regular vs M&A distinction (SkyWater): "*Paul, Weiss ... and SkyWater's regular outside legal counsel, Foley & Lardner LLP*" → two `legal_counsel_engaged` events, one with role `target_legal_counsel`, one with role `target_regular_counsel`. Store `role_notes` verbatim.
- Waiver: "*the [committee] considered and approved the retention notwithstanding the prior engagement*" → `legal_counsel_conflict_cleared`, `disclosed_status='waived'`, `cleared_by='special_committee'` on the paired `actor_relationships` row.

### Director / management conflicts

- Ownership: "*one director had an ownership interest in a corporation that*" → `director_ownership_disclosed` + `actor_relationships(ownership_interest, disclosed_status='immaterial'|'material')`.
- Family: "*[director]'s spouse works at [bidder]*" → `family_member_relationship_disclosed` + `actor_relationships(family_member)`.
- Blanket clearance: "*the board of directors confirmed again that there were no conflicts of interest*" → `director_conflict_cleared`, actors are all directors (may not name them individually — that's fine, use pseudonym `Board (Dyax)`).

### Party-A workflow (multi-bidder processes)

When a paragraph names "Party A":
1. Emit event with actor `{actor_name: "Party A", is_pseudonym: true, deal_id: <this deal>}`.
2. Emit companion event `outreach_by_target` or `outreach_by_bidder` if implied.
3. Do not attempt to de-anonymize.

Post-processing rule: within one deal, `Party A` mentions collapse to one `actors` row (via `actor_aliases` scoped to deal_id).

## Cost target

Per deal, all events, first pass: ≤ $0.50 at Claude Sonnet pricing on the enterprise endpoint. Achieved by (a) paragraph pre-classifier filtering ~40-60% of paragraphs before extraction, (b) batching paragraphs where safe, (c) small prompts, big outputs.

## Verify (using APPENDIX fixtures)

- [ ] Extract Dyax Background: produces `financial_advisor_conflict_cleared` event citing Centerview quote.
- [ ] Extract Redfin Background: produces `financial_advisor_disclosure_letter_delivered` citing Goldman disclosure letter quote.
- [ ] Extract SkyWater Background: produces two `legal_counsel_engaged` events (Paul Weiss as M&A, Foley as regular), one `legal_counsel_role_change` if applicable.
- [ ] Extract Prometheus Background: `distinct_parties_named` in resulting actors = ['V','W','X','Y','Z'] all scoped to that deal.
- [ ] Frontier Background: extractor emits ≥ 5 `outreach_by_target` or `outreach_by_bidder` events, one per Party A–E.
- [ ] Every event passes the three-part guard OR is flagged `unverified` with a reason string.

## Exit criteria

Extractor v0.1 runs end-to-end on 3 deals with no unverified events > 20% of total, and no hallucination check bypasses.
