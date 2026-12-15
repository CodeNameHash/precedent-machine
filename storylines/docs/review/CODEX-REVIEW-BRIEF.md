# Deal Storylines — external review brief

Audience: a frontier-model reviewer doing a root-and-branch audit of this
codebase and its method. Nothing in this document is marketing. Where the
system is weak, the weakness is stated; the reviewer's job is to find the
ones this document does not know about.

## 1. What the project is for

Turn the "Background of the Merger" sections of SEC merger filings (proxy
statements, 14D-9s, DEFA14As) into a **typed, citable ledger of process
events** — who approached whom, what was bid, what the board did, what terms
moved — such that:

1. every assertion the product shows can be traced, field by field, to a
   verbatim span of a specific filing at specific character offsets
   ("fully baked chain of derivation", the owner's phrase);
2. a corpus of deals becomes queryable by meaning ("how do people phrase
   turning down exclusivity?") with answers that are quoted passages, never
   summaries;
3. deal-process analytics (bid trajectories, days-to-sign, termination-fee
   norms) are computed from typed fields with published derivations, never
   from model prose.

The product surfaces are: a per-deal **Merger Brief** (timeline + analysis
tabs), a **Phrasebook** (NL question → typed query → cited passages, plus
browse/filter entry points), and a deals index. The owner (Ben) is a senior
M&A practitioner; the bar is "would survive a lawyer reading the filing
side by side."

## 2. Governing law (read these first)

- `docs/spec/REBUILD-ROADMAP.md` — the 31-step plan, gates G0–G5, and the
  numbered principles cited throughout the code. The ones that bind
  everything:
  - **Principle 7**: vocabulary (action types, attribute dimensions/values,
    concepts, stats) changes ONLY via owner-approved seeds in
    `db/seeds/vocab/`. No agent invents a type, dimension, value, or
    concept predicate. Ever.
  - **IV.5 rule 2 (no invented prose)**: rendered text is either a verbatim
    span, a typed field, or a hand-written presentation label for a typed
    field combination. Nothing paraphrases the filing.
  - **Lineage**: every DB write carries `produced_by_run_id` (a
    `pipeline_runs` row); every `row_version` bump has exactly one
    explaining `l2_revisions` row; rows are never deleted, they are
    superseded (`superseded_at`/`superseded_by_id`).
- `CLAUDE.md` — session rules, including the binding UI copy rule (no
  unnecessary/duplicative interface text).

## 3. The derivation chain, source to output

### 3.1 Ingest and normalize
- `lib/edgar.js`, `lib/ingest.js` — fetch filings from EDGAR;
  `lib/normalize.js` produces a normalized plain text per filing version
  (stored in Supabase Storage; `filing_versions.normalized_text_url`,
  `char_count`). Page furniture (TOC repeats) is marked with synthesized
  `<h_synth>` headings; `lib/storylines/context-clamp.js` keeps furniture
  out of rendered context windows.
- `lib/locate-sections.js` finds the Background-of-the-Merger section
  bounds inside the normalized text.

### 3.2 Extraction (L2)
- `lib/extract/*` + `scripts/` runners produce **actions**: one row per
  narrated process event, with `action_type` (one of 84 registry keys),
  `verbatim_span` (the exact filing text), `char_start/char_end` (offsets
  into the normalized text), typed columns (`occurred_on`, `date_kind`,
  `date_lo/hi`, `date_method`, `channel`, `valence`, `publicity`, `cause`,
  `agreement_type`, `document_stage`) and a registry-governed `attrs` jsonb
  bag. Guard checks (`guard_passed`, `unverified_reason`) mark rows whose
  extraction did not verify.
- `action_participants` link actions to `actors` (canonical names, typed:
  company / individual / financial_advisor / law_firm / regulator) with
  `role` (actor/counterparty/present/recipient), `side` (bidder/target),
  `cardinality` for aggregates.
- Sibling typed stores, all span-anchored the same way: `positions` (term
  negotiation states), `consideration_packages` (+ components: form, amount,
  range, contingency, payer; `headline_per_share` with `headline_basis`
  derivations and `excluded[]` accounting), `postures`, `agreements` +
  `agreement_versions`, `holdings`, `interests`, `tracks` (one per
  counterparty), `track_phases`, `deal_phases`, `action_links`
  (retells/references between narrations), `deal_facts`.

### 3.3 Resolution & repair passes (all run-stamped, all revision-logged)
- `scripts/resolve/*` — track/phase assignment over the live ledger.
- `scripts/econ/*` — package/position economics; stated package totals
  outrank component sums; tiered prices never sum; target-paid dividends
  are never offer prices.
- `scripts/enrich/apply-enrich.js` — step-6/7 owner-signed enrichment.
- `scripts/enrich/merge-board-continuations.js` + `lib/enrich/board-merge.js`
  — repair for extractor over-segmentation: consecutive same-day,
  same-filing, same-type board/committee rows whose spans are adjacent are
  ONE meeting; merges only when the combined span re-fetched from the
  filing is byte-exact (opens with the survivor's span, closes with the
  last row's) and the later span contains no new-meeting opener. Applied
  2026-07-27: 33 groups, 37 rows superseded, 71 revisions.
- `scripts/enrich/inherit-anaphora-dates.js` — undated rows whose spans
  open with same-day anaphora ("Later on the same day…", "Following the
  meeting…") inherit the nearest preceding dated row's day: strong
  anaphors → `date_method='contained_in_dated_occasion'` (rendered as a
  normal date), weak anaphors → `date_method='narrative_interval'`
  (rendered with an approximate marker). Text-triggered only; positional
  proximity alone never assigns a date. Guards: explicit date in the span
  blocks inheritance; same filing within 4000 chars. Applied 2026-07-27:
  3 strong + 5 weak. The continuation-merge machinery gained two further
  guards for undated fragments at a widened 300-char gap: `intruder_span`
  (another live action's text inside the newly swallowed gap blocks the
  merge — caught a real case) and `gap_contains_dateline` ("On <Month>
  <day>," inside the gap means an unextracted event sits between). One
  cascade (528-char unextracted gap) is deliberately unapplied, pending
  the owner.

### 3.4 Publishing
- `scripts/publish/*`, `lib/publish/*` — cut releases (`releases` table,
  watermarks); `deal_summaries` (per-deal headline facts + per-type counts)
  and `agg_stats` (the signed stat registry, II.9) are published with
  derivations; a verify step replays published counts against the ledger
  (raw-vs-raw; span dedup is presentation-side and accounted separately).
  A stat the publisher cannot stand behind is suppressed, visibly.

### 3.5 Serving
- Credentials: `lib/server/env.js` (parses `.env.local`; Vercel env
  snapshot; enforces the expected Supabase project ref). Reads via
  PostgREST only (`lib/server/rest-client.js`); pages are server-rendered.
- **Merger Brief**: `lib/server/merger-brief-adapter.js` rebuilds the page
  object from live ledger rows. Titles come from
  `lib/storylines/event-title.js` — a pure function of typed fields with a
  per-rule id (`titleRule`) so every title is traceable to the fields that
  produced it; the floor is the registry's own `display_label`. Display
  rules with owner-stated semantics: bid-ness is a property of the action
  TYPE (family F2 + approach/match/retrade), never of a package being
  narrated nearby; a priced event announces its package once, on one line
  (full mix, e.g. "cash $45.00/share + CVR up to $22.50/share"); a title
  never names one party when the ledger records two (it names all, with
  correct conjugation, or declines); the board is only the performer when
  the participant rows say so — `on_behalf_of` renders as ", as directed by
  the board".
- **Phrasebook**: `lib/query-nl/*` compiles a question to a typed Query IR
  — deterministic lexicon over registry-grounded triggers (concept rules
  carry the concept's owner-approved `compiled_predicate` verbatim; literal
  rules emit registry keys only), typo correction bounded and disclosed,
  refusals typed with nearest-concept suggestions, NO
  closest-match-and-hope fallback. `lib/query-ir/validate.js` validates;
  `lib/query-exec/*` executes over PostgREST with limit contracts and
  coverage/recall banners. Browse entry points (concept chips, full
  vocabulary type/sub-category filters, curated party-role queries) submit
  pre-validated IRs through the same executor — one door.
- `pages/api/storylines/span-context.js` + `lib/server/filing-text.js` —
  progressive context around a span via ranged storage reads, clamped past
  page furniture, span never truncated.

## 4. Codebase orientation

    pages/storylines/          the product (index=phrasebook+deal index,
                               deals/[dealId]=Merger Brief, trust)
    pages/deals/[dealId]/      LEGACY surfaces (old pipeline data model);
                               background.js renders filing text + old-model
                               extraction marks
    components/chrome/brief/   masthead/banner/tray (PM design language)
    components/merger/         timeline, tabs, disclosure (brief-skinned)
    components/storylines/     phrasebook + library + deal plumbing
    lib/storylines/            event titles, timeline grouping, IR-in-URL,
                               context clamp, registry labels
    lib/server/                env, REST client, page data adapters
    lib/query-nl|ir|exec/      question → IR → execution
    lib/enrich/, scripts/      extraction-repair and enrichment passes
    db/seeds/vocab/            THE vocabulary (owner-approved; Principle 7)
    norms/, rules/             drafting norms and rule packs (drafting side)
    tests/                     ~1,300 node --test tests; fixtures mirror live
                               shapes; "tests are the deliverable"
    docs/spec/REBUILD-ROADMAP.md  the law

The Precedent Machine (`/workspace/precedent-machine`) is the owner's
sibling project; its review-page design language and its deals-table filter
engine were deliberately ported (see `styles/brief.css` header and
`components/storylines/library/deal-filters.js` provenance comments).

## 5. Known weaknesses and open issues (attack surface)

Honest list; none are secrets:

1. **Extractor over-segmentation** is a CLASS, repaired post-hoc for
   board/committee meetings only. Other multi-paragraph narrations (long
   negotiations, diligence sequences) may still be split into multiple
   actions of the same type.
2. **Span integrity defects found by the merge pass**: one stored span
   diverges from the filing by one character (rewritten punctuation); five
   rows declare char ranges inconsistent with their span lengths (one by
   7×). A dedicated audit pass has not run corpus-wide.
3. **Valence sparsity**: only 28 response rows carry valence; many titles
   fall back to weaker forms. Extraction recall for several exclusivity/
   response types is uncertified (surfaced in coverage banners).
4. **Advisor attribution is per side, not per bidder** (a v5 modeling
   choice). The UI says "Acquirer-side"; PM attributes to named buyers.
5. **Aggregate deal value is deliberately absent** (per-share only).
6. **Legacy surfaces**: `pages/deals/*` (incl. the Full background page's
   extraction marks) still read the OLD pipeline's tables — same project,
   different data model, not revision-disciplined like v5. Port pending.
7. **Chart bidder attribution** (`bidderOf` in the adapter) rank-picks one
   bidder-side company for bid-history points; umbrella rows narrating two
   bidders' proposals could mis-attribute a point (title layer no longer
   guesses; the chart layer still can).
8. **Trust/provenance disclosure** still renders machine keys (TrustStrip
   + executor banner) — deliberately exempted from the no-raw-keys test,
   flagged for rework.
9. **Projection changes are untyped**: delivery and board review (incl.
   directed revisions) are recorded; WHAT changed between projection sets
   is not — needs a vocabulary seed.
10. **Date inheritance** (anaphora pass) is text-triggered by a fixed
    opener list; openers outside the list stay undated by design. The list
    is a judgment surface: audit it.
11. **NL lexicon recall** is deterministic and threshold-tuned by hand; two
    recall gaps were found and fixed by inspection (projections flow,
    "determines not to accept"); assume more exist.
12. **Party-side predicates cannot run under a release watermark**:
    `action_participants` has no `deal_id`, so `rewindHops()` in
    `lib/query-exec/select.js` excludes every participant hop row as
    `deal_not_in_release` — a side/role filter compiles, executes, and
    returns zero under the pinned release the phrasebook always uses
    (verified: 1 row live, 0 pinned, on an otherwise-identical query).
    Until participants carry `deal_id` (or the executor joins
    action→deal), "who does what" filters are label semantics, not
    predicates. This is the sharpest known modeling gap.

## 6. What the reviewer should do

1. **Verify the chain**: pick 10 random timeline events on the Metsera and
   Kraft briefs; for each, walk title → titleRule → typed fields → span →
   filing offsets → EDGAR document. Any link that requires trusting prose
   is a finding.
2. **Attack the repair passes**: could the merge/anaphora guards
   (adjacency thresholds, opener regexes, byte-exact verification) merge
   two genuinely distinct events or assign a wrong day? Construct
   counterexamples against the fixtures in `tests/enrich/`.
3. **Audit the vocabulary boundary**: find any place rendered text or a
   query predicate did not come from `db/seeds/vocab/` or a hand-written
   label keyed to it (Principle 7 breaches).
4. **Check the economics rules** (`lib/resolve/packages.js`,
   `scripts/econ/*`): stated totals vs component sums, contingent ceilings,
   dividend-vs-offer-price, the `excluded[]` accounting.
5. **Check the query path end to end**: compile 20 practitioner questions;
   for refusals, judge whether the refusal is honest or a recall gap; for
   answers, verify the predicate matches the question's meaning (the
   silent-wrong-predicate failure mode is the one the design forbids).
6. **Review the lineage discipline**: sample `l2_revisions` /
   `pipeline_runs` for the three repair passes; confirm one revision per
   row_version bump and that supersessions reconstruct.
7. Grade the test suite against the failure modes above: what invariant is
   asserted nowhere?

Method notes for the reviewer: everything runs on `node --test` (globs, not
bare directories); server code reads credentials only through
`lib/server/env.js`; the live DB is reachable read-only via PostgREST with
the keys in `.env.local`; DB writes require a run receipt and revisions or
they are a defect by definition.
