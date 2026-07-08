# WP2 — Ingest, filing-type branching, section locator

## Goal

Fetch proxy/information-statement/S-4 filings from EDGAR, produce immutable `filing_versions` rows with normalized HTML that preserves headings, and locate the Background section (and adjacent sections) correctly across filing-type variants.

## Filing-type coverage matrix (do not narrow this)

Every deal in the PM sample of 10 exercised one of these paths. All must work day one:

| Form type | Filer | Section location | Notes |
|---|---|---|---|
| `DEFM14A` | Target | Background in proxy body | Default path, 7 of 10 in sample |
| `PREM14A` | Target | Same as DEFM14A but preliminary | Extract, tag `preliminary=true` |
| `DEFR14A` | Target | Revised | Treat as new filing_version supersede |
| `SC 14D9` | Target (tender) | Item 4 of Schedule | Different structure — nested items |
| `DEFM14C` | Target (majority consent) | Background in information statement | SecureWorks path |
| `S-4` / `S-4/A` | Acquirer | Background in acquirer's registration statement | SkyWater (stock-for-stock) |
| `DEFA14A` | Target | Additional / supplemental — usually short | Treat as re-extraction trigger, not primary source |
| `DFAN14A` | Third-party (activist) | Opposition materials | Contested deals; first-class |
| `PREC14A` / `DEFC14A` | Third-party | Contested proxy | Contested deals; first-class |

**Concrete outcome:** the fetcher branches by `form_type` and each branch owns the correct section locator prompt/heuristic.

## Fetch pipeline

1. `scripts/edgar-watch.js` (cron every 15m) polls EDGAR for new filings under target CIKs of interest.
2. `scripts/edgar-fetch.js` downloads primary document HTML, computes `sha256` content hash.
3. If content hash unchanged, no new `filing_versions` row.
4. If new, create `filings` (or reuse), create new `filing_versions`, upload raw bytes to Supabase Storage.

**Rate limit.** Single Redis token bucket (or Supabase edge function counter) at 8 req/s across all workers. This is a shared ceiling, not a per-process delay.

## Normalization

Raw EDGAR HTML is stripped and re-normalized with `<h_synth level=N>` tags derived from font-size + weight heuristics (v2 defect #11). The normalized text plus the section_map is what the extractor sees.

Steps:
1. Parse HTML with `cheerio` or `parse5`.
2. Walk the DOM. Assign every text node a `synth_level` based on:
   - Explicit `<h1>`–`<h6>` → level 1–6.
   - `<b>` / `<strong>` / bold styling + short line (≤ 80 chars) + no trailing sentence punctuation → level 4.
   - `<span style="text-transform: uppercase">` short line → level 3.
   - `<td>` with bold styling and standalone cell → level 5.
3. Emit normalized text with `<h_synth level=N>heading text</h_synth>` inline markers.
4. Save to Supabase Storage; store URL on `filing_versions.normalized_text_url`.

## Section locator

Per-form-type locator returns `{section_name: [char_start, char_end]}` for known sections:

- `background`
- `reasons_for_the_merger` (a/k/a `reasons_for_the_offer`)
- `recommendation_of_the_board`
- `opinion_of_financial_advisor` (may repeat — one per advisor)
- `prospective_financial_information`
- `interests_of_directors_and_officers`
- `regulatory_approvals`
- `litigation_related_to_the_merger`

**Locator strategy per form type:**

- `DEFM14A` / `PREM14A` / `DEFM14C` / `DEFR14A`: match `<h_synth>` tags via a regex library keyed to canonical section titles + fuzzy variants ("Background of the Merger", "Background of the Transaction", "Background of the Offer", "Background of the Consent Solicitation").
- `SC 14D9`: match "Item 4. The Solicitation or Recommendation" then sub-heading "Background of the Offer" or "Background of the Solicitation".
- `S-4 / S-4/A`: match "The Merger" super-section, then "Background of the Merger" sub-section. Warning: on stock-for-stock deals the acquirer's S-4 usually contains this, not the target's proxy.
- Opposition filings (`DFAN14A` etc.): heading is often just "Reasons to Vote Against" or "Background" — locate loosely, always with human review flag set.

**Multiple occurrences.** The regex will hit the TOC entry first and the actual section body second. Rule: pick the occurrence with the longest run of body text until the next known heading. See `scripts/find-section-longest-run.js`.

## Paragraph classifier (v2 defect #12)

Before the expensive event extractor runs, classify every paragraph in the Background section as:

- `event_paragraph` — date-anchored, actor-anchored process paragraph
- `context_paragraph` — reasoning, market color, therapeutic-area explanation
- `boilerplate_paragraph` — legal formalities, forward-looking statement caveats
- `related_party_paragraph` — disclosure of conflicts, related parties, contingent arrangements
- `interests_paragraph` — director/officer interests summary

Classifier is a small model (Claude Haiku equivalent or on-device 8B). Cost target: <$0.001 per deal. Only `event_paragraph` and `related_party_paragraph` go to the expensive extractor. Others are indexed for retrieval but not extracted.

## Verify

- [ ] Fetch and normalize Redfin DEFM14A (2025-05-05): section_map contains `background`, `reasons_for_the_merger`, `opinion_of_financial_advisor` (×2, one per advisor), `interests_of_directors_and_officers`.
- [ ] Fetch and normalize SecureWorks **DEFM14C** (2024-11-22): section_map contains `background`. Do not fail.
- [ ] Fetch and normalize IonQ **S-4/A** (2026-03-27, contains SkyWater deal): section_map contains `background` under "The Merger". Do not fail.
- [ ] Fetch Kraft/Heinz DEFM14A (2015-06-02, older/pre-iXBRL): section_map contains `background`. Do not fail on the older HTML structure.
- [ ] Paragraph classifier on Prometheus Background: ≥60% of paragraphs are `event_paragraph` or `related_party_paragraph`; classifier cost per deal < $0.005.

## Exit criteria

Every filing in the PM seed corpus (~40 deals) produces at least one `filing_versions` row with a non-empty `section_map` containing a `background` span. Failures logged with reason; no silent drops.
