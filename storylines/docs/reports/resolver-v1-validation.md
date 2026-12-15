# Resolver v1.0.0 — M2 validation report

**Run:** 2026-07-09, `node scripts/resolve-deal.js --all`, `_resolver_version = v1.0.0`, 12-deal corpus, LLM assist OFF (`DS_RESOLVE_LLM` unset) — every number below is from the deterministic passes alone.
**Spec:** [docs/architecture/DATA-MODEL-V2.md](../architecture/DATA-MODEL-V2.md) §4.2, §7 (M2).
**Inputs:** 1,139 current L1 mentions (238 undated = 20.9%), 1,185 Background paragraphs, 12 deals.
**Scope note:** R4 `bid_terms` and the `term_positions` pass are ON HOLD per the 2026-07-09 design review (unified "positions" model redesign). Their §4.1 tables exist but are unpopulated; no resolver or coverage numbers for them below. Active passes: R1, R2, R3, R5 (interests), R6.

## Headline numbers

| Metric | Value |
|---|---|
| Occurrences (current) | 1,098 from 1,139 mentions |
| References (mentions folded) | 41 (15 duplicate, 14 recap, 10 pluperfect_backstory, 2 cross_reference) |
| Dates: stated | 857 (78.1%) — 828 `stated_in_span` + 29 `stated_retrospectively` |
| Dates: contained | 136 (12.4%) |
| Dates: interval | 83 (7.6%) |
| Dates: unresolved | 22 (2.0%) — review queue, never guessed |
| Agreements / versions | 82 / 181 |
| Interests | 17 (vs 39 rows in the old conflicts projection) |
| Holdings | 16 |
| Review-queue flags | 53 |

## R1 — the 238 undated mentions (defect D1)

All 238 now have an explicit disposition; **91.2% are no longer floating**:

| Outcome | n | % of 238 |
|---|---|---|
| `contained_in_dated_occasion` (exact date inherited from the occasion anchor) | 123 | 51.7% |
| `narrative_interval` (bounded `[date_start, date_end]`, never collapsed to a point) | 83 | 34.9% |
| Folded into a dated occurrence as a reference | 11 | 4.6% |
| `unresolved` (dedicated undated tray + review queue) | 21 | 8.8% |

This matches the doc's forensic prediction: the majority of undated events are contained sub-events of a dated occasion (Locke Lord fiduciary-review-at-a-dated-board-meeting pattern). Every `contained` date equals a date verbatim in the anchor mention's span (invariant §5.2 checked mechanically below); every interval is bounded by two real dated occurrences in document order.

## R2 — references (defect D2)

41 references across 12 deals (Metsera the densest at 16 — its DEFA14A supplements re-narrate the proxy's history). 29 retrospective mentions with their own past date became `stated_retrospectively` occurrences (legitimately learned history, e.g. pre-process NDAs). 3 undated retrospective mentions matched nothing and are flagged `retrospective_unmatched` — the "note the same" case: stored, flagged, surfaced, not guessed.

## R3 — agreement lineages (defect D3)

82 agreements, 181 versions; **no bare "Draft" documents remain** — a draft with no agreement named in the span is not a lineage entry. Example chains (version_seq order):

| Deal | Agreement (thread) | Chain |
|---|---|---|
| Kraft | merger_agreement (Heinz) | initial_draft → initial_draft → revised_draft → execution → execution |
| Redfin | merger_agreement (Rocket) | initial_draft → revised_draft → revised_draft → execution |
| Metsera | merger_agreement (Pfizer) | revised_draft → execution; voting_support (Pfizer) ×3 execution |
| Envestnet | nda (Bain) | execution ×4 (successive NDAs/joinders in one thread) |
| Forest City | exclusivity (Brookfield) | 8 versions incl. extensions |
| SecureWorks | merger_agreement (Thoma Bravo/Sophos) | markup → markup → unknown |
| Dyax | cvr_agreement | initial_draft (CVR agreement draft distinct from merger agreement) |

Types: 30 merger_agreement, 24 nda, 10 voting_support, 9 disclosure_letter, 6 exclusivity, 1 each financing_commitment / process_letter / cvr_agreement. Version kinds: 83 execution, 37 revised_draft, 13 initial_draft, 7 markup, **41 unknown** (flagged `unclassified_version_kind`, review queue — not guessed; enabling the guarded LLM assist would reclassify these).

Re-typing resilience: both classifiers key off span language first; `event_type` is only a fallback hint. The planned documentation re-typing (`draft_shared` / `comments_shared` / `document_agreed`) will not break lineage assembly.

## R5 — interests vs the old conflicts projection (defect D5)

Old projection: **39** conflict rows (event-type family selection). New model: **17** interests, each with an identified holder, kind, status and `source_mention_ids`.

**False positives dropped (named):**
- Metsera `contingent_payout_disclosed` — "Pfizer's agreement to spend $1.5 billion towards the achievement of the CVR milestones" → excluded `deal_mechanic_contingency`. Metsera now shows **0** conflicts.
- Metsera `related_party_agreement_disclosed` ×2 — ARCH Venture Partners / Validae Health "voting and support agreements" → excluded `voting_support_agreement`, re-routed to **holdings** (both appear there) and to the voting_support **agreement lineage**.
- Corpus-wide: 36 candidate mentions excluded with reasons (deal-mechanic contingencies, voting/support agreements, process documents, no identified holder, no divided-loyalty cue).

**True positives kept (named, per the §7 fixture gate — also locked in unit tests `tests/resolve-interests.test.js`):**
- Dyax: Centerview clearance — `advisor_concurrent_engagement`, status `cleared` ("had done no prior work for Shire and was not engaged on any current assignment"). Plus Centerview `advisor_ownership` (cleared), director ownership/board rows.
- Covance: Goldman Sachs — disclosure + clearance mentions merged into one `advisor_concurrent_engagement`, status `cleared` (Company B concurrent work).
- Also kept: Forest City (Lazard cleared, Goldman + S&C prior engagements, two Ratner family relationships), SkyWater (Unterseher director ownership, Goldman cleared), Redfin (Lissy board seat cleared, Goldman disclosed), Kraft (Centerview cleared ×2 threads), Envestnet (Morgan Stanley ownership cleared).

Interest kinds: 7 advisor_prior_engagement, 2 advisor_concurrent_engagement, 2 advisor_ownership, 2 director_board_seat, 2 family_relationship, 2 director_ownership. 4 holderless candidates flagged `interest_missing_holder` (invariant §5.4: review queue, no row).

The inclusion/exclusion rules live in `lib/resolve/taxonomy.js` as data (with the `term_key` seed list) so the taxonomy can be re-cut after review without touching resolver code.

## R6 — holdings (defect D7)

16 holdings across 6 deals: Metsera (ARCH Venture Partners, Validae Health — the D7 miss, now present), SecureWorks (Dell), Kraft (Berkshire Hathaway, 3G Capital at 49% stated stake, Buffett, Lemann), Forest City (Ratner family ×2 founder, RMS LP, Starboard + Scopia activists), SkyWater (Unterseher). Stake stored only when stated in-span (verbatim `stake_text` alongside parsed `stake_pct`). 5 `holding_missing_subject` flags (bidder-shareholder mentions where the subject company actor could not be pinned — Kraft's Heinz/Parent actor split; upstream actor-canonicalization issue, queued).

## Invariant checks (§5, mechanical)

| Check | Result |
|---|---|
| §5.1 every L2 row carries `_resolver_version` + input mention ids | 0 violations |
| §5.2 `contained` date ≠ anchor's guard-verified stated date | 0 |
| §5.2 `contained` without an anchor mention | 0 |
| §5.2 `interval` without both real dated bounds | 0 |
| §5.3 mentions deleted by resolution | 0 (1,139 before = 1,139 after; references only re-stamp `mention_kind`) |
| §5.4 interests without identified holder / without sources | 0 / 0 |
| One current occurrence per primary mention | 0 duplicates |
| Idempotency | same-version re-run replaces its own rows (verified mid-run); version bump supersedes via `superseded_at`/`superseded_by_id` (WP7 mirror) |

## Review queue (§5.6)

53 flags + 22 unresolved-date occurrences, all queryable product surfaces (`resolver_flags`, `occurrences.date_kind = 'unresolved'`): 41 unclassified_version_kind, 5 holding_missing_subject, 4 interest_missing_holder, 3 retrospective_unmatched.

## Deviations from the doc's DDL sketch (§4.1)

1. `superseded_at` added to every L2 table (doc sketches it only on occurrences) — required by the §4.2 supersede-on-version-bump contract.
2. `event_references`: surrogate PK + unique `(mention_id, _resolver_version)` — the doc's `mention_id` PK cannot hold a superseded row and its successor simultaneously.
3. `agreement_versions.version_kind` allows `'unknown'` (flagged, review queue) — a hard 4-value check would force a guess, violating §5.6's spirit.
4. `date_kind` check constraints repeated on `agreement_versions` (and the on-hold `bid_terms`/`term_positions`).
5. `resolver_flags` table added as the §5.6 review-queue surface.
6. Taxonomy amendment (user review): `event_type` gains `exclusivity_extended`; grouped with exclusivity states and feeds the exclusivity lineage.
7. LLM assist (R1 discourse cues, R2 fuzzy matching, R3 version_kind) implemented per §4.2 but **default-off**; each answer is guarded (dates must equal the anchor's in-span date; version kinds must be in-enum) and low confidence falls through to the deterministic path or review queue.

## Known limitations (queued for M4 audit / later passes)

- Kraft/Heinz holdings show near-duplicate holder rows where the bidder actor was extracted under two identities ("Heinz" vs the merged entity) — actor-merge issue upstream of R6.
- `unclassified_version_kind` is the largest queue (41). Options: enable the guarded assist, or wait for the documentation re-typing which will carry version semantics natively.
- Documentation events will be re-typed later (draft_shared / comments_shared / document_agreed generalization); R3 already keys off span-derived `version_kind`, so the re-typing is expected to be non-breaking.
