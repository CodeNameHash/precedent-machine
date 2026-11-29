# Extraction quality — guard-failure audit (extractor v0.1.1 → v0.2.0)

Date: 2026-07-08. Scope: the 11-deal seed corpus extracted at `extractor-v0.1.1`
(992 events, 74 unverified, 92.5% guard pass). Every unverified event was
pulled and hand-categorized. Changes below were validated by wiping and
re-extracting ONE deal (Dyax, the worst at 16.3% unverified) at v0.2.0.

## Root-cause table

| Guard reason | n | Root cause (from reading all failing rows) |
|---|---|---|
| `date_not_in_span` | 39 | **(a) ~85%:** the paragraph opens with the date ("On September 13, 2015, the board met…"), the model cites a *later* sentence in that paragraph and reports the paragraph's date, but the date phrase is outside the cited span. Event and date are correct; the citation is not self-contained. **(b) ~15%:** date imported from a *neighbouring* paragraph in the batch ("Later in the day…", `date_expression: "the meeting"`), a genuine rule violation enabled by multi-paragraph batching. |
| `span_not_found_in_source` | 13 | **(a) ~5:** stitched spans — the model joined non-contiguous sentences with "..." (e.g. `…(the "July 10 Meeting")... The Board then reviewed…`). **(b) ~4:** punctuation transcription — straight `'` `"` `-` where the filing has curly `’` `“` `–` ("Brookfield's request", "Kraft's"). Not a hallucination; a locator encoding gap. **(c) rest:** light paraphrase (reworded verbs, dropped parentheticals). |
| `actor_not_in_span` | 12 | Span cites a sentence with only generic references ("the parties", "the Company", "counsel"); actors were correctly resolved from surrounding context but never named inside the span. One event carried zero actors. |
| `span_exceeds_800_chars` | 11 | Spans of 831–1044 chars — the model cited whole passages instead of splitting or picking the probative sentence. All near-misses; none was an attempt to smuggle content. |

Notably absent: fabricated events. Every failure mode is a *citation-construction*
error around a real event, not an invented fact.

## Changes shipped (v0.2.0)

1. **Prompt (evidence-driven, one bump):**
   - Rule 1: span must be ONE CONTIGUOUS substring; "..." / merged sentences named explicitly as hallucinated citations; "cite the single most probative sentence" as the length fallback.
   - Rule 2: span MUST start at or before the date phrase when citing later sentences of a dated paragraph; if that busts 800 chars, null the dates; "later that day" resolving to an earlier paragraph's date named explicitly as forbidden.
   - New rule 10: at least one `actors[].name` must appear in the span; extend the span to a naming stretch when the sentence says "the parties".
   - Final 4-point self-check (span contiguity, date-in-span, actor-in-span, ≤800 count) appended to the system prompt.
2. **Locator (code, no guard change):** `locateSpan` now folds typographic punctuation 1:1 (`’→'`, `“→"`, `–→-`, NBSP→space) on both sides before matching. Offsets are preserved; verbatim matching is still required — this removes the encoding class (b) above, nothing else.

The three-part guard itself is untouched.

## Before / after (Dyax revalidation, wipe + re-extract)

| | v0.1.1 | v0.2.0 |
|---|---|---|
| Events stored | 49 | 51 |
| Verified | 41 (83.7%) | **50 (98.0%)** |
| Unverified | 8 (all `date_not_in_span`) | 1 (`date_not_in_span`, imported-date subclass b) |
| MVP-gate events | — | `financial_advisor_conflict_cleared` ×2, `ownership_interest` relationship row intact |
| Wall time | (part of a 96-min 11-deal run, ≈8–9 min/deal avg) | **166 s** (6 LLM calls, concurrency 4) |

The surviving failure is the hard subclass: an undated paragraph whose event the
model dated from the previous paragraph ("Following this meeting, Mr. Christensen
communicated…" + `September 23, 2015`). See recommendation 3.

## Recommendations (not yet implemented)

1. **Re-extract the other 10 seed deals at v0.2.0** (per-deal `--only <target> --wipe`) before WP4 freezes rule fixtures against stored events. Expected corpus-wide guard pass ≈97–98% based on Dyax. Coordinate with wp4-rules first — their fixtures may pin current event ids.
2. **Relocation backfill** for the 12 `span_not_found_in_source` rows: a `wp3-reguard`-style script re-running the folded `locateSpan` over stored paragraphs would upgrade the ~4 punctuation-mismatch events without any LLM spend.
3. **Deterministic date-span extension (candidate v0.2.1):** when `date_expression` parses and the phrase appears in the *same paragraph* before `char_start`, extend `char_start` backwards to include it (span text re-sliced from the immutable source, so the citation stays verbatim). This converts residual class (a) failures in code with zero prompt risk. Needs fixture tests before shipping.
4. **Single-paragraph dating discipline at 5k scale:** class (b) date imports are enabled by multi-paragraph batches. If they persist at scale, prepend per-paragraph "[paragraph i — no date stated]" markers rather than shrinking batches (batching is the main cost lever).

## Timing breakdown (measured 2026-07-08)

- Trivial `claude -p` CLI call: **~3.0 s** end-to-end → process startup is ~2–3 s/call, ≈6 min of the original 96-min run (118 calls). Minor.
- Supabase REST round trip: **~145 ms**. v0.1.1 wrote per-row (≈3k calls ≈6–7 min, serialized *after* each deal's LLM phase). v0.2.0 bulk-writes per batch: Dyax total DB time **4.9 s** for 51 events + 145 actor rows.
- **Model latency dominates:** Dyax v0.2.0 cumulative LLM time 567 s across 6 calls (≈95 s/call); wall 166 s at concurrency 4 (≈85% parallel efficiency).
- Projected full-corpus first pass: ~118 calls × ~95 s ÷ 4 ≈ **47 min** on CLI (was ~96), ÷ 8 ≈ **23 min** on the API backend. Running 2–3 *deals* concurrently against the shared backend limiter would remove the per-deal apply barrier and approach the theoretical floor.
