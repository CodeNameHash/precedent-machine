-- WP-V5-010 (step 5) migration 5/6 — Parties/relationships, economics, facts,
-- overlays, eval fixtures.
-- Roadmap: REBUILD-ROADMAP.md II.5 (party_relationships), II.3
-- (consideration_packages, derived-only, _basis jsonb), II.9 (deal_facts,
-- comparability with typed reason codes), II.6 (edit_overlays incl.
-- target_lineage_key + base_row_version; gold_fixtures).
-- Depends on: 202607241001–202607241004.

-- 1. party_relationships (II.5): advisor/counsel typology + holdings/activist
--    stakes/family relations + the disclosed->cleared lifecycle. Party
--    substrate = actors (II.5: carried from actor resolution unchanged).
--    Under the II.2 lineage contract.
create table if not exists party_relationships (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null references deals_local(deal_id),
  from_party uuid not null references actors(id),
  to_party uuid not null references actors(id),
  kind text not null
    constraint v5_party_relationships_kind_chk check (kind in
      ('financial_advisor','ma_counsel','regular_counsel','specialty_counsel',
       'board_member','management','holder','activist','family','prior_engagement')),
  status text
    constraint v5_party_relationships_status_chk
    check (status is null or status in ('disclosed','cleared','recused')),
  stake_pct numeric
    constraint v5_party_relationships_stake_chk
    check (stake_pct is null or (stake_pct >= 0 and stake_pct <= 100)),
  evidence_action_id uuid references actions(id),
  lineage_key text,
  row_version int not null default 1
    constraint v5_party_relationships_row_version_chk check (row_version >= 1),
  superseded_by_id uuid references party_relationships(id),
  superseded_at timestamptz,
  produced_by_run_id uuid references pipeline_runs(run_id),
  created_at timestamptz default now()
);
create index if not exists v5_party_relationships_deal_idx on party_relationships(deal_id, kind);
create index if not exists v5_party_relationships_from_idx on party_relationships(from_party);
create unique index if not exists v5_party_relationships_lineage_current_uq
  on party_relationships(lineage_key)
  where lineage_key is not null and superseded_by_id is null and superseded_at is null;

-- 2. consideration_packages (II.3): PROJECTION, materialized by a
--    deterministic builder from position rows — never written independently,
--    never overlayable (fix the substrate row; the projection rebuilds).
--    Headline values always derived with _basis (formula + cited inputs:
--    position/action row ids, never bare numbers — II.7 envelope).
create table if not exists consideration_packages (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null references deals_local(deal_id),
  proposal_group_id uuid,                -- positions.proposal_group_id bundle
  as_of_action_id uuid references actions(id),
  components jsonb not null default '[]',
  -- component shape (II.3): {form: cash|stock|cvr|earnout|special_dividend|
  -- preferred, amount|range, unit: usd|usd_per_share|ratio|pct_ownership|
  -- pct_premium, per_share_or_aggregate, payer, contingency, deadline,
  -- reference_price}
  headline_per_share numeric,
  headline_basis jsonb,
  value_basis text
    constraint v5_consideration_packages_value_basis_chk
    check (value_basis is null or value_basis in ('nominal','npv','implied_at_reference')),
  valid_until date,
  conditions jsonb,
  _basis jsonb,                          -- formula + cited input row ids (II.3/II.7)
  -- F5 (Fable review fix pass): lineage for the projection, following the
  -- tracks pattern (lineage_key + supersede columns + partial unique current
  -- index). DETERMINISM RULE: lineage_key is the deterministic hash of
  -- (deal_id, proposal_group_id, as_of_action_id) — the builder derives it
  -- from its inputs alone, so a rebuild over unchanged substrate reproduces
  -- the same lineage_key and supersedes rather than duplicates; exactly one
  -- current package per (deal_id, proposal_group_id, as_of_action_id).
  lineage_key text,
  superseded_by_id uuid references consideration_packages(id),
  superseded_at timestamptz,
  produced_by_run_id uuid references pipeline_runs(run_id),
  created_at timestamptz default now()
);
create index if not exists v5_consideration_packages_deal_idx
  on consideration_packages(deal_id, proposal_group_id);
-- F5: one CURRENT projection row per builder identity (tracks pattern —
-- supersede-never-delete keeps history rows out of the unique scope).
create unique index if not exists v5_consideration_packages_current_uq
  on consideration_packages(deal_id, proposal_group_id, as_of_action_id)
  where superseded_by_id is null and superseded_at is null;
create unique index if not exists v5_consideration_packages_lineage_current_uq
  on consideration_packages(lineage_key)
  where lineage_key is not null and superseded_by_id is null and superseded_at is null;

-- 3. deal_facts (II.9): normalized cohort dimensions per deal; every dim
--    carries its derivation basis (PM value / derived-with-formula /
--    extracted-with-quote — provenance-locked, PM deal-facts envelope).
--    value is jsonb: dims mix text (structure), buckets, and booleans.
create table if not exists deal_facts (
  deal_id text not null references deals_local(deal_id),
  dim text not null,                     -- structure|consideration_form|size_bucket|era|sector|contested|filing_path|formal_process|...
  value jsonb not null,
  basis jsonb not null,
  produced_by_run_id uuid references pipeline_runs(run_id),
  created_at timestamptz default now(),
  constraint v5_deal_facts_pk primary key (deal_id, dim)
);

-- 4. comparability (II.9): per-stat-family eligibility with typed reason
--    codes (PM contract.js set + DS-specific). Cohort gate: only COMPLETE ∧
--    COMPARABLE rows enter a market cohort. Status is computed by the 013c
--    builder FROM stat_registry specs; humans amend via overlay with reason.
create table if not exists comparability (
  deal_id text not null references deals_local(deal_id),
  stat_family text not null references stat_families(key),
  status text not null
    constraint v5_comparability_status_chk
    check (status in ('comparable','source_specific','missing_basis','excluded')),
  reason text
    constraint v5_comparability_reason_chk check (reason is null or reason in
      ('ambiguous_denominator','ambiguous_time_basis','deal_specific',
       'missing_canonical_identity','not_legally_comparable','unstructured_source',
       'mixed_value_basis','thin_extraction','unvalidated_filing_path')),
  -- a non-comparable status must carry a typed reason (absence is data)
  constraint v5_comparability_reason_required_chk
    check (status = 'comparable' or reason is not null),
  produced_by_run_id uuid references pipeline_runs(run_id),
  created_at timestamptz default now(),
  constraint v5_comparability_pk primary key (deal_id, stat_family)
);

-- 5. edit_overlays (II.6): human edits as overlay rows that survive re-runs;
--    applied into L2 by R9 as the LAST pass; bind to stable row id with
--    target_lineage_key as recovery key (id vanished => conflicted, never a
--    silent no-op). target_id is text because deals_local (overlayable
--    display fields) has a text pk; uuid targets store the uuid as text.
--    Overlayable tables are a CLOSED list; derived tables are never
--    overlayable. Optimistic concurrency via base_row_version.
create table if not exists edit_overlays (
  id uuid primary key default gen_random_uuid(),
  target_table text not null
    constraint v5_edit_overlays_target_table_chk check (target_table in
      ('actions','action_participants','positions','postures',
       'party_relationships','tracks','deals_local')),
  target_id text not null,
  target_lineage_key text,
  patch jsonb not null,                  -- per-field patch; created_at order, last-write-wins per field
  editor_id text not null,
  editor_key_id text,                    -- per-person editor key (PM EDITOR_KEYS pattern)
  base_row_version int
    constraint v5_edit_overlays_base_row_version_chk
    check (base_row_version is null or base_row_version >= 1),
  status text not null default 'applied'
    constraint v5_edit_overlays_status_chk
    check (status in ('applied','conflicted','superseded')),
  created_at timestamptz default now()
);
create index if not exists v5_edit_overlays_target_idx
  on edit_overlays(target_table, target_id, created_at);
create index if not exists v5_edit_overlays_conflicted_idx
  on edit_overlays(created_at) where status = 'conflicted';

-- 6. gold_fixtures (II.6): the eval set, rebuilt under the new taxonomy
--    BEFORE backfill (WP-V5-020); gates extractor merges.
create table if not exists gold_fixtures (
  id uuid primary key default gen_random_uuid(),
  filing_version_id uuid not null references filing_versions(id),
  char_start int not null,
  char_end int not null,
  expected jsonb not null,
  taxonomy_version text not null,        -- vocab label the expectation was written under (e.g. 'v1.1')
  source text not null
    constraint v5_gold_fixtures_source_chk
    check (source in ('relabel','boundary_case','new')),
  created_at timestamptz default now(),
  constraint v5_gold_fixtures_span_chk check (char_start >= 0 and char_end > char_start)
);
create index if not exists v5_gold_fixtures_fv_idx on gold_fixtures(filing_version_id);

-- RLS: house posture — enabled, no policies (service-role only). --------------
alter table party_relationships enable row level security;
alter table consideration_packages enable row level security;
alter table deal_facts enable row level security;
alter table comparability enable row level security;
alter table edit_overlays enable row level security;
alter table gold_fixtures enable row level security;
