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
  term=exclusivity]` ∪ position-based decline-by-shortening). **The NL compiler may
  only answer through concepts or echo-confirmed literal typed queries; otherwise it
  must say "not answerable from the typed index" and offer text search.**
- `vocab_versions(id, kind, notes, created_at)` — every registry change is stamped;
  serving projections and stats record the vocab + extractor versions they were
  built under.

### II.2 Actions ledger (L2; the atomic unit)

`actions(id, deal_id, track_id, action_type → action_types.key, occurred_on,
date_kind, date_lo, date_hi, date_method, date_anchor_action_id, channel, valence,
publicity, conditioned_on[], cause, agreement_type, document_stage,
filing_version_id, char_start, char_end, context_start, context_end, verbatim_span,
confidence, guard_passed, unverified_reason, extractor_version, superseded_by_id,
superseded_at, superseded_reason, source_mention_ids[])`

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
  reviewed_by, reviewed_at)`. Promotion = UPDATE action_type + registry insert; the
  span, participants, and attributes are already stored. No re-extraction.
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
  label)` — one per (deal × counterparty); cohort tracks first-class.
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

- `edit_overlays(id, target_table, target_id, patch jsonb, editor_id, editor_key_id,
  created_at, base_row_version, status {applied|conflicted|superseded})` — edits are
  written here, applied into L2/L3 by the resolver/publisher as the LAST step of
  every run; a regeneration whose output contradicts an overlay marks it
  `conflicted` and queues it. UI reads post-overlay state. Per-person editor keys;
  optimistic concurrency via base_row_version.
- `gold_fixtures(id, filing_version_id, char_start, char_end, expected jsonb,
  taxonomy_version, source {relabel|boundary_case|new})` — the eval set, rebuilt
  under the new taxonomy BEFORE backfill (WP-V5-020). `scripts/eval` gates extractor
  merges at ≤5% fail rate, per boundary-case family.

### II.7 Serving projections (L3; precomputed, release-stamped)

Built by a publisher job after extract/resolve/overlay-apply; stamped with
`(vocab_version, extractor_version, release_id)`:

- `phrase_index(action_type, attr_hash, phrase_cluster_id, action_id, deal_id,
  filing_version_id, span_hash, quality_score)` — phrasing clusters computed at
  publish (adapt mining L3 machinery, REUSE verdict); phrasebook query = indexed
  top-K per cluster, deduped on span_hash, ≤2 rows per deal before fill.
- `agg_stats(stat_key, cohort jsonb, value, n, drill_query jsonb, release_id)` —
  all market stats precomputed; drill-down = stored bounded query.
- `coverage_index(deal_id, token/text trigram index over open_world + guard-failed
  spans)` — powers the coverage footer counts cheaply.
- `deal_summaries(deal_id, …)` — per-deal header/storyline payloads, replacing the
  committed 2.3 MB JSON. Served from DB with HTTP caching, not from git.

---

## Part III — Query engine contracts

**Query kinds (all bounded, all paginated, all release-stamped):**

| Kind | Input | Executor |
|---|---|---|
| `PHRASEBOOK` | concept_key or (action_type + attrs) | phrase_index top-K per cluster |
| `SEQUENCE` | ordered phase/action predicates + gaps + level | track_phases indexed scan per deal, bounded |
| `FILTER_LIST` | deal/action filters → deal or action list | indexed |
| `AGGREGATE` | stat_key + cohort | agg_stats lookup |
| `DEAL_VIEW` | deal_id | deal_summaries |
| `TEXT_SEARCH` | free text | BM25 over verbatim spans (canon machinery) — the explicit fallback lane, labeled "text search, not typed answer" |

**NL front door contract** (adapted from PM `/api/query/interpret`): deterministic
fast path for recognizable patterns → LLM tool-call compile constrained to concepts
+ literal registry keys → exactly one of: (a) concept hit → run; (b) literal typed
query → echo human-readable interpretation with results ("Searched: actions of type
X where Y — edit"); (c) refusal → "not answerable from the typed index" + TEXT_SEARCH
offer. Compile results cached on normalized question text. Compiled query always
displayed and shareable; saved queries store the compiled form, never the prose.

**Every result payload carries:** results page + `coverage {matched, open_world_hits,
guard_failed_hits, date_fuzzy, per_deal_caps_applied}` + `release {release_id,
vocab_version, extractor_versions[]}` + compiled-query echo.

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
- Ops prerequisites (Phase 0): rotate DS Supabase keys (legacy keys disabled
  2026-07-22), obtain SUPABASE_DB_URL, SEC_USER_AGENT, ANTHROPIC_API_KEY;
  pnpm install. Corpus writes remain dry-run-first, Ben-run for production data.
- Auto-ingest (built, OFF): EDGAR watcher mirroring PM's deal_candidates cron;
  manual trigger UI; enabling is a config flip post-v1.

---

## Part VII — Completion roadmap (delegable work packets)

Conventions for every packet: branch from `main`; land behind flags where
user-visible; `npm test` + packet acceptance tests green before merge; no packet
touches another packet's authority files; vocabulary/registry edits only via
WP-V5-002/021 owner decisions. Packet sizes target ≤1 day of agent work.

**Phase 0 — Unblock & decide** (serial, blocking)
- WP-V5-001 Ops unblock [HUMAN: Ben]: rotate keys, env vars, pnpm install, verify
  DB connectivity + migration runner. Acceptance: scripts/run-migration dry-run OK.
- WP-V5-002 Taxonomy & concept sign-off [HUMAN: Ben + agent-prepared materials]:
  approve/amend 78 action types, link types, attribute registries; approve first
  20 concepts (agent drafts from taxonomy report §4 + flagship list). Acceptance:
  signed registry seed files committed (`db/seeds/vocab/*.json`).
- WP-V5-003 PM read-only access [HUMAN: Ben on PM side; agent writes the migration]:
  read-only view/policy for deals metadata; DS drops PM service key. Acceptance:
  resolve-deal works against the view with a scoped key.

**Phase 1 — Schema & mapping (12-deal corpus)** 
- WP-V5-010 Registry + actions + links + tracks + overlays DDL (migrations, seeds,
  rollback). Acceptance: migration up/down clean; seeds load; constraint tests.
- WP-V5-011 Mapping resolver: old event/position/posture corpus → actions ledger
  through a versioned `event_type → action_type/attrs` crosswalk table (agent
  drafts crosswalk from taxonomy report §1/§6; boundary-rule cases flagged for
  review rather than force-mapped). Acceptance: 12 deals mapped; row counts
  reconcile; zero orphan positions/postures; retells links preserve occurrence
  dedup; report of unmappable rows → open_world.
- WP-V5-012 Track/phase builder (R7) + link resolver (R8) on mapped corpus.
  Acceptance: golden fixtures for Metsera (contested endgame incl. topping_period,
  matching chain), Forest City (cohort outreach, terminate→standalone→reopen),
  TopBuild (two pause/resume cycles), Envestnet (parallel-track). Fuzzy-boundary
  invariants hold.
- WP-V5-013 Consideration package builder + authority-order tests. Acceptance:
  Metsera economics fixtures — $62.20 renders as special dividend component, CVR
  components with milestone schedule, no double-count; Dyax cvr present=true;
  Kraft non-per-share structure represented.
- WP-V5-014 Publisher v1: phrase_index (cluster IDs via adapted L3 machinery),
  agg_stats, coverage_index, deal_summaries. Acceptance: publish 12 deals < 5 min;
  all serving reads hit L3 only; perf budget tests with synthetic 5k-deal volume
  (generated rows) pass.

**Phase 2 — Query engine + UI (on 12 deals)**
- WP-V5-015 Query executors + coverage contract (6 kinds, pagination, release
  stamping). Acceptance: contract tests per kind incl. coverage counts; synthetic-
  scale perf budgets; three-valued sequence-date tests.
- WP-V5-016 NL compiler (deterministic fast path + concept-constrained LLM compile
  + 3-outcome contract + cache + echo). Acceptance: golden NL suite — 25 questions
  incl. the flagships, 5 out-of-taxonomy questions that MUST refuse to (c), replay
  determinism via cache.
- WP-V5-017 UI shell + tokens (PM chrome, fonts self-hosted, ViewMode, nav).
  WP-V5-018 Query surface + phrasebook cards + evidence tiers + coverage footer.
  WP-V5-018b Deal page (masthead + editable banner via overlays + narrated
  storyline + tracks chart + TrustStrip). WP-V5-019 Saved queries/library, exports
  (copy-with-citations, CSV), report generation (HTML→PDF). Acceptance per packet:
  visual fixtures, a11y pass, no corpus-proportional route (assert via query-count
  instrumentation in tests).
  → **Milestone M1: Ben uses flagship queries on 12 deals. GATE: Ben approval
  before Phase 3 spend.**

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
