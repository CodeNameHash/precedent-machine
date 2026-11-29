# Deal Storylines v5 — Design Spec & Completion Roadmap

> Historical design evidence. This file is not a current instruction source.
> It contains rules that the 2026-09-03 product plan superseded, including
> character offsets, direct Precedent Machine access and sub-day packet sizing.
> Read `CLAUDE.md`, `docs/core/*` and `docs/PLAN.md` for current authority.

2026-07-24. Status: DESIGN FOR APPROVAL. Supersedes the WP0–WP10 plan as the governing
roadmap (PLAN.md remains the record of what was built). Sibling to Precedent Machine
(PM); adopts PM's design language and integrates on PM's `deal_id` namespace.

This document is written to be **delegable**: Part VII decomposes the entire build
into bounded work packets (WP-V5-*) with fixed inputs, permitted files, outputs,
acceptance tests, and forbidden changes. An agent should be able to execute a packet
from this document plus the referenced research files without further design
decisions. Research inputs (committed knowledge, cite as needed):
`docs/spec/research/` — corpus-mapping, taxonomy, inventory, PM-design-integration,
adversarial-review (copied from the design session's scratchpad).

---

## Part I — Product and principles

**Product statement.** A fast, queryable, cited database of M&A negotiation conduct
extracted from SEC proxy Background sections. Flagship interactions:

- F1 "How do people phrase turning down exclusivity?" → instant, deterministic,
  grouped verbatim examples with citations and expandable context.
- F2 "Find a process that paused for months then restarted." → sequence query over
  phase tracks with explicit date-certainty accounting.
- F3 "What share of processes had an exclusivity grant? Median days first-contact to
  signing?" → precomputed aggregates with drill-down to cited actions.
- F4 Per-deal narrated storyline (retained surface, rendered from the actions ledger).

**Principles (non-negotiable, inherited + new).**

1. Provenance: every stored fact carries `(filing_version_id, char_start, char_end,
   extractor_version, confidence)`. No citation → no row.
2. Immutable filing versions; supersede-never-delete; store-flagged-never-drop.
3. Three-part hallucination guard on every extraction (date-in-span, actor-in-span,
   span ≤ 800 chars); LLM offsets never trusted; spans relocated deterministically.
4. Dates are never guessed: `date_kind ∈ {stated, contained, interval, unresolved}`
   with resolution method + anchor. (Carried from resolver v2 unchanged.)
5. **Coverage contract (new):** every query result discloses what it excluded —
   unclassified/open-world candidates matching the query's text filters, guard-failed
   rows, and date-unknowable rows. Silent incompleteness is a defect.
6. **Speed is a feature:** no request-time work proportional to corpus size. All
   grouping/aggregation precomputed at ingest/publish time; request time is indexed
   lookups with bounded rows. Perf budgets: phrasebook query ≤ 300 ms server time at
   5k deals; deal page ≤ 200 ms; NL compile ≤ 1.5 s; aggregates ≤ 100 ms.
7. **Vocabulary is data, not DDL:** action types, attributes, link types, concepts,
   term keys, posture types live in versioned registry tables. No Postgres enums for
   vocabularies. Additions are inserts; retirements are status flips; promotions are
   relabels of stored evidence, not re-extractions.
8. Plausible-but-wrong is the worst failure class. Extractor ships behind a measured
   eval gate; human review queues are triaged, never assumed infinite.
9. Human edits are overlay rows that survive pipeline re-runs; regeneration that
   contradicts an edit enters a conflict queue. Edits are never lost silently.
10. `deal_id` authority = PM. Never mint locally; alias table absorbs PM re-mints;
    all serialized links resolve through the alias table at run time.

**v1 scope.** Background of the Merger sections only. ~500 deals (backfilled
incrementally, going back in time), architecture validated for 5k+. All four filing
paths (DEFM14A/PREM14A, DEFM14C, S-4, SC 14D9), each gated on real-filing validation.
Market stats limited to process-conduct facts genuinely derivable from Backgrounds;
term-level stats (go-shop %, fee tiers) are PM's provisions domain — link, don't fake.
Drafting/canon/review tooling deferred to v2 (architecture must not preclude; canon's
BM25 retrieval is reused in v1 as the text-search fallback).

---

## Part II — Data model

Layers: L0 filings (unchanged) → L1 mentions (adapted extractor output) → L2 resolved
ledgers (adapted resolver output) → L3 serving projections (new, precomputed) →
overlays (human edits) + registries (vocabulary).

### II.1 Registries (new; replaces enums and in-code taxonomies)

- `action_types(key pk, family, definition, directionality, status
  {active|proposed|retired}, added_in_version, evidence_note)` — seeded from the
  78-key/16-family draft in `research/taxonomy-report.md` §2, subject to owner
  sign-off (WP-V5-002).
- `attribute_registry(dimension, key, definition, status)` — dimensions: channel,
  valence, posture_type, agreement_type, document_stage, conditioned_on, cause,
  publicity, term_key (37 keys carried from resolver taxonomy.js).
- `link_types(key pk, definition, target_kind {action|track|agreement|process},
  status, recall_class {measured|unmeasured})` — seed: responds_to, supersedes,
  triggered_by, implements, concurrent_with, part_of, matches, conditioned_on,
  withdraws_from, terminates, expires, retells, cites_agreement.
- `concepts(key pk, label, definition, compiled_predicate jsonb, version,
  approved_by, approved_at, status)` + `concept_versions` history. A concept is an
  owner-approved union of typed predicates over actions/positions/postures/phases
  (e.g. `exclusivity_declined` ∪ `proposal_response_given[valence∈{reject,counter},
  term=exclusivity]` ∪ position-based decline-by-shortening). Each concept also
  carries an owner-approved `text_signature text[]` (terms/phrases) used ONLY for
  coverage counting against the open-world pool — never for answering. **The NL
  compiler may only answer through concepts or echo-confirmed literal typed
  queries; otherwise it must say "not answerable from the typed index" and offer
  text search.** Concept predicates are written in the Query IR (Part III.0),
  defined and validated before any concept is signed.
- `vocab_versions(id, kind, notes, created_at)` — every registry change is stamped;
  serving projections and stats record the vocab + extractor versions they were
  built under.

### II.2 Actions ledger (L2; the atomic unit)

`actions(id, lineage_key, deal_id, track_id, action_type → action_types.key,
occurred_on, date_kind, date_lo, date_hi, date_method, date_anchor_action_id,
channel, valence, publicity, conditioned_on[], cause, agreement_type,
document_stage, filing_version_id, char_start, char_end, context_start,
context_end, verbatim_span, confidence, guard_passed, unverified_reason,
extractor_version, superseded_by_id, superseded_at, superseded_reason,
source_mention_ids[], row_version int)`

**Stable identity across replays (binding).** The resolver's v2 persistence
replay-deletes and re-mints UUIDs; that is unacceptable here because overlays and
external links target rows. Rule: on every persist, new output rows are matched to
existing rows by **lineage matching** — `(filing_version_id, char_start, char_end,
participant-set hash, emission ordinal within span)` — and a matched row KEEPS its
`id` (fields updated, `row_version` incremented). Unmatched old rows are superseded
(never deleted); unmatched new rows get new ids. `lineage_key` stores the match
hash for audit. Same contract applies to positions, postures, tracks,
party_relationships, **and action_links**. This replaces the replay-delete
behavior in `lib/resolve/persist.js` and is part of step-5/6 acceptance.

**Row-content history (binding — id stability is not enough).** Every content
change to a lineage-matched row appends to `l2_revisions(table_name, row_id,
row_version, row jsonb, cause {resolver|overlay|promotion}, cause_ref,
produced_by_run_id, created_at)` — append-only, uncapped, full-row. The live
table holds the latest state; revisions hold every prior state. This single
mechanism IS: the edit before/after log (an overlay application appends a
revision whose predecessor is the pre-edit value, with `cause=overlay` and
`cause_ref=overlay_id`), the run "snapshot" (the revisions written by a run,
diffable between any two runs), and the as-of substrate for releases (II.8).
Invariant: every `row_version` increment has exactly one explaining revision;
a mismatch fails the suite. Per-deal L2 writes (resolver + R9) execute in ONE
transaction — a crashed run leaves no half-updated deal, and its stage receipt
is an integrity witness, not a recovery tool.

- `action_participants(action_id, party_id, role {actor|counterparty|on_behalf_of|
  subject|present}, side, cardinality int default 1, cohort_note)` — cardinality > 1
  represents aggregate actors ("19 of the 44 contacted parties"); cohort members may
  be resolved later without changing action identity.
- Actions OWN positions and postures: `positions.action_id`, `postures.action_id`
  (both ledgers carried from resolver v2 with their guard + proposal_group_id
  machinery intact). The flagship phrasing answers draw from positions/postures AND
  action rows through concepts — that union is the concept layer's job, not the
  caller's.
- `action_links(from_action_id, link_type → link_types.key, to_action_id nullable,
  to_track_id nullable, to_agreement_id nullable, evidence_action_id, confidence)` —
  exactly one non-null target, matching link_types.target_kind.
- Open-world: unmappable extractions land as `actions` rows with
  `action_type = 'open_world'` plus `open_world_candidates(action_id, proposed_label,
  proposed_family, cluster_id, triage {queued|parked|promoted|rejected},
  reviewed_by, reviewed_at)`. Promotion relabels the stored evidence — no
  re-extraction — but NOT as naked mutation: each promotion writes
  `action_type_history(action_id, from_type, to_type, vocab_version, changed_by,
  changed_at)`; releases pin `vocab_version`, and any historical release is
  reproducible as-of via the history table. **Promotion checklist (mandatory):** the
  promotion UI computes text-signature overlap between the new type and existing
  `concepts` and queues candidate concept memberships for owner review — a promoted
  type never silently stays outside the concepts it belongs in.
- Mention→occurrence machinery survives: extractor writes mentions (L1); resolver
  canonicalizes into actions with `retells` links for recaps/pluperfect
  narration/duplicates (prevents double-counting; preserves recap analytics).

### II.3 Economics

- Substrate: `positions` rows (term_key price_per_share, consideration_mix, cvr,
  termination_fee, collar, …) — the ONLY place economics are written.
- Projection: `consideration_packages(id, deal_id, proposal_group_id, as_of_action_id,
  components jsonb, headline_per_share numeric nullable, headline_basis jsonb,
  value_basis {nominal|npv|implied_at_reference}, valid_until, conditions jsonb,
  _basis jsonb)` — **materialized by a deterministic builder from position rows;
  never written independently.** Component shape: `{form: cash|stock|cvr|earnout|
  special_dividend|preferred, amount|range, unit: usd|usd_per_share|ratio|
  pct_ownership|pct_premium, per_share_or_aggregate, payer, contingency, deadline,
  reference_price}`. Headline values always derived with `_basis` (formula + cited
  inputs), never stored naked. Authority order for any economic fact:
  agreements lineage > action/position substrate > package projection; the query
  compiler and UI must read the highest available authority and only one.

### II.4 Phase tracks (derived; the sequence-query substrate)

- `tracks(id, deal_id, counterparty_party_id nullable, is_cohort bool, cardinality,
  parent_track_id nullable, label)` — one per (deal × counterparty); cohort tracks
  first-class. **Cohort split rule:** when part of a cohort progresses differently
  ("19 of the 44 contacted parties executed confidentiality agreements"), the
  builder spawns a child cohort track (cardinality 19, `parent_track_id` set,
  linked `part_of`); the parent's remainder cardinality is annotated. Deal-level
  phase counts sum over leaf tracks only. Cohort members may be resolved to named
  parties later by re-parenting without changing action rows.
- `track_phases(track_id, phase {pre_contact, contacted, nda_diligence,
  bidding, negotiating_documents, exclusive, dormant, withdrawn, declined, signed,
  topping_period, amended, terminated}, round int nullable, start_action_id,
  end_action_id nullable, start_lo, start_hi, end_lo, end_hi, certainty
  {firm|fuzzy|open})` — boundaries carry date ranges, not points.
- `deal_phases(deal_id, phase {quiet_exploration, announced_process, paused,
  concluded_standalone, signed, contested_post_signing}, …)` — thin deal-level
  overlay, derived from tracks.
- Compiler rule: sequence/phase query kinds take `level: track|deal` (default deal,
  echoed in results). Sequence predicates over fuzzy boundaries use conservative
  three-valued evaluation: MATCH if every consistent date assignment satisfies;
  POSSIBLE if some do (returned in the coverage footer as "date-fuzzy: N"); else no
  match. No go-shop phase states in v1 (zero corpus instances).

### II.5 Parties and relationships

- `parties`, `party_aliases` (deal-scoped pseudonyms "Party A/B/C" as aliases) —
  carried from actor resolution, unchanged mechanics.
- `party_relationships(deal_id, from_party, to_party, kind {financial_advisor,
  ma_counsel, regular_counsel, specialty_counsel, board_member, management,
  holder, activist, family, prior_engagement}, status {disclosed|cleared|recused},
  stake_pct nullable, evidence_action_id)` — covers advisor/counsel typology AND
  holdings/activist stakes/family relations AND the disclosed→cleared lifecycle
  (research: interests/holdings value-at-risk).

### II.6 Overlays (human edits) and eval

- `edit_overlays(id, target_table, target_id, target_lineage_key, patch jsonb,
  editor_id, editor_key_id, created_at, base_row_version, status
  {applied|conflicted|superseded})` — edits are written here, applied into L2 by
  the resolver as the LAST pass (R9) of every run. **Targeting:** overlays bind to
  the stable row `id` (guaranteed by lineage matching, II.2) with
  `target_lineage_key` as the recovery key if an id genuinely disappears — in that
  case status → `conflicted`, never a silent no-op. **Ordering:** multiple overlays
  on one target apply in `created_at` order, per-field last-write-wins.
  **Overlayable tables (closed list):** actions, action_participants, positions,
  postures, party_relationships, tracks (label/parenting), deals_local display
  fields. Derived tables (consideration_packages, track_phases, phrase_index,
  agg_stats) are NEVER overlayable — fix the substrate row and the projection
  rebuilds. A regeneration whose output contradicts an applied overlay marks it
  `conflicted` and queues it in the Review nav. UI reads post-overlay state.
  Per-person editor keys (minimal env-list issuance from Phase 0 — PM
  `EDITOR_KEYS` pattern — upgraded in Phase 5); optimistic concurrency via
  base_row_version.
- `gold_fixtures(id, filing_version_id, char_start, char_end, expected jsonb,
  taxonomy_version, source {relabel|boundary_case|new})` — the eval set, rebuilt
  under the new taxonomy BEFORE backfill (WP-V5-020). `scripts/eval` gates extractor
  merges at ≤5% fail rate, per boundary-case family.

### II.7 Serving projections (L3; precomputed, release-stamped)

Built by a publisher job after extract/resolve/overlay-apply; stamped with
`(vocab_version, extractor_version, release_id)`:

- `phrase_index(action_type, attr_hash, phrase_cluster_id, action_id, deal_id,
  filing_version_id, span_hash, quality_score)` — phrasebook query = indexed top-K
  per cluster, deduped on span_hash, ≤2 rows per deal before fill.
  **Clustering method (specified; no similar machinery exists to reuse — mining L3
  is an anomaly scorer, not a clusterer):** normalize each span (lowercase; replace
  party names, dates, and numerics with typed placeholders via the participants +
  positions already attached), shingle into word 3-grams, MinHash-LSH similarity
  graph, connected components = clusters. Cluster id = span_hash of the medoid;
  **stability contract:** recluster runs assign ids by maximum-overlap mapping to
  prior clusters (persisted in `cluster_id_map`), so saved links survive.
- `agg_stats(stat_key, cohort jsonb, value, n, drill_query jsonb, excluded jsonb,
  release_id)` — all market stats precomputed WITH their exclusion counts
  (open-world/guard-failed/date-unknown) baked in at publish; drill-down = stored
  bounded query.
- `coverage_index` — tsvector/GIN index over open_world + guard-failed span text.
  Coverage per query kind: PHRASEBOOK/FILTER = capped tsquery count of the
  concept's `text_signature` against this index (displayed "500+" beyond cap);
  SEQUENCE = date_fuzzy count from POSSIBLE-mode evaluation (in the perf budget);
  AGGREGATE = precomputed `excluded` field. Coverage lookups are index hits, never
  scans.
- `deal_summaries(deal_id, …)` — per-deal header/storyline/timeline payloads,
  replacing the committed 2.3 MB JSON. Served from DB with HTTP caching, not git.
  Storyline content comes from the adapted rules engine (WP-V5-013b).

**Publish boundary (binding; resolves the "what does a release stamp actually
pin" question):** the serving read set = the L3 tables above PLUS `track_phases`
and the executors' L2 reads through the active release's `deal_watermarks`
(II.8). Nothing served can drift after publish; a post-publish resolver run
changes revisions above the watermark and is invisible until the next release.
L3 is disposable and rebuildable from L2 — a partial publish run is resolved by
re-running publish (idempotent), verified by its receipt. Serving compares
`phrase_index.span_hash` against the live span at render; a mismatch flags the
deal for republish rather than serving a stale quote silently.
**`deal_summaries` value envelope (enumerated):** every numeric in the payload
is `{value, unit, basis_ref: {table, id}}` where basis_ref points into
consideration_packages / actions / positions; `_basis.inputs` MUST be position
row ids (or action ids), never bare numbers — a `_basis` whose inputs don't
resolve fails the walk-back invariant.

**Incremental publish (binding).** The publish unit is the deal: extract/resolve/
overlay changes republish only that deal's rows in phrase_index/coverage_index/
deal_summaries. Global work (recluster, agg_stats refresh) runs per tranche or on
schedule, not per deal, under the cluster-stability contract. Vocab changes
republish only rows of affected types. Budget: per-deal publish ≤ 5 s; tranche
global refresh ≤ 10 min per 50 deals; both tested at synthetic 5k scale.
**Synthetic-scale recipe (binding):** generators derive parameters from measured
corpus skew (events/deal distribution incl. the Forest City 215-event tail, 24%
board-internal share, span-sharing/fan-out rate, positions:actions ratio ≈ 0.46)
— uniform synthetic data is not acceptance-valid.

---

### II.8 Processing lineage ledger (the end-to-end tie-through)

Every stage of processing is a recorded run, and every stored row names the run
that produced it. Nothing appears in the database that cannot be walked backward
to raw EDGAR bytes.

- `pipeline_runs(run_id, stage {fetch|normalize|locate|classify|extract|resolve|
  overlay_apply|publish}, deal_id nullable, input_refs jsonb, code_version,
  git_ref, vocab_version, model_id nullable, prompt_hash nullable, started_at,
  finished_at, status {ok|failed|partial}, output_counts jsonb,
  consumed_paragraph_ids jsonb nullable, notes)` — `input_refs` names the
  upstream artifacts (filing_version_ids, upstream run_ids), so runs form an
  explicit DAG; extract runs record the paragraph ids they consumed so
  "examined and empty" is distinguishable from "never examined".
- **`produced_by_run_id` is a COLUMN, not prose** — enumerated on: events
  (mentions; added by step-5 migration), actions, positions, postures,
  action_links, tracks, track_phases, party_relationships,
  consideration_packages, deal_facts, comparability, phrase_index, agg_stats,
  deal_summaries, and every l2_revisions row. Step-5 agents build from these
  enumerations, not from this sentence. **Legacy-run backfill rule:** the
  12-deal corpus predates this ledger — step 5 mints retroactive
  `pipeline_runs` rows from `ingest_log` + extractor checkpoint records
  (`status='ok'`, `notes='backfilled-lineage'`), so the Phase-1 chain is
  walkable; any mention whose run genuinely cannot be reconstructed is graded
  `chain_exception='pre-ledger'` — visible in the inspector, tolerated by the
  invariant, counted in the trust report.
- **Releases are rows, not stamps:** `releases(release_id, created_at,
  publish_run_ids[], vocab_version, extractor_versions[], deal_watermarks
  jsonb)` — `deal_watermarks` maps each deal to the max l2_revision included.
  **As-of = revisions ≤ watermark.** Query executors read L2 through the
  active release's watermark, so a post-publish resolver run cannot drift a
  release-stamped result (drift is invariant-tested). `agg_stats.drill_query`
  executes against its own release's watermark and MUST return exactly the
  published `n` rows — a drill that can't reproduce its aggregate marks the
  release broken.
- `filing_versions` gains `normalized_text_hash` + `normalizer_version`
  (step-5 migration): offsets anchor to hashed, versioned text;
  re-normalization creates a NEW filing_version row, never overwrites the
  stored object; the walk-back invariant verifies stored hash against the
  fetched artifact. (PM hashes both layers; DS previously hashed only raw.)
- **The chain (each arrow a recorded run):** raw EDGAR bytes (sha256, stored) →
  `filing_versions` (content_hash, immutable) → normalized text (deterministic,
  NORMALIZER_VERSION) → section_map (locator version) → paragraphs (classifier
  version) → mentions (extraction run: model_id, prompt_hash, batch checkpoint
  refs) → actions/positions/postures/links/tracks (resolver run, lineage keys) →
  overlays applied (R9 run) → L3 projections (publish run, release_id) → query
  results (release-stamped) → exports (carry release_id + full citation set).
- **Determinism boundary, stated honestly:** everything downstream of mentions is
  deterministic and replayable from stored inputs (same inputs + code_version +
  vocab_version ⇒ same outputs; invariant-tested). The extraction stage is
  generative and NOT bit-replayable — so its runs store model_id, prompt_hash,
  and batch transcript references, and its outputs are only admitted through the
  deterministic guard (span relocation + three-part check). A mention's
  generative origin is fully inspectable even though not reproducible.
- **Walk-back guarantee (invariant-tested):** from any rendered fact, the
  inspector shows: row → produced_by_run → inputs → … → filing_version
  content_hash → raw bytes hash. A row whose chain is broken fails the invariant
  suite; a release cannot publish with broken chains.
- **Stage receipts (PM codex concept, lightweight):** each run writes a BEGIN
  record before touching data and flips to COMPLETE only after its full write
  batch commits; a crashed run leaves a visible `partial` receipt and its outputs
  are excluded from publish until resolved. No stage can half-apply silently.
- **Run reports with code identity (PM run_reports pattern):** every producer run
  stores `git_ref` and a per-deal output snapshot; `diffSnapshots` between two
  runs is a first-class tool ("what changed between run A and B" is one query,
  not archaeology).
- **Write-time quote discipline (PM verification.js lesson):** verbatim quotes
  are verified in normalized space at WRITE time; an unverifiable quote is
  removed/flagged before storage (sanitize-at-write), never stored as if
  verbatim. Quotes < 12 chars are marked unjudgeable, not counted verified.
  Canonical/normalized values are nullable and NEVER fabricated — null means the
  normalizer left it unresolved.
- **Trust report endpoint (`/api/trust/report?deal_id=`, PM pattern adapted —
  not blindly imported):** pure read, no LLM. Per deal: % quotes verified (+
  failing list with stale-source-vs-hallucination triage); **coverage with a
  DS-native denominator** — merged action/mention spans ÷ chars of
  `event_paragraph` + context paragraphs, with boilerplate/interests paragraphs
  as reported excluded regions (pct AND rawPct, PM pattern), retell spans
  counting as covered, and per-run consumed-paragraph records splitting
  "examined and empty" from "never examined" (DS actions are sparse narration,
  not tiling provisions — the release-gate threshold is calibrated on the
  12-deal corpus, not imported from PM); schema conformance counts; open-world
  + flagged + chain-exception counts (surfaced never buried); the untyped
  remainder. Feeds the TrustStrip; runs corpus-wide as a release gate metric.

### II.9 Cross-deal comparability model (the PM discipline)

Phrasebook examples only need citations; **numbers compared across deals need
eligibility rules**, or the aggregate lies politely.

- `deal_facts(deal_id, dim, value, basis jsonb)` — normalized cohort dimensions
  per deal: structure {one_step|tender|consent|stock_for_stock}, consideration
  form, size_bucket, era, sector, contested flag, filing_path. Every dim carries
  its derivation basis (PM value, derived-with-formula, or extracted-with-quote).
- **`stat_registry(stat_key pk, stat_family, eligibility_rule,
  applicability_rule, examined_rule, denominator_semantics
  {prevalence|distribution|median}, normalization, value_basis_policy,
  status, approved_by)`** — every stat is a signed spec, validator-gated like
  concepts (this is PM's market-metrics contract translated to actions; the
  013c builder implements specs, it does not improvise them). DS-native rule
  vocabulary: `all_deals | outcome_present(signed|terminated|…) |
  action_family_present(F1..F16) | dates_resolved(a,b) | track_count_known`.
  `agg_stats.stat_key` and `comparability.stat_family` are FKs into this
  registry — no free-text stat identities (Principle 7 applies to stats too).
  **Deal COMPLETE definition (for the cohort gate):** Background section
  located ∧ extraction run status ok ∧ guard-pass ≥ bar ∧ no unresolved
  chain exceptions for the stat's required fields. Assignment of
  comparability status is computed by the 013c builder FROM these specs at
  publish; humans amend via overlay with reason, never by editing status
  directly.
- `comparability(deal_id, stat_family, status {comparable|source_specific|
  missing_basis|excluded}, reason)` — per-stat-family eligibility with **typed
  reason codes borrowed from PM's contract.js**: ambiguous_denominator,
  ambiguous_time_basis, deal_specific, missing_canonical_identity,
  not_legally_comparable, unstructured_source (+ DS-specific: mixed_value_basis,
  thin_extraction, unvalidated_filing_path). **The cohort gate: only rows that
  are COMPLETE (fully examined) ∧ COMPARABLE enter a market cohort.** A
  non-comparable deal never suppresses its own independent rows elsewhere, and
  no generic null-filled row variant exists (SharedServingRow rule, lightweight).
- **Honest denominators (PM Phase-6 design, adopted):** every aggregate returns
  the six distinct-deal counts — eligible / applicable / examined / present /
  comparable / excluded — with reasons; prevalence = present ÷ examined eligible
  applicable, displayed with that denominator, never "of all deals". Empty
  metric slots materialize an explicit typed-reason exclusion row (absence is
  data, not silence).
- **One shared missing-value module (binding; PM's admitted failure was query
  kinds disagreeing):** all executors and stats import a single semantics
  module. Null is classified by fill-rate — ≥80% peer fill ⇒ MISSING (a gap),
  <20% ⇒ NOT_APPLICABLE — and **null is never coerced to zero** in any numeric
  predicate; a numeric comparison over null returns unknown, which routes to
  the coverage footer, not to false.
- **Normalization rules (binding):** cross-size money comparisons use governed
  ratios (fee as % of equity value), never raw dollars; durations in days;
  per-share values comparable only within the same consideration basis; a stat
  never mixes value_basis (nominal vs npv vs implied) — mixed inputs mark the
  deal with reason, not a silent participant. Unit aliases + named value
  normalizers live in a versioned registry (PM normaliseUnit/VALUE_NORMALIZERS
  pattern), not scattered in code.
- **Provenance-locked deal facts (PM deal-facts.js, adopted as-is):** every
  headline deal fact (value, structure, dates) carries {source, quote or
  formula, method, locked}; locked facts are stripped from any AI patch; human
  verification of an AI-produced value records the verifier's name (AIBadge:
  "AI ✓ name" vs dashed "AI generated").
- Cohort stats stratify by extractor major version and era (already binding);
  strata below minimum n render as `insufficient_data`, never pooled silently
  (carried from mining L1 discipline).
- **Phrasebook comparability posture (stated decision, not an oversight):**
  phrasebook results are exempt from the cohort gate — examples need citations,
  not eligibility. Accepted risk: clusters mix eras and extractor versions.
  Mitigations: per-deal cap limits any one deal's skew; the inspector shows
  each quote's extractor_version and era; a cluster whose members are all
  pre-freeze extractions renders the low-recall banner.

## Part III — Query engine contracts

### III.0 Query IR (the one language; defined in WP-V5-009 before anything consumes it)

All compiled queries, concept predicates, and `drill_query`/saved-query payloads are
one JSON dialect, schema-validated:

```
{ "kind": "PHRASEBOOK|SEQUENCE|FILTER_LIST|AGGREGATE|DEAL_VIEW|TEXT_SEARCH",
  "level": "deal|track",
  "select": { "union": [                       // OR of typed selectors
    { "source": "actions|positions|postures|track_phases",
      "where": [ {"field": "...", "op": "eq|in|gte|lte|contains|exists|absent",
                  "value": ...} ] } ] },
  "sequence": { "steps": [selector...],        // SEQUENCE only, ordered
                "gaps": [{"between": [i,j], "min_days": n, "max_days": n}] },
  "deal_filters": [ ...same predicate shape over deal fields... ],
  "limit_contract": {"page_size": n, "per_deal_cap": n} }
```

Worked examples ship with the schema, including the `exclusivity_declined` union
(actions selector ∪ valence/term selector ∪ position-pattern selector) — the
two-substrate case every agent must be able to express. A validator library is the
single entry point; executors reject un-validated IR.
**As built (WP-V5-009, landed):** `lib/query-ir/{schema.json,validate.js,examples/}`
+ `tests/query-ir/`. Spec resolutions adopted: kind-conditioned inputs
(`aggregate{stat_key,cohort,drill}` with drill = one nested IR level, `deal_id`,
`text`); documentation-only `note` fields; selector-level
`requires_prior {link_type, selector}` (one level, no chaining) expressing
thread preconditions like "prior exclusivity_requested in the same responds_to
thread"; dotted field paths = exactly one fixed-FK hop with EXISTS semantics
(no arbitrary joins); step-level `anchor: start|end` for phase-interval gap
arithmetic; select/concept_ref mutually exclusive; limit_contract optional with
executor defaults. **Sequence evaluation
algorithm (binding):** each step binds to candidate rows per deal/track; date
constraints evaluate pairwise over `[lo,hi]` intervals — MATCH iff satisfied for
every assignment (interval arithmetic: `min_days` uses `later.lo − earlier.hi`,
`max_days` uses `later.hi − earlier.lo`), POSSIBLE iff satisfied for some
assignment but not all (unresolved dates always POSSIBLE), else NO. Per-deal
candidate sets are index-bounded; no cross-deal joins at request time.

**Query kinds (all bounded, all paginated, all release-stamped):**

| Kind | Input | Executor |
|---|---|---|
| `PHRASEBOOK` | concept_key or (action_type + attrs) | phrase_index top-K per cluster |
| `SEQUENCE` | ordered phase/action predicates + gaps + level | track_phases indexed scan per deal, bounded |
| `FILTER_LIST` | deal/action filters → deal or action list | indexed |
| `AGGREGATE` | stat_key + cohort | agg_stats lookup |
| `DEAL_VIEW` | deal_id | deal_summaries |
| `TEXT_SEARCH` | free text | Postgres tsvector/GIN over verbatim spans (canon's in-process BM25 is corpus-proportional at request time and is NOT ported) — the explicit fallback lane, labeled "text search, not typed answer" |

**NL front door contract** (adapted from PM `/api/query/interpret`): deterministic
fast path for recognizable patterns → LLM tool-call compile constrained to concepts
+ literal registry keys → exactly one of: (a) concept hit → run; (b) literal typed
query → echo human-readable interpretation with results ("Searched: actions of type
X where Y — edit"); (c) refusal → "not answerable from the typed index" + TEXT_SEARCH
offer. Compile results cached on normalized question text. Compiled query always
displayed and shareable; saved queries store the compiled form, never the prose.

**Every result payload carries:** results page + `coverage {matched, open_world_hits,
guard_failed_hits, date_fuzzy, per_deal_caps_applied}` + `release {release_id,
vocab_version, extractor_versions[]}` + compiled-query echo. Query kinds whose
underlying action types have unmeasured or below-bar recall (per the eval ledger —
notably SEQUENCE over pause/resume until WP-V5-021 proves resumption recall) render
a **"coverage: low — extraction recall for X not yet certified"** banner. The
banner is data-driven from the eval ledger, not hardcoded.

**Exports:** copy-with-citations (deal, filing, date, quote — Word/email-clean),
CSV, and report generation (server-rendered HTML → PDF) reusing the citation
formatter. Saved queries + shareable links (PM `saved_queries` schema pattern);
links embed DS-stable deal ids resolved through `deal_id_aliases` at run time;
unresolvable deals reported, never dropped.

---

## Part IV — UI spec (PM design language)

- Adopt PM token system: copy `:root` token block + Mergertrace variable overrides,
  self-hosted fonts (Tinos/Inter/IBM Plex Mono via `mtx-fonts.css` pattern — remove
  DS's Google Fonts @import). Sharp-corner Mergertrace direction. Drop DS's parallel
  shadcn/radix token scheme; map `components/merger/*` onto PM vars during port.
- Chrome: PM `AppHeader` pattern (64px masthead, brand + nav: **Storylines / Query /
  Library / Review**), `ViewModeContext` edit-mode toggle.
- Deal page: PM `DealHeader` masthead (target, "ACQUIRED BY", status chip, metric
  columns w/ responsive priority dropping) + **editable party/advisor banner**
  (v1-style chip row + `AdvisorsEditorModal`/`DealDataEditorModal` pattern; edits go
  through edit_overlays). Party names in Inter bold — same face as the acquirer
  name everywhere (fixes the Metsera-header font inconsistency by construction).
  Tabs: Narrated storyline (kept) · Timeline · Tracks/phases chart · Documents ·
  Parties & relationships.
- Evidence display, three tiers (PM patterns reimplemented over DS data):
  "see text" launcher → bottom-sheet pop-under auto-scrolled to the span (windowed
  ±6k chars, "show more" expanders — this is the disclosure-context expansion
  feature, backed by stored context windows) → full-screen SourceOverlay with exact
  offset highlight. Review tray shows disclosure text in place (same component).
- Phrasebook results: quote cards grouped by phrasing cluster; deal/date/filing
  eyebrow; expandable context; copy-with-citation; coverage footer always visible.
- TrustStrip per deal: % narrative covered by actions, % quotes verified, open
  review counts. "No data" states name their reason (section absent / not extracted
  / unverified / date unresolved).
- Cross-links: deal page ↔ PM `/review/{uuid}`; DS actions citing the merger
  agreement link into PM SourceOverlay offsets where derivable.

### IV.5 Rendering fidelity & audit trail (binding — the PM fix, adopted wholesale)

Every value a user sees must be extractable back to its source without UI
masking or invention:

1. **Numbers travel typed, format at the edge.** Serving payloads carry
   `{value, unit, basis_ref}` — never preformatted strings. One client-side
   formatter renders for display; the stored-precision value is always
   inspectable (hover/click) and exports carry full precision. `toFixed`/
   `toLocaleString` in a payload builder fails CI (lint rule in the invariant
   suite). This kills the fmtPrice/62.20-class bugs permanently.
2. **No unlabeled LLM prose on serving surfaces.** Every rendered string is one
   of: (a) a verbatim quote (guard-verified, offset-linked); (b) deterministic
   template output over typed fields (the narrated storyline is rule-engine
   output + templates + quotes — reproducible from the ledger); (c) a derived
   value with `_basis`. The current export-enrichment LLM call does not ship in
   v1 serving; if LLM-assist prose ever ships, it is quote-guarded,
   labeled AI-generated (PM AIBadge pattern), and excluded from exports by
   default.
3. **Every fact inspects.** Every card/row/chip has an inspector affordance:
   the raw typed record (all fields), its provenance quintuple, its
   supersession/edit history (overlays + action_type_history), and its
   verbatim span in context — the same data an export or API consumer gets.
   The UI is a lens over the ledger, never a translation layer with opinions.
4. **Round-trip test in the invariant suite:** for a fixture deal, every value
   rendered on the deal page and in a phrasebook result must be reachable,
   bit-identical, via the public API/export path — no UI-only values, no
   API-only omissions.

---

## Part V — Pipeline changes

- **Keep as-is (verdicts confirmed):** edgar.js (add shared limiter at backfill),
  ingest.js, normalize.js, locate-sections.js (+ per-path validation), classifier,
  guard/parse/ledger/retry, actor resolution, storage.
- **Extractor v1.0-actions:** same batching/checkpoint/guard architecture; prompt
  rebuilt around action_types + attributes + participant roles (incl. on_behalf_of
  both sides, subject, cohort cardinality) + link cues + open-world escape valve.
  Prompt caching ON (constant ~5k-token system prompt). Vocabulary injected from
  registries at run time, version-stamped per row.
- **Resolver v3 = v2 adapted, not rewritten** (hard rule; passes modified only on
  eval failure): R1 dates unchanged; R2 mention→action canonicalization (+ retells
  links); R3 agreements unchanged; R4 positions/postures attach to actions; R5/R6
  fold into party_relationships; NEW R7 track/phase builder; NEW R8 link resolver;
  NEW R9 overlay re-application; publisher builds L3.
- **Rules engine:** evaluator core adapted to select over actions/tracks; rule pack
  rewritten against the new vocabulary (seed: port the 5 highest-value storyline
  rules first — walk_and_return, competing_bid, advisor_swap, single_bidder,
  cvr_present).
- **DB access:** one path (pg) for pipeline writes; REST only in serving routes.
  Kill: committed-JSON serving, price_terms mutable upsert, corpus-proportional SSR.

---

## Part VI — Editorial, trust, integration, ops

- Editorial: edit-in-place UI for all signed-in users → edit_overlays (per-person
  keys, optimistic concurrency, full log with editor identity); review feed page;
  conflict queue surfaced in Review nav. Corrections auto-derive eval fixtures
  (feedback-pattern port).
- Review queue triage: open-world candidates auto-clustered; tier 1 (matches a
  concept's text signature or flagship family) queued for review; tier 2 parked
  (visible via coverage footer, batch-adjudicable by cluster); displayed
  unresolved-rate is a product metric on the TrustStrip.
- PM integration prerequisites: **read-only view/policy on PM for deals metadata —
  DS never stores PM's service-role key**; deal resolution + alias + retry-cron
  carried from WP0 unchanged.
- Ops prerequisites (Phase 0): restore DS Supabase access — re-enable legacy keys
  in the dashboard OR issue a new-format secret key (no forced rotation; the
  legacy keys were platform-disabled, not leaked); obtain SUPABASE_DB_URL,
  SEC_USER_AGENT, ANTHROPIC_API_KEY; pnpm install. Corpus writes remain
  dry-run-first, Ben-run for production data.
- Auto-ingest (built, OFF): EDGAR watcher mirroring PM's deal_candidates cron;
  manual trigger UI; enabling is a config flip post-v1.

---

## Part VII — Execution plan (step-by-step, delegable)

### VII.1 Rules of engagement (bind every step)

1. **One packet, one agent, one PR.** Each step below is a bounded packet an
   agent executes from this document + the named research files, with no design
   decisions left inside it. Packets target ≤1 day; anything bigger is split
   here, not improvised there.
2. **Tests are the deliverable.** Every PR lands code AND its proof suite: unit
   tests; the packet's Gate criteria encoded as automated tests (agents may not
   reinterpret or relax them); golden fixtures wherever legal meaning is touched.
3. **Pre-registered exams.** For owner-visible semantics (steps 6, 8, 9, 14, 21)
   fixture EXPECTATIONS are committed and reviewed before implementation starts;
   the implementing agent codes to a fixed exam. Changing an expectation is an
   integration-owner/Ben decision, never the implementer's.
4. **Cumulative invariant suite.** Grows at the steps marked ⊕ and runs on every
   later PR: provenance completeness; guard flag-never-drop;
   supersede-never-delete; lineage/overlay survival across replay; date sanity;
   economics authority order; walk-back chain integrity; UI/API round-trip
   fidelity; bounded-query instrumentation (per-request DB call + row counts vs
   perf budget — exceeding budget fails CI); no-preformatted-numbers lint.
5. **Gates are executable.** Each phase ends in a GATE with a committed artifact.
   The integration owner — never the implementing agent — runs the gate suite
   and enables slice flags. Legal-semantic diffs get a second reviewer agent.
6. **No silent capability claims.** A query kind, filing path, or link type
   appears in the UI only when its recall/coverage evidence exists in the eval
   ledger; enabling is a reviewed config change.
7. **File ownership is law.** Agents write only inside their manifest row
   (VII.4). Shared files change only through the integration owner.
8. **Vocabulary is Ben's.** No agent invents or amends action types, attributes,
   link types, or concepts; those flow through steps 3 and the open-world
   promotion path only.
9. **Branch discipline.** Branch from `main`; user-visible work lands behind
   disabled flags; `main` stays deployable after every merge.
10. **Ben decides:** taxonomy/concepts (step 3), crosswalk adjudication (7),
    M1 (gate G2), taxonomy freeze (22), production writes, and backfill go/no-go.
11. **Model economy (binding; see CLAUDE.md):** every delegated agent carries an
    explicit model — sonnet for mechanical packets, opus for drafting/reasoning
    packets, fable ONLY for adversarial review and legal-semantic gate lanes
    (rule 5). No default-inherited models; Fable use outside its lanes is a
    policy violation.

### VII.2 Step sequence at a glance

| Step | Packet | Title | Depends | Human | Phase gate |
|---|---|---|---|---|---|
| 1 | 001 | Ops unblock | — | Ben | |
| 2 | 009 | Query IR + validator | — | | |
| 3 | 002 | Taxonomy & concept sign-off | 2 | Ben | |
| 4 | 003 | PM read-only access | — | Ben (PM side) | gates step 24, not Phase 1–2 |
| — | | | | | **G0: env green, vocab signed** |
| 5 | 010 | v5 schema DDL ⊕ | 1,3 | | |
| 6 | 011 | Corpus mapping (crosswalk + merges) | 5 | | |
| 7 | 011b | Row-level adjudication | 6 | Ben ~3–4 h | |
| 8 | 012 | Tracks, phases, links ⊕ | 7 | | |
| 9 | 013 | Consideration packages ⊕ | 6 | | |
| 10 | 013c | Deal facts + comparability ⊕ | 6 | | |
| 11 | 013b | Rules engine port + storylines | 8 | | |
| 12 | 014 | Publisher + trust report ⊕ | 8–11 | | **G1: mapping reconciliation report** |
| 13 | 015 | Query executors + coverage ⊕ | 12 | | |
| 14 | 016 | NL compiler | 13 | | |
| 15 | 017 | UI shell + PM tokens | — (after 5) | | |
| 16 | 018 | Query surface + phrasebook | 13,15 | | |
| 17 | 018b | Deal page + editable banner | 12,15 | | |
| 18 | 018c | Tracks chart + TrustStrip | 12,15 | | |
| 19 | 019 | Library, exports, reports | 13 | | **G2 = M1: Ben approval on 12 deals** |
| 20 | 020 | Gold eval set (new taxonomy) | 3 | Ben ~2–3 h | |
| 21 | 021 | Extractor v1.0-actions | 20 | | |
| 22 | 022 | 25-deal pilot | 21 | Ben | **G3: taxonomy FREEZE + per-path report** |
| 23 | 023 | Link-recall certification | 22 | | |
| 24 | 030 | Backfill infrastructure | 4,22 | | |
| 25 | 031 | Review-queue operations | 22 | | |
| 26 | 032 | Tranches 50→500 | 24,25 | Ben (writes) | **G4 = M2: 500 live, stop-rule log** |
| 27 | 040 | Editorial hardening | 26 | | |
| 28 | 041 | Market-stats page + reports | 26 | | |
| 29 | 042 | PM cross-links both ways | 26 | PM governance | |
| 30 | 043 | Auto-ingest (flagged off) | 26 | | |
| 31 | 044 | Debt sweep | 27–30 | | **G5 = M3: v1 complete** |

Steps 13–19 parallelize (distinct manifest rows); 20 may start any time after
step 3, in parallel with Phase 1–2.

### VII.3 Packet specifications

**Phase 0 — Unblock & decide (steps 1–4, gate G0)**

**Step 1 · WP-V5-001 Ops unblock** [HUMAN: Ben]
Objective: restore DB access — **no key cycling**: re-enable legacy API keys in
the Supabase dashboard (platform-disabled 2026-07-22, not compromised) OR issue a
new-format secret key, Ben's choice; provide `SUPABASE_DB_URL` (missing env var,
not a rotation); set SEC_USER_AGENT + LLM backend env; pnpm install; issue
minimal per-person editor keys (env-list, PM EDITOR_KEYS pattern).
Gate: migration runner dry-run OK; **12-deal L2 corpus verified present in
Supabase with row counts matching the validation reports** (step 6's source is
the DB — the export JSON drops event_type).

**Step 2 · WP-V5-009 Query IR + validator**
Objective: the one query language (III.0) — JSON schema, validator library, 5
worked examples incl. the exclusivity_declined two-substrate union and a fuzzy
SEQUENCE showing MATCH vs POSSIBLE.
Gate: examples validate; CI wires the validator as the single IR entry point.
Blocks step 3 (concepts are written in this IR) and 13–14.

**Step 3 · WP-V5-002 Taxonomy & concept sign-off** [HUMAN: Ben]
Objective: Ben approves/amends the action types (76 enumerated; header said 78 —
reconcile in the sign-off UI), attributes, link types, boundary rules, and first
20 concepts (IR predicates + text_signatures), via the sign-off artifact's
exported decisions JSON.
Gate: signed seed files in `db/seeds/vocab/`, predicates validator-clean.

**Step 4 · WP-V5-003 PM read-only access** [HUMAN: Ben on PM side]
Objective: read-only view/policy on PM for deals metadata; DS drops PM's
service-role key. PM is under change control — schedule risk accepted; interim
fallback is the cached `deals_local.pm_*` columns (populated for the 12 deals).
Gate: resolve-deal works with a scoped key. **Gates step 24 (backfill), not
Phases 1–2.**

**GATE G0:** env green + vocab signed + IR frozen. Artifact: G0 checklist file.

**Phase 1 — Ledger on the 12-deal corpus (steps 5–12, gate G1)**

**Step 5 · WP-V5-010 v5 schema DDL ⊕**
Objective: registries (II.1), actions + participants + links (II.2),
action_type_history + **l2_revisions** (II.2), tracks/track_phases/deal_phases
(II.4), party_relationships (II.5), edit_overlays + gold_fixtures (II.6), L3
tables incl. enumerated deal_summaries envelope (II.7), **pipeline_runs +
stage receipts + releases table + legacy-run backfill + produced_by_run_id on
every enumerated table incl. events + filing_versions
normalized_text_hash/normalizer_version (II.8)**, deal_facts + comparability +
**stat_registry** (II.9) — with rollback, seeds, FK constraints end-to-end (PM
lesson: no text-match joins, no free-text stat keys, deterministic lineage
keys not random uuids).
Gate: migration up/down clean; seeds load; constraint tests; ⊕ invariant suite
initialized (provenance, supersede, lineage-stability, revision-explains-
row_version, walk-back chain, release-watermark drift harnesses).

**Step 6 · WP-V5-011 Corpus mapping** [source: Supabase L2, not export JSON]
Objective: three versioned mechanisms — (a) type-level crosswalk (~30 clean
mappings, drafted from taxonomy report §1/§6); (b) row-merge for fan-in
(span+proposal_group mentions collapse into one action owning its positions);
(c) machine pre-labeling of the undecidable rows for step 7: ~22 process_paused
(pause/terminated/withdrew), ~148 outreach_by_target (4-way), ~27 announcement
(party vs press). Every mapped row gets produced_by_run_id + input_lineage.
Gate: 12 deals mapped; counts reconcile; every position/posture attached or on a
named exception list with reason ("zero orphans" is NOT the bar —
occurrence_id is nullable by design); retells links preserve dedup; unmappables
→ open_world with candidate labels; write-time quote sanitization applied.

**Step 7 · WP-V5-011b Row-level adjudication** [HUMAN: Ben, ~3–4 h]
Objective: Ben adjudicates the pre-labeled list from step 6 in a review UI
(quote + boundary rule + proposed label per row). Decisions are recorded as
crosswalk overrides (versioned), not silent edits.
Gate: adjudication file committed; mapping re-run applies it deterministically.

**Step 8 · WP-V5-012 Tracks, phases, links ⊕**
Objective: R7 track/phase builder + R8 link resolver on the adjudicated corpus.
Input: the action-type→phase-transition seed table (drafted from taxonomy
families: F1/F2 open contacted/bidding; F4 bounds exclusive; F10
dormant/terminated/withdrawn + resumption reopens; F12/F13
signed/topping_period/amended), committed for owner review. Cohort split rule
per II.4.
Gate (pre-registered fixtures): Metsera contested endgame (topping_period +
matching chain), Forest City (cohort child-track split;
terminate→standalone→reopen), TopBuild (two pause/resume cycles from step-7
recovered rows), Envestnet (parallel tracks). ⊕ date-sanity invariants (no
inverted intervals; unresolved boundaries certainty=open).

**Step 9 · WP-V5-013 Consideration packages ⊕**
Objective: deterministic package builder from position rows; authority order
(agreements > substrate > projection) enforced in one read path.
Gate (pre-registered): Metsera — 62.20 as special-dividend component, CVR
milestone schedule, no double-count; Dyax cvr present=true; Kraft
non-per-share represented. ⊕ authority-order invariant.

**Step 10 · WP-V5-013c Deal facts + comparability ⊕**
Objective: deal_facts dims with per-dim basis (provenance-locked, PM
deal-facts envelope); **stat_registry seed for the v1 stat set (drafted by
agent, signed by Ben — eligibility/applicability/examined rules per II.9's
vocabulary; the builder implements specs, never improvises them)**;
comparability status computed from those specs; **the shared missing-value
semantics module** (fill-rate MISSING vs NOT_APPLICABLE; null never coerced
to zero) that every later executor imports.
Gate: 12-deal fixture matrix (Kraft excluded from per-share stats with reason;
SecureWorks partial-stake; era/structure verified against filings); six-count
denominators computed per spec for "median days first-contact to signing" and
"exclusivity grant rate" as worked proofs; no aggregate can read a
non-comparable deal (constraint-tested). ⊕ null-semantics invariant.
[HUMAN: Ben signs the stat_registry seed — ~30 min, batched with step 7.]

**Step 11 · WP-V5-013b Rules engine port + storylines**
Objective: evaluator core ported to actions/tracks (matchers, clause tree,
binding/citation, severity, idempotent materialize — reuse verdicts); 5 seed
rules (walk_and_return, competing_bid, advisor_swap_mid_process,
single_bidder_no_market_check, cvr_present); storylines → deal_summaries.
Gate: 5 rules fire per fixture expectations; narrated storyline renders for all
12 deals from templates + quotes only (IV.5 rule 2).

**Step 12 · WP-V5-014 Publisher + trust report ⊕**
Objective: phrase_index (MinHash-LSH clustering per II.7 — built new; mining L3
is a scorer, not a clusterer), agg_stats (+six-count denominators + exclusion
rows), coverage_index (tsvector/GIN), deal_summaries; incremental per-deal
publish + tranche global refresh; **`/api/trust/report` endpoint (II.8)**.
Gate: per-deal publish ≤5 s; 12-deal full publish <5 min; serving reads only
the publish boundary (II.7); every drill_query reproduces its published `n`
exactly at its release watermark; skew-calibrated synthetic-5k perf budgets
pass; cluster stability across two publishes; span_hash freshness check; trust
report returns sane numbers for all 12 deals and its coverage threshold is
calibrated on them. ⊕ walk-back chain integrity + release-drift +
bounded-query instrumentation.

**GATE G1:** mapping reconciliation report committed (per-deal: rows in → rows
mapped/merged/adjudicated/open_world; positions attached; trust-report summary).
Integration owner signs.

**Phase 2 — Query engine + UI on 12 deals (steps 13–19, gate G2 = M1)**

**Step 13 · WP-V5-015 Query executors + coverage ⊕**
Objective: 6 kinds per III; validator-gated IR only; sequence algorithm per
III.0; coverage per II.7; low-recall banner driven by the eval ledger.
Gate: contract tests per kind incl. coverage counts; perf budgets; enumerated
three-valued fixtures (Metsera endgame → POSSIBLE; TopBuild → MATCH;
constructed all-interval → POSSIBLE). ⊕ round-trip fidelity test begins here.

**Step 14 · WP-V5-016 NL compiler**
Objective: deterministic fast path → concept-constrained LLM compile →
3-outcome contract; compile cache; compiled-query echo.
Gate: the committed golden suite `research/nl-golden-suite.md` — 25 answerable
route to (a)/(b) with correct kind+target, 5 MUST refuse to (c); replay
determinism via cache.

**Step 15 · WP-V5-017 UI shell + PM tokens** — chrome, self-hosted fonts,
ViewMode, nav (Storylines/Query/Library/Review); shadcn scheme removed from new
surfaces. Gate: visual fixtures; a11y pass; token parity checklist vs PM report.

**Step 16 · WP-V5-018 Query surface + phrasebook** — cards grouped by cluster,
expandable context (stored windows), copy-with-citation, coverage footer +
banner. Gate: visual fixtures; no corpus-proportional route (instrumented).

**Step 17 · WP-V5-018b Deal page + editable banner** — masthead, advisor chip
row editing via edit_overlays (never-guess-a-write: edits map to allow-listed
fields or queue for review), narrated storyline tab, per-fact inspector (IV.5
rule 3), corrections auto-log (before/after/context/reason).
Gate: overlay round-trip test (edit → re-resolve → edit survives; contradiction
→ conflict queue); inspector shows full walk-back chain.

**Step 18 · WP-V5-018c Tracks chart + TrustStrip** — phase chart with
certainty-keyed rendering (fuzzy = hatched interval ends, unresolved =
open-ended); TrustStrip fed by /api/trust/report.
Gate: visual fixtures for the four step-8 golden deals.

**Step 19 · WP-V5-019 Library, exports, reports** — saved queries (compiled IR
stored; alias-resolved deal ids; unresolvable reported), copy-with-citations,
CSV, HTML→PDF reports.
Gate: export fidelity test (full precision, citations complete); link-rot test
(simulated re-mint resolves via alias).

**GATE G2 = M1** [HUMAN: Ben]: flagship queries live on 12 deals. Artifact: M1
demo checklist + perf report. **Scope (binding): validates interaction
mechanics, citation integrity, coverage honesty, speed — NOT recall, aggregate
representativeness, or cluster richness (Phase 3/4 claims). The question is "is
this the right product experience."** No Phase-3 LLM spend before this gate.

**Phase 3 — Extractor + eval + pilot (steps 20–23, gate G3)**

**Step 20 · WP-V5-020 Gold eval set** [HUMAN: Ben ~2–3 h] (may run parallel to
Phase 1–2 any time after step 3)
Objective: relabel the 12-deal corrections corpus + stratified sample under the
new taxonomy; all 10 boundary pairs as fixture families; resumption-recall
fixtures targeting the 22:2 pause/resume gap; set the recall bars.
Gate: gold set committed; Ben has adjudicated prepared disagreements; eval
harness runs it.

**Step 21 · WP-V5-021 Extractor v1.0-actions**
Objective: prompt + parser for action types/attributes/participants/link cues +
open-world escape valve; guard untouched; prompt caching on; registry-injected
vocabulary; write-time quote sanitization.
Gate: eval ≤5% fail overall AND per boundary family; resumption recall ≥ step-20
bar; open-world rate in the 8–18% band.

**Step 22 · WP-V5-022 25-deal pilot** [HUMAN: Ben freeze decision]
Objective: 25 new deals, all four filing paths, ≥10 real SC 14D9; review-queue
triage exercised; per-path coverage vs DEFM14A baseline.
**GATE G3: taxonomy v1 FREEZE + per-path coverage report.** Post-freeze
additions go through open-world promotion only.

**Step 23 · WP-V5-023 Link-recall certification** — measure per link type;
enable traversal kinds only above the bar (others banner-flagged). Gate: eval
ledger entries per link type.

**Phase 4 — Backfill toward 500 (steps 24–26, gate G4 = M2)**

**Step 24 · WP-V5-030 Backfill infrastructure** (needs step 4)
Objective: shared EDGAR limiter; candidate selection going back in time; batch
orchestration with checkpoints + stage receipts; per-path opening gates
(10-real-filing validation per non-DEFM14A path); version stratification.
Gate: 50-deal dry tranche report — ≤$10/deal, ≥100 deals/day sustainable,
guard-pass ≥95%.

**Step 25 · WP-V5-031 Review-queue operations**
Objective: cluster batch-adjudication UI, park/promote flows (promotion
checklist per II.2), unresolved-rate metric.
Gate: simulated 5k-item queue triages to tier-1 ≤15% on fixtures.

**Step 26 · WP-V5-032 Tranches 50→500** [agent pipeline; Ben-run production writes]
Objective: publish per tranche; trust-report + coverage monitored per tranche.
Stop rule: guard-pass <95% or per-path coverage anomaly halts the backfill.
**GATE G4 = M2: 500 deals live; committed stop-rule log + corpus trust report.**

**Phase 5 — Colleagues & polish (steps 27–31, gate G5 = M3)**

**Step 27 · WP-V5-040 Editorial hardening** — full per-person keys, optimistic
concurrency surfaced in UI, review feed, conflict-queue UI. Gate: concurrent-
edit tests (version conflict surfaces, no last-write-wins data loss).
**Step 28 · WP-V5-041 Market-stats page + report templates** — Background-
derivable stats only, six-count denominators displayed; PM-linked term stats
delineated. Gate: every stat shows n + exclusions; PDF/email share works.
**Step 29 · WP-V5-042 PM cross-links both ways** — DS→PM live now; PM→DS is one
PR on PM sequenced with its governance. Gate: uuid + alias round-trip.
**Step 30 · WP-V5-043 Auto-ingest** — EDGAR watcher behind a flag (default off)
+ manual trigger UI. Gate: dry-run against a known filing week.
**Step 31 · WP-V5-044 Debt sweep** — delete legacy /classic pages, Halcyon
projection, committed-JSON path, shadcn tokens; docs refresh. Gate: dead-code
scan + full suite green. **GATE G5 = M3: v1 complete.**
v2 candidates (not scheduled): background drafter, chronology reviewer, canon
pages, Reasons/Fairness/Interests sections.

### VII.4 File-ownership manifest (authority; agents write only in their row)

| Step/Packet | Owns (write access) |
|---|---|
| 5 (010) | `migrations/2026*v5*` (incl. pipeline_runs + receipts), `db/seeds/vocab/` (apply only) |
| 2 (009) | `lib/query-ir/` |
| 6–7 (011/011b) | `lib/mapping/`, `db/crosswalk/`, adjudication seeds |
| 8 (012) | `lib/resolve/tracks.js`, `lib/resolve/links.js`, phase-transition seed |
| 9 (013) | `lib/resolve/packages.js` |
| 10 (013c) | `lib/resolve/deal-facts.js`, `lib/resolve/comparability.js`, `lib/stats-semantics/` |
| 11 (013b) | `lib/rules/*` (evaluator port), `rules-v5/*.yaml` |
| 12 (014) | `lib/publish/`, `pages/api/trust/` |
| 13 (015) | `lib/query/exec/`, `pages/api/query/` |
| 14 (016) | `lib/query/compile/`, `pages/api/interpret` |
| 15 (017) | `styles/`, `components/chrome/`, `pages/_app.js` |
| 16–18 (018*) | `pages/query*`, `pages/deals/`, `components/phrasebook/`, `components/deal/`, `components/evidence/`, `components/inspector/` |
| 19 (019) | `pages/library*`, `lib/export-citations/`, `lib/reports/` |
| 20 (020) | `tests/gold/`, `scripts/eval*` |
| 21 (021) | `lib/extract/*` (prompt/parser only — guard untouched) |
| 22–23 (022/023) | `scripts/pilot/`, eval ledger files |
| 24–26 (030–032) | `scripts/backfill/`, `lib/edgar.js` (limiter only) |
| 27–31 (040–044) | per-packet as named; 044 owns its listed deletions |

Shared read-only for all: `lib/db.js`, `lib/pg.js`, `lib/storage.js`,
guard/parse. Cross-cutting changes go through the integration owner only.

---

## Part VIII — Risks & mitigations (from adversarial review, addressed)

| Risk | Where addressed |
|---|---|
| NL compile improvises unions → inconsistent answers | Concepts registry + 3-outcome compiler contract (II.1, III) |
| Silent incompleteness (open-world/fuzzy dates) | Coverage contract on every result (I.5, III) |
| Pause/restart under-extraction (22:2) | Resumption recall in gold set + gated sequence kind (WP-V5-020/021) |
| Taxonomy churn → re-extraction tax | Registry-as-data, relabel promotions, freeze after pilot (I.7, WP-V5-022) |
| Review queue infeasible at scale | Triage tiers + batch adjudication + displayed unresolved-rate (VI) |
| Economics double-count across substrates | Packages as derived projection + authority order (II.3) |
| Edits lost on re-resolution | Overlay + re-apply + conflict queue, day-one schema (II.6) |
| Eval gate empty at riskiest moment | Gold set rebuilt before extractor ships (WP-V5-020) |
| Corpus-proportional work in disguise | Precomputed phrase clusters/aggregates; perf budgets tested at synthetic 5k (II.7, WP-V5-014/015) |
| PM service-role key exposure | Read-only view prerequisite (WP-V5-003) |
| deal_id re-mints break shared links | Run-time alias resolution in saved queries (III) |
| Unvalidated filing paths skew corpus | Per-path real-filing gates (WP-V5-022/030) |
| Rebuild re-inherits solved bugs | Resolver adapted-not-rewritten rule; mention→action dedup retained (V) |

Round-2 adversarial findings and closures (full text: `research/adversarial-review-r2.md`):

| R2 finding | Closure |
|---|---|
| Overlays dangle on replay (UUID re-mint) | Lineage matching preserves ids; overlay ordering + closed overlayable list (II.2, II.6) |
| Query IR undefined/unowned | III.0 + WP-V5-009, blocks concept sign-off |
| Phrase clustering vaporware | MinHash-LSH method + stability contract specified (II.7) |
| Storylines had no packet | WP-V5-013b added |
| Crosswalk can't produce fixture data | 011 re-scoped: row-merge op + sized Ben adjudication list (011b); M1 scope statement |
| Publish corpus-proportional | Incremental per-deal unit + tranche global refresh + budgets (II.7) |
| Promotion mutates history | action_type_history + as-of releases + concept-membership checklist (II.2) |
| Coverage uncomputable for typed queries | concepts.text_signature + per-kind coverage definitions + caps (II.1, II.7) |
| Cohort partial progression | Child-track split rule (II.4) |
| Editor identity gap Phase 2–4 | Minimal keys issued in WP-V5-001 |
| Permitted-files missing | Ownership manifest (VII) |
| Synthetic perf fixtures uniform | Skew-calibrated recipe binding (II.7) |
| PM governance on critical path | 003 gates backfill only; cached pm_* fallback for Phases 1–2 |
| TEXT_SEARCH in-process BM25 | tsvector/GIN port in WP-V5-015 |
| NL golden suite self-graded | Committed enumerated suite, owner-reviewable |
| "Zero orphans" unreachable | Acceptance restated: attached or named-exception (011) |

Round-3 adversarial findings (lineage/comparability deep audit; full text:
`research/adversarial-review-r3.md`) and closures:

| R3 finding | Closure |
|---|---|
| release_id resolved to no table; in-place mutation destroyed as-of | `releases` table + deal_watermarks; `l2_revisions` append-only full-row history; drill must reproduce published n (II.2, II.8) |
| produced_by_run_id prose-only; legacy corpus chainless | Enumerated per table incl. events; retroactive run backfill + chain_exception grading (II.8) |
| Offsets anchor to unhashed mutable normalized text | normalized_text_hash + normalizer_version on filing_versions; re-normalize ⇒ new version row (II.8) |
| Pre-edit values unrecoverable | Overlay application appends revision (cause=overlay); predecessor revision = before value (II.2) |
| Snapshot contract undefined | Collapsed into l2_revisions (binding, uncapped, invariant: every row_version explained) (II.2) |
| Comparability had a table but no assignment rules | stat_registry signed specs + DS eligibility vocabulary + deal COMPLETE definition; builder implements, never improvises (II.9, step 10) |
| Trust coverage denominator undefined/misleading | DS-native denominator (event+context paragraphs, excluded regions, examined-vs-untouched via consumed_paragraph_ids), calibrated on 12 deals (II.8) |
| Release stamp decorative on L2-serving kinds | Publish boundary declared; executors read through release watermark; drift invariant (II.7) |
| basis_ref/_basis untyped | Typed {table,id}; _basis.inputs = position/action ids; enumerated deal_summaries envelope (II.7) |
| Crash under in-place updates unexcludable | Per-deal L2 write = one transaction; L3 disposable + idempotent republish (II.2, II.7) |
| action_links outside lineage contract | Added to the contract list (II.2) |
| Span staleness; phrasebook comparability unstated | span_hash check at serving; exemption stated with mitigations (II.7, II.9) |
