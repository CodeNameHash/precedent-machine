# Deal Storylines v5 — Design Spec & Completion Roadmap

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
hash for audit. Same contract applies to positions, postures, tracks, and
party_relationships. This replaces the replay-delete behavior in
`lib/resolve/persist.js` and is part of WP-V5-010/011 acceptance.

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
  vocab_version, model_id nullable, prompt_hash nullable, started_at,
  finished_at, status {ok|failed|partial}, output_counts jsonb, notes)` —
  `input_refs` names the upstream artifacts (filing_version_ids, upstream
  run_ids), so runs form an explicit DAG.
- Every produced row carries `produced_by_run_id` alongside its version stamps.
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

### II.9 Cross-deal comparability model (the PM discipline)

Phrasebook examples only need citations; **numbers compared across deals need
eligibility rules**, or the aggregate lies politely.

- `deal_facts(deal_id, dim, value, basis jsonb)` — normalized cohort dimensions
  per deal: structure {one_step|tender|consent|stock_for_stock}, consideration
  form, size_bucket, era, sector, contested flag, filing_path. Every dim carries
  its derivation basis (PM value, derived-with-formula, or extracted-with-quote).
- `comparability(deal_id, stat_family, status {comparable|partial|excluded},
  reason)` — per-stat-family eligibility. **Only `comparable` deals enter a
  denominator.** Every aggregate displays n, the excluded count, and the reasons
  (extending `agg_stats.excluded`). A non-comparable deal never suppresses its
  own independent rows elsewhere (Codex SharedServingRow rule, adopted
  lightweight).
- **Normalization rules (binding):** cross-size money comparisons use governed
  ratios (fee as % of equity value), never raw dollars; durations in days;
  per-share values comparable only within the same consideration basis; a stat
  never mixes value_basis (nominal vs npv vs implied) — mixed inputs make the
  deal `partial` with reason, not a silent participant.
- Cohort stats stratify by extractor major version and era (already binding);
  strata below minimum n render as `insufficient_data`, never pooled silently
  (carried from mining L1 discipline).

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
single entry point; executors reject un-validated IR. **Sequence evaluation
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

## Part VII — Completion roadmap (delegable work packets)

### VII.0 Verification doctrine (binding on every packet and every slice)

**Tests are the deliverable, not an accessory.** A packet is not complete when the
code works; it is complete when its committed proof suite demonstrates it works
and will keep working.

1. **Proof suite with the packet.** Every packet lands, in the same PR: (a) unit
   tests for its logic; (b) its acceptance tests encoded as automated tests (the
   acceptance bullets in this document are the spec for that suite — an agent may
   not reinterpret or relax them); (c) golden fixtures where the packet touches
   legal meaning (mapping, phases, links, economics, extraction, compile) — real
   corpus rows with owner-reviewable expected outputs, committed under
   `tests/gold/` or the packet's fixture dir.
2. **Pre-registered where possible.** For packets with owner-visible semantics
   (011 crosswalk, 012 phases, 013 economics, 016 NL compile, 021 extractor), the
   fixture expectations are committed and reviewed BEFORE implementation lands —
   the implementing agent codes to a fixed exam, and may not edit expectations to
   make tests pass. Expectation changes are integration-owner/Ben decisions.
3. **Invariant tests are cumulative.** A standing invariant suite grows with each
   packet and runs on every subsequent PR: provenance completeness (every row
   cites), guard discipline (flag-never-drop), supersede-never-delete, lineage
   stability across replay (edit a fixture deal, re-resolve, overlay survives),
   date sanity (no interval inversion), authority order (economics read from one
   substrate), bounded-query instrumentation (assert per-request DB call and row
   counts against the perf budget — any route exceeding budget fails CI).
4. **Slice release gates.** No slice/phase is "released" — merged to main with its
   flag enabled — until: full test run green; the cumulative invariant suite
   green; the phase's named gate artifact produced (Phase 1: mapping
   reconciliation report; Phase 2: M1 demo checklist + perf report at synthetic
   5k; Phase 3: eval ledger ≤5% overall AND per boundary family + per-path
   coverage report; Phase 4: per-tranche guard-pass ≥95% + stop-rule log; Phase
   5: editorial concurrency tests). Gate artifacts are committed files, reviewable
   after the fact.
5. **Independent verification.** The integration owner (main session) — not the
   implementing agent — runs the gate suite before enabling any slice flag.
   Anything touching extraction semantics or legal meaning additionally gets a
   review pass by a separate reviewer agent with the relevant research files.
6. **No silent capability claims.** A query kind, filing path, or link type is
   only enabled in the UI when its recall/coverage evidence exists in the eval
   ledger; enabling is a reviewed config change, not a side effect of merging.

Conventions for every packet: branch from `main`; land behind flags where
user-visible; `npm test` + packet proof suite + cumulative invariant suite green
before merge; no packet touches another packet's authority files;
vocabulary/registry edits only via WP-V5-002/021 owner decisions. Packet sizes
target ≤1 day of agent work.

**Phase 0 — Unblock & decide** (serial, blocking)
- WP-V5-001 Ops unblock [HUMAN: Ben]: restore DB access — **no key cycling
  required**: either re-enable legacy API keys in the Supabase dashboard
  (one click; they were platform-disabled 2026-07-22, not compromised) or issue a
  new-format secret key, Ben's choice; provide `SUPABASE_DB_URL` (or DB password)
  for the migration runner — that is a missing env var, not a rotation; set
  SEC_USER_AGENT + LLM backend env; pnpm install; **verify the 12-deal L2 corpus
  is present in Supabase** (WP-V5-011's source is the DB, not the export JSON — the export drops
  event_type); issue minimal per-person editor keys (env-list, PM EDITOR_KEYS
  pattern) so Phase 2 edit surfaces have real identity. Acceptance:
  scripts/run-migration dry-run OK; L2 row counts match validation reports.
- WP-V5-009 Query IR definition [agent]: JSON schema + validator library + 5 worked
  examples per III.0 (incl. the exclusivity_declined two-substrate union and one
  SEQUENCE with fuzzy dates showing MATCH/POSSIBLE). Acceptance: schema validates
  examples; executors and concept seeds are required to import this validator.
  Blocks WP-V5-002 concept sign-off and WP-V5-015/016.
- WP-V5-002 Taxonomy & concept sign-off [HUMAN: Ben + agent-prepared materials]:
  approve/amend 78 action types, link types, attribute registries; approve first
  20 concepts written in the WP-V5-009 IR with text_signatures (agent drafts from
  taxonomy report §4 + flagship list). Acceptance: signed registry seed files
  committed (`db/seeds/vocab/*.json`), all predicates validator-clean.
- WP-V5-003 PM read-only access [HUMAN: Ben on PM side; agent writes the migration]:
  read-only view/policy for deals metadata; DS drops PM service key. Acceptance:
  resolve-deal works against the view with a scoped key. NOTE: PM is under change
  control (Codex governance) — schedule risk; interim fallback is DS's existing
  cached `deals_local.pm_*` columns (already populated for the 12 deals), so this
  packet gates the BACKFILL phase, not Phases 1–2.

**Phase 1 — Schema & mapping (12-deal corpus)** 
- WP-V5-010 Registry + actions + links + tracks + overlays DDL (migrations, seeds,
  rollback). Acceptance: migration up/down clean; seeds load; constraint tests.
- WP-V5-011 Mapping resolver [source: Supabase L2, NOT the export JSON]: three
  mechanisms, all versioned: (a) type-level crosswalk `event_type →
  action_type/attrs` for the ~30 clean mappings (agent drafts from taxonomy report
  §1/§6); (b) **row-merge operation** for fan-in — mentions sharing a span +
  proposal_group collapse into one action owning the constituent positions
  (Metsera's decomposed term sheets); (c) **row-level adjudication list** for the
  types a crosswalk cannot decide: all ~22 `process_paused` rows (pause vs
  terminated vs withdrew — taxonomy §5 rule 3), all ~148 `outreach_by_target` rows
  (four-way re-triage), ~27 `announcement` rows (party vs press). Agent pre-labels
  each with the boundary rules + quote; Ben adjudicates the pre-labeled list
  [HUMAN: sized ~3–4 hrs, scheduled between 011 and 012]. Acceptance: 12 deals
  mapped; row counts reconcile; every position/posture either attached to an
  action or on a named exception list with reason (positions.occurrence_id is
  nullable by design — "zero orphans" is NOT the bar); retells links preserve
  occurrence dedup; unmappables → open_world with candidate labels.
- WP-V5-012 Track/phase builder (R7) + link resolver (R8) on the adjudicated
  corpus. **Inputs include the action-type→phase-transition table**: which of the
  78 types open/close which track phases — agent drafts it from taxonomy families
  (F1/F2 open contacted/bidding; F4 exclusivity bounds exclusive; F10 dormant/
  terminated/withdrawn + resumption reopens; F12/F13 signed/topping_period/
  amended), committed as a seed file for owner review with the fixtures.
  Acceptance: golden fixtures for Metsera (contested endgame incl. topping_period,
  matching chain), Forest City (cohort outreach WITH the child-track split,
  terminate→standalone→reopen), TopBuild (two pause/resume cycles — using rows
  recovered in 011's adjudication), Envestnet (parallel-track). Fuzzy-boundary
  invariants: no phase interval inverts its date bounds; unresolved-date
  boundaries carry certainty=open.
- WP-V5-013 Consideration package builder + authority-order tests. Acceptance:
  Metsera economics fixtures — $62.20 renders as special dividend component, CVR
  components with milestone schedule, no double-count; Dyax cvr present=true;
  Kraft non-per-share structure represented.
- WP-V5-013c Deal facts + comparability builder: deal_facts dims with per-dim
  basis; comparability status per stat family with reasons; feeds agg_stats
  denominators. Acceptance: 12-deal fixture matrix (e.g. Kraft excluded from
  per-share stats with reason; SecureWorks partial-stake handling; era/structure
  dims verified against filings); no aggregate reads a non-comparable deal.
- WP-V5-013b Rules/storylines adaptation: evaluator core ported to select over
  actions/tracks (matchers, clause tree, binding/citation, severity, idempotent
  materialize — all reused per inventory verdict); 5 seed rules rewritten in the
  new vocabulary (walk_and_return, competing_bid, advisor_swap_mid_process,
  single_bidder_no_market_check, cvr_present); storylines materialized into
  deal_summaries. Acceptance: 5 rules fire correctly on the mapped corpus against
  fixture expectations; narrated storyline payload renders for all 12 deals.
- WP-V5-014 Publisher v1: phrase_index (MinHash-LSH clustering per II.7 — note: no
  existing machinery does this; mining L3 is a scorer, not a clusterer), agg_stats
  (+excluded counts), coverage_index (tsvector/GIN), deal_summaries (consuming
  013b storylines), incremental per-deal publish + tranche global refresh per
  II.7. Acceptance: per-deal publish ≤ 5 s; 12-deal full publish < 5 min; all
  serving reads hit L3 only; perf budgets at skew-calibrated synthetic 5k volume
  (recipe per II.7) pass; cluster-stability test across two publishes.

**Phase 2 — Query engine + UI (on 12 deals)**
- WP-V5-015 Query executors + coverage contract (6 kinds incl. TEXT_SEARCH on
  tsvector/GIN, pagination, release stamping; executes only validator-clean
  WP-V5-009 IR; sequence evaluation per III.0 algorithm). Acceptance: contract
  tests per kind incl. coverage counts per II.7 definitions; skew-calibrated
  synthetic-scale perf budgets; three-valued sequence tests with enumerated
  fixtures (Metsera contested endgame → POSSIBLE via unresolved dates; TopBuild
  pause/resume → MATCH; a constructed all-interval case → POSSIBLE).
- WP-V5-016 NL compiler (deterministic fast path + concept-constrained LLM compile
  + 3-outcome contract + cache + echo). Acceptance: the committed golden NL suite
  `docs/spec/research/nl-golden-suite.md` (30 enumerated questions: 25 answerable
  incl. the flagships, 5 that MUST refuse to outcome (c)) — owner-reviewable,
  not agent-invented; replay determinism via cache.
- WP-V5-017 UI shell + tokens (PM chrome, fonts self-hosted, ViewMode, nav).
  WP-V5-018 Query surface + phrasebook cards + evidence tiers + coverage footer +
  low-recall banner. WP-V5-018b Deal page core (masthead + editable banner via
  overlays with Phase-0 editor keys + narrated storyline from 013b).
  WP-V5-018c Tracks/phases chart + TrustStrip (fuzzy boundaries render as
  gradient/hatched interval ends keyed to certainty; unresolved boundaries render
  open-ended). WP-V5-019 Saved queries/library, exports (copy-with-citations,
  CSV), report generation (HTML→PDF). Acceptance per packet: visual fixtures,
  a11y pass, no corpus-proportional route (assert via query-count instrumentation
  in tests).
  → **Milestone M1: Ben uses flagship queries on 12 deals. GATE: Ben approval
  before Phase 3 spend. M1 scope statement (binding): 12 crosswalked deals
  validate interaction mechanics, citation integrity, coverage honesty, and
  speed — they do NOT validate recall, aggregate representativeness, or cluster
  richness (those are Phase 3/4 claims). The gate question is "is this the right
  product experience," not "are the answers complete."**

**Phase 3 — Extractor v1.0 + eval + pilot**
- WP-V5-020 Gold set rebuild: relabel 12-deal corrections corpus + stratified
  sample under new taxonomy; encode all 10 boundary-case pairs (taxonomy §5) as
  fixture families; resumption-recall fixtures (the 22-pause/2-resume gap).
  [HUMAN: Ben adjudicates ~2–3 hrs of prepared disagreements.]
- WP-V5-021 Extractor v1.0-actions prompt + parser + guard integration + prompt
  caching. Acceptance: eval ≤5% fail overall AND per boundary family; resumption
  recall ≥ target set in WP-V5-020; open-world rate within 8–18% band.
- WP-V5-022 25-deal pilot burn-in (new deals, all four filing paths represented,
  ≥10 real SC 14D9 among them): run, review queue triage exercise, measure
  per-path coverage vs DEFM14A baseline. → **GATE: taxonomy v1 FREEZE** (Ben).
  Post-freeze type additions follow the open-world promotion path only.
- WP-V5-023 Link-recall measurement; enable link-traversal query kinds only for
  edge types above the recall bar (others banner-flagged).

**Phase 4 — Backfill toward 500**
- WP-V5-030 Backfill infrastructure: shared EDGAR limiter, deal-candidate selection
  (going back in time), batch orchestration with checkpoints, per-path gates
  (10-real-filing validation before opening each non-DEFM14A path at volume),
  extractor-version stratification in stats. Acceptance: 50-deal dry tranche with
  cost/throughput report (budget: ≤$10/deal, ≥100 deals/day sustainable).
- WP-V5-031 Review-queue operations: cluster batch-adjudication UI, park/promote
  flows, unresolved-rate metric. Acceptance: simulated 5k-item queue triaged to
  tier-1 ≤ 15% with fixtures.
- WP-V5-032 Incremental tranches 50 → 500 [agent-run pipeline, Ben-run production
  writes]: publish per tranche; TrustStrip + coverage metrics monitored; stop rule:
  any tranche with guard-pass < 95% or per-path coverage anomaly halts backfill.
  → **Milestone M2: 500 deals live.**

**Phase 5 — Colleagues & polish**
- WP-V5-040 Per-person editor keys + concurrency + review feed + conflict queue UI.
- WP-V5-041 Market-stats page (Background-derivable stats only; PM-linked term
  stats clearly delineated); report templates (process comparison, phrasebook
  extract) with PDF/email share.
- WP-V5-042 PM cross-links both ways (DS→PM live; PM→DS = one PR on PM adding a
  header action, sequenced with PM governance since PM is under change control).
- WP-V5-043 Auto-ingest watcher behind flag + manual trigger UI.
- WP-V5-044 Debt sweep: delete legacy pages/classic, Halcyon export projection,
  committed-JSON path, shadcn token system; docs refresh. → **Milestone M3: v1
  complete.** v2 candidates (not scheduled): background drafter, chronology
  reviewer, canon pages, Reasons/Fairness/Interests sections.

**Standing rules for delegation.** One integration owner (main session) controls
migrations, registries, and merge sequencing. Agents receive one packet each with
this document + named research files; they may not invent vocabulary, change
another packet's schema, or relax an acceptance test. Anything touching extraction
semantics or legal meaning gets a review pass before merge. Ben decides: taxonomy,
concepts, freeze gates, production writes, and the M1 gate.

**File-ownership manifest (authority; agents may not write outside their row):**

| Packet(s) | Owns (write access) |
|---|---|
| 010 | `migrations/2026*v5*` (incl. pipeline_runs lineage ledger), `db/seeds/vocab/` (apply only) |
| 013c | `lib/resolve/deal-facts.js`, `lib/resolve/comparability.js` |
| 009 | `lib/query-ir/` (schema, validator, examples) |
| 011/011b | `lib/mapping/`, `db/crosswalk/`, adjudication seed files |
| 012 | `lib/resolve/tracks.js`, `lib/resolve/links.js`, phase-transition seed |
| 013 | `lib/resolve/packages.js` |
| 013b | `lib/rules/*` (evaluator port), `rules-v5/*.yaml` |
| 014 | `lib/publish/` (clustering, agg, coverage, summaries) |
| 015 | `lib/query/exec/`, `pages/api/query/` |
| 016 | `lib/query/compile/`, `pages/api/interpret` |
| 017 | `styles/`, `components/chrome/`, `pages/_app.js` |
| 018/018b/018c | `pages/query*`, `pages/deals/`, `components/phrasebook/`, `components/deal/`, `components/evidence/` |
| 019 | `pages/library*`, `lib/export-citations/`, `lib/reports/` |
| 020 | `tests/gold/`, `scripts/eval*` |
| 021 | `lib/extract/*` (prompt, parser only — guard untouched) |
| 022/023 | `scripts/pilot/`, eval ledger files |
| 030–032 | `scripts/backfill/`, `lib/edgar.js` (limiter only) |
| 040–044 | per-packet as named; 044 owns deletions listed in its text |

Shared read-only for all: `lib/db.js`, `lib/pg.js`, `lib/storage.js`, guard/parse.
Cross-cutting changes to shared files go through the integration owner only.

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
