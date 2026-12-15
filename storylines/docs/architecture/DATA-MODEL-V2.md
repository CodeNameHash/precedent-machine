# Data Model v2 — Rigorous ingestion and schema

**Status:** approved architecture, July 2026. Supersedes the implicit v1 model (WP1–WP7) as the target state. Written after user review of the live product surfaced eight defects; each is traced here to a structural cause, and the fix is designed at the schema layer, not patched in the UI.

---

## 1. The audit-trail principle

The product's promise is that **every pixel traces to EDGAR bytes**. v1 enforced this for extracted facts (span provenance + three-part guard). v2 extends the same discipline to everything the system *derives*: dates it infers, events it merges, agreement lineages it assembles, numbers it computes. Nothing may appear in the UI whose derivation cannot be shown on demand.

Corollary: **inference is allowed, fabrication is not.** v1 conflated the two — it banned date inference entirely (correct for the extraction layer) and then had no layer where legitimate inference could live. v2 gives inference a home with typed derivations, so rigor is preserved without leaving 24% of the corpus floating undated.

## 2. v1 recap — what stands

Three things in v1 are correct and unchanged:

- **L0, immutable evidence.** `filings` → `filing_versions` (content-hash keyed, never re-normalized) → stored normalized text; char offsets pin to versions forever.
- **L1, guarded extraction.** `events` rows carry `(filing_version_id, char_start, char_end, _extractor_version, _confidence)`; the three-part hallucination guard is a deterministic post-check; failures are stored flagged, never dropped; re-extraction supersedes rather than edits (WP7 contract, `superseded_by_id`/`superseded_at`).
- **Actor canonicalization.** `actors` + scoped `actor_aliases` (deal-scoped pseudonyms, PM reconciliation scope, cross-filing de-anonymization like Party 1 → Novo Nordisk).

## 3. Defect analysis (forensically grounded)

| # | User-visible symptom | Structural defect | Evidence |
|---|---|---|---|
| D1 | Undated events dumped at timeline end | Single nullable `date_start`; no representation for "date recoverable from narrative position" | 238/1,000 current events (24%) undated. Sampled: majority are **contained** sub-events of a dated occasion (e.g. Locke Lord fiduciary review *at* a dated Dyax board meeting) |
| D2 | Recaps of past happenings appear as new (often undated) events | No occurrence-vs-mention distinction; `canonical_event_id` exists in DDL but no resolver populates it | ≥13% of undated spans carry retrospection cues ("had", "previously", "prior to") in their first 200 chars; true rate higher |
| D3 | Documents tab shows "Draft" as if a document | Documents are projected per-event; no agreement/version lineage entity | Draft-exchange events exist individually; nothing chains Initial draft → mark-up → revised → execution version of the *same* agreement |
| D4 | Chart may miss CVR components on competing bids | Consideration is semi-structured: `price_per_share` + free-text `price_note` | Metsera: 18/23 priced events have CVR facts only in `price_note` text ("$45.00 cash component plus CVR of up to $15.00"); headline "up to" totals and firm cash values are indistinguishable without parsing |
| D5 | "$1.5bn CVR milestone spend" shown as a conflict | Projections select by event-type family, not by semantic model | Metsera conflicts[] includes `contingent_payout_disclosed` (a deal term) and voting-agreement `related_party_agreement_disclosed` rows (shareholder support, not divided loyalty) |
| D6 | Financial figures unverifiable in UI | Computed metrics (premium, EV, days-to-sign) carry no stored basis | `_provenance` exists only for LLM-enriched scalars, not computed ones |
| D7 | Significant shareholders missing from People | Holder roles extracted (`target_shareholder` etc.) but never projected | ARCH Venture / SoftBank rows exist in event_actors for Metsera; parties[] ignores them |
| D8 | Terms table: no proposer attribution, bidders merged, financial-only | Terms modeled as observations (fee rows over time), not **positions in per-counterparty negotiation threads** | `termination_fees` has no proposed_by; non-financial terms (MAC, matching rights, financing condition, efforts covenants) never structured |

## 4. Target model — four layers

```
L0  EVIDENCE      filings, filing_versions, stored text          (immutable)
L1  MENTIONS      events := guarded span-level assertions        (append-only, supersede)
L2  RESOLVED      occurrences, date_resolutions, event_references,
    GRAPH         agreements, agreement_versions, bid_terms,
                  term_positions, interests, holdings            (derived, versioned, re-runnable)
L3  PROJECTIONS   deal objects (Halcyon schema) with basis{}     (pure function of L2, regenerable)
```

The load-bearing change: **L1 rows are reinterpreted as *mentions*** — "this span asserts X" — and a new, persisted, versioned L2 resolves mentions into the deal's actual event graph. All eight defects are L2/L3 gaps; none require re-extraction.

### 4.1 L2 tables (DDL sketch)

```sql
-- One row per real-world happening. Merges duplicate/retrospective mentions.
create table occurrences (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null,
  event_type event_type not null,
  primary_mention_id uuid not null references events(id),  -- earliest full narration
  date_kind text not null check (date_kind in ('stated','contained','interval','unresolved')),
  date_start date, date_end date,          -- equal when exact; interval bounds otherwise
  _resolver_version text not null,
  superseded_by_id uuid references occurrences(id), superseded_at timestamptz
);

-- Why we believe the date. One row per occurrence; auditable.
create table date_resolutions (
  occurrence_id uuid primary key references occurrences(id),
  method text not null check (method in
    ('stated_in_span','contained_in_dated_occasion','narrative_interval','stated_retrospectively')),
  anchor_before_mention_id uuid references events(id),  -- interval bounds / occasion anchor
  anchor_after_mention_id  uuid references events(id),
  note text
);

-- Non-primary narrations of an occurrence (board-minutes recaps etc.)
create table event_references (
  mention_id uuid primary key references events(id),
  occurrence_id uuid not null references occurrences(id),
  reference_kind text not null check (reference_kind in
    ('recap','pluperfect_backstory','cross_reference','duplicate')),
  matched_by text not null,                -- 'deterministic' | 'assisted+verified'
  _resolver_version text not null
);

-- Agreement lineages (D3)
create table agreements (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null,
  agreement_type text not null check (agreement_type in
    ('merger_agreement','nda','exclusivity','process_letter','disclosure_letter',
     'voting_support','financing_commitment','cvr_agreement','other')),
  counterparty_actor_id uuid references actors(id),   -- the bidder thread it belongs to
  _resolver_version text not null
);
create table agreement_versions (
  id uuid primary key default gen_random_uuid(),
  agreement_id uuid not null references agreements(id),
  version_kind text not null check (version_kind in
    ('initial_draft','markup','revised_draft','execution')),
  version_seq int not null,
  occurred_on date, date_kind text not null,
  sent_by_actor_id uuid references actors(id),
  received_by_actor_id uuid references actors(id),
  source_mention_id uuid not null references events(id),
  unique (agreement_id, version_seq)
);

-- Structured consideration per bid (D4). Parsed from price_note + span, re-guarded.
create table bid_terms (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null,
  mention_id uuid not null references events(id),
  bidder_actor_id uuid not null references actors(id),
  proposed_on date, date_kind text not null,
  cash_per_share numeric, stock_ratio numeric,
  cvr_max_per_share numeric, cvr_trigger text,
  headline_total_per_share numeric,        -- "up to $90.00" style quotes
  total_value_usd numeric,                 -- aggregate quotes ("up to $10.5 billion")
  is_indicative boolean not null default false,   -- non-specific "would consider more"
  implied_value_incl_cvr numeric,          -- only when the filing states it
  _resolver_version text not null
);

-- Negotiation positions per term per counterparty thread (D8)
create table term_positions (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null,
  counterparty_actor_id uuid references actors(id),  -- null = target-internal / market-wide
  term_key text not null,   -- 'termination_fee','reverse_fee','matching_period','exclusivity',
                            -- 'mac_carveouts','financing_condition','efforts_covenant',
                            -- 'go_shop','fiduciary_out','consideration_mix', ...
  value_text text not null, value_numeric numeric, value_unit text,
  proposed_by_actor_id uuid references actors(id),   -- WHO took this position (D8)
  stated_on date, date_kind text not null,
  agreement_version_id uuid references agreement_versions(id),
  source_mention_id uuid not null references events(id),
  is_final boolean not null default false,
  _resolver_version text not null
);

-- Semantic conflicts model (D5): divided-loyalty facts only.
create table interests (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null,
  holder_actor_id uuid not null references actors(id),      -- person/advisor with the interest
  interest_kind text not null check (interest_kind in
    ('advisor_prior_engagement','advisor_concurrent_engagement','advisor_ownership',
     'lender_overlap','director_ownership','director_board_seat','family_relationship',
     'management_coc_benefits','rollover','retention')),
  counterparty_actor_id uuid references actors(id),
  status text not null check (status in ('disclosed','cleared','waived','recused','unresolved')),
  amount_usd numeric, description text,
  source_mention_ids uuid[] not null,
  _resolver_version text not null
);

-- Significant shareholders (D7)
create table holdings (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null,
  holder_actor_id uuid not null references actors(id),
  subject_actor_id uuid not null references actors(id),     -- whose shares
  stake_pct numeric, stake_text text,
  holder_kind text check (holder_kind in ('institutional','founder','activist','sponsor','insider','other')),
  source_mention_ids uuid[] not null,
  _resolver_version text not null
);
```

### 4.2 Resolution passes (deterministic-first)

Run per deal, idempotent, versioned by `_resolver_version`; version bump supersedes prior L2 rows for that deal (mirrors the WP7 re-extraction contract). Order matters:

**R1 — date resolution.**
1. `stated_in_span`: mention has its own guarded date → exact.
2. `contained_in_dated_occasion`: undated mention whose span sits inside/adjacent to a dated mention's paragraph block AND shares its occasion (same meeting/session, detected by paragraph adjacency + discourse cues like "At this meeting", "The board also…") → inherits the exact date, method recorded. Forensics say this resolves the majority of the 238.
3. `narrative_interval`: Background sections are chronological; bound the mention between the nearest preceding and following dated occurrences *in document order* → `[date_start, date_end]` interval. Never collapses to a point.
4. `stated_retrospectively`: retro mentions with their own past date (from R2) → exact, flagged.
5. Residue → `unresolved`, surfaced in a review queue, rendered in a dedicated "undated" tray (never silently at timeline end).
Steps 1–3 are pure code (no LLM). Discourse-cue classification may use LLM assist, but the assigned date must equal a date literally present in the anchor mention's span — same contains-guard philosophy as extraction.

**R2 — canonicalization (occurrence building).**
1. Every mention starts as candidate occurrence.
2. Retrospection detector (deterministic cues: pluperfect, "previously", "as described above", stated date < narrative position) marks candidate references.
3. Matcher: candidate reference → existing occurrence with compatible `(event_type-group, actor overlap, date window)` → `event_references` row (`recap`/`pluperfect_backstory`), mention folded in.
4. Retro mention with no match: if it states its own past date → new occurrence (`stated_retrospectively`) — legitimately learned history. If undated and unmatched → occurrence `unresolved` + flagged `retrospective_unmatched` → review queue. **This is the user's "note the same" case: we say so rather than guess.**
5. Same-filing duplicates (identical type + date + actor set narrated twice, e.g. summary + body) → `duplicate` references.

**R3 — agreement lineage.** Group documentation mentions by `(agreement_type, counterparty thread)`; order by resolved date → `version_seq`; classify `version_kind` from span language ("initial draft", "revised", "mark-up", "executed"/"execution version"). Every agreement shows a chain, so the Documents tab renders *agreements with version histories*, never a bare "Draft".

**R4 — bid terms parser.** Parse `price_note` + span into structured `bid_terms`; every numeric must appear verbatim in the cited span (re-guard). Distinguish firm cash vs headline "up to" totals vs aggregate deal values vs CVR caps. The chart then decomposes **every** bidder's line: solid at cash, dotted riser to `cash + cvr_max`, and never plots `headline_total` as if cash.

**R5 — interests builder.** Only divided-loyalty facts (see interest_kind enum). Explicit exclusion list: deal-mechanic contingencies (CVR spend commitments, milestone payments), voting/support agreements (→ holdings + documents), price/fee terms. Fixes the Metsera false positive by construction, not by filter tweak.

**R6 — holdings.** Shareholder-role mentions + activist positions + support-agreement parties → `holdings` with stake when stated.

### 4.3 L3 — projections with basis

Deal objects (Halcyon schema) become a pure function of L2. Every computed number ships a **basis object**:

```json
"premium": 41.8,
"_basis": { "premium": {
  "formula": "(finalPrice - unaffectedPrice) / unaffectedPrice",
  "inputs": [
    {"name":"finalPrice","value":78,"source":{"kind":"bid_terms","mention":"…","citation":{"fv":"…","start":123,"end":456}}},
    {"name":"unaffectedPrice","value":55,"source":{"kind":"enriched","citation":{"fv":"…","start":789,"end":901}}}
  ],
  "stated_check": {"stated_value": 41.8, "citation": {...}}   // when the filing states it too
}}
```

UI contract (D6): any financial figure → hover shows formula, inputs, and verbatim quotes; click-through to the Background span. When we *compute* a value the filing also *states*, we show both and flag disagreement rather than pick silently.

## 5. Invariants (v2 additions)

1. Every L2 row names its input mentions and `_resolver_version`; L2 is regenerable from L1 alone.
2. No resolver may assign an exact date that does not appear verbatim in some anchor mention's span; intervals must be bounded by real dated occurrences.
3. References never delete mentions; hiding a recap in the UI is a projection choice, the mention stays queryable.
4. Interests require an identified holder with divided loyalty; nothing enters `interests` on event_type alone.
5. Basis objects are mandatory for every computed figure in L3; enriched scalars keep `_provenance`; stated-vs-computed disagreements are surfaced, not resolved silently.
6. Review queues (`unresolved` dates, `retrospective_unmatched`, resolver low-confidence) are product surfaces (WP7 corrections UI), not log files.

## 6. Scale analysis (target: 5,000 deals)

- **Volume.** ~100 mentions/deal → 500k mentions; occurrences ≈ 80% of mentions → 400k; each L2 side table ≤ 100k rows. Trivial Postgres scale. Indexes: `(deal_id)` on every L2 table, `(deal_id, date_start)` on occurrences, `(deal_id, counterparty_actor_id, term_key)` on term_positions.
- **Parallelism.** All resolvers are deal-local → embarrassingly parallel; corpus pass = map over deals. No cross-deal locks. Cross-deal analytics (mining, canon) read L2, never block it.
- **Cost.** Extraction (LLM) dominates: ~23 min/deal on the API backend, checkpointed and resumable; 5k deals ≈ 2k GPU-hours equivalent spread over ingestion, embarrassingly parallel at provider rate limits. Resolvers are ≥90% deterministic; LLM assist only in R1 discourse cues, R2 fuzzy matching, R3 version_kind classification — each guarded, each skippable to a review queue on low confidence.
- **Re-run economics.** Extractor prompt bump: supersede + re-resolve one deal ≈ minutes. Resolver bump: L2-only re-run, no LLM extraction cost, seconds per deal. UI projection change: L3 regeneration only.
- **Quality loop.** WP7 corrections apply at the right layer: date corrections → date_resolutions evals; merge errors → R2 evals; the existing eval-gate mechanism extends to `_resolver_version` bumps.

## 7. Migration plan (no re-extraction required)

- **M1** — DDL above (one migration), plus `events.mention_kind` backfill column (default `'narration'`).
- **M2** — resolvers R1–R6 as `lib/resolve/` + `scripts/resolve-deal.js [--deal|--all]`; run on the current 12-deal corpus; validation report: % dates resolved by method, references found, agreements chained, bid_terms coverage vs `price_note`, interests vs old conflicts diff (must drop the Metsera false positives; must not drop true ones — fixture test on Dyax/Covance clearances).
- **M3** — L3 exporter reads L2 (occurrences not raw events; agreements for Documents; interests for Conflicts; holdings for People; bid_terms for chart + Key Terms; term_positions matrix per counterparty; basis objects). UI: interval-dated rendering (approximate marker style + date-range label), "referenced earlier" affordance on recaps, hover-basis tooltips, per-bidder terms threads, CVR risers for all bidders.
- **M4** — audit pass: sample 50 resolved dates + 30 references + all interests rows against source text; publish accuracy in the PR. Extraction prompt v0.4.0 (optional, later): emit structured consideration at extraction time to shrink R4's parsing burden.

## 8. Mapping the eight review points

| Point | Defect | Fix |
|---|---|---|
| 1. Everything dated | D1 | R1 (contained/interval/unresolved) + interval rendering + undated tray only for `unresolved` |
| 2. Recaps aren't new events | D2 | R2 references; unmatched retro flagged and *noted*, per instruction |
| 3. "Draft" isn't a document | D3 | R3 agreements + agreement_versions; Documents tab = lineage chains |
| 4. Terms: non-financial, attributed, per-bidder | D8 | term_positions (term_key set incl. MAC/financing/matching), proposed_by, counterparty threads |
| 5. Conflicts = real conflicts | D5 | interests model with exclusion rules |
| 6. Significant shareholders | D7 | holdings → People tab |
| 7. CVR on every bidder's bids | D4 | bid_terms + chart decomposition for all bidders |
| 8. Hover shows basis | D6 | basis objects, mandatory for computed figures |

## 9. Addenda from user review (post-approval, binding on M3)

**Model additions:**
- `event participants` gain `direction`: initiator | recipient | both | present.
- Occurrences gain `channel` (call, email, letter, meeting, videoconference, filing, press release) — only when stated.
- Positions ledger replaces bid_terms + term_positions (pending final user sign-off): open term-key registry seeded from a corpus vocabulary scan; every position carries proposed_by + channel; bundles reproduce "bids".
- Documentation events re-type to draft_shared / comments_shared / document_agreed × agreement_type (nda_signed becomes document_agreed on an nda). exclusivity_extended added.
- Taxonomy governance: constrained extraction + "other"+proposed-label escape valve on every enum; candidates from mining L4 + clustered others; human review/approve in the corrections backend; versioned promotion + targeted re-extraction.

**Price trajectory chart (M3):**
- Bidder exit: X marker at the point a party drops out (withdrawal/process exit event ends their line).
- Exclusivity shading must identify the HOLDER: tint the region in the exclusive party's line color + small label ("Party 2 exclusivity, Aug 17–Sep 8").
- Contingent consideration generally (not just CVRs): any milestone/earnout/contingent component renders as the dotted riser + hollow circle above the firm component, labeled with the cap.

**Unresolved-date escalation (binding):** triage residue after deterministic R1: (1) reclassify general-practice narration as mention_kind='background_statement' (off-timeline, still queryable); (2) guarded LLM assist proposing tightest bound with anchor citation, mechanically verified (anchor date verbatim in cited span + narrative-order consistency), recorded as 'assisted+verified'; (3) remainder to the corrections review tray; human answers become eval fixtures.

**Recaps as analysis objects (binding):** event_references gains recapped_in_occurrence_id (the occasion where the retelling happened). Surfaces: per-deal "what the board re-established on the record and when"; corpus-wide recapped-type distribution, recap lag, recap density near approval; mining features (recap_count, lag, type mix) and a candidate storyline rule for pre-approval competitive-history recaps.

**Projections lineage (queued, v0.4.1 taxonomy round):** capture (a) board/committee review of management projections as first-class events (projections_reviewed), (b) projection revisions and what changed between sets (projections_revised — carrying the stated deltas/reasons: revised downward, new case added, sensitivity run), modeled as an artifact lineage exactly like agreement versions (set → revised set → final set used by bankers), with review events referencing the set reviewed. Candidate types enter via the governance loop rather than forcing an immediate re-extraction. Future scope: ingest the Prospective Financial Information section itself (locator already finds it) and extract the numeric tables, linking each projection set in the Background narrative to its numbers.
