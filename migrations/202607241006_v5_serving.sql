-- WP-V5-010 (step 5) migration 6/6 — L3 serving projections.
-- Roadmap: REBUILD-ROADMAP.md II.7 (phrase_index + span_hash + cluster_id_map
-- stability contract; agg_stats with excluded + six-count denominators +
-- release_id; coverage_index tsvector/GIN; deal_summaries payload envelope)
-- and II.8 (release-stamped; produced_by_run_id enumeration).
-- L3 is disposable and rebuildable from L2; publish is idempotent per deal.
-- Depends on: 202607241001–202607241005.

-- 1. phrase_index (II.7): phrasebook query = indexed top-K per cluster,
--    deduped on span_hash, <=2 rows per deal before fill. Serving compares
--    span_hash against the live span at render; mismatch flags for republish.
create table if not exists phrase_index (
  id uuid primary key default gen_random_uuid(),
  action_type text not null references action_types(key),
  attr_hash text not null,               -- hash of the attribute slice the row is grouped under
  phrase_cluster_id text not null,       -- span_hash of the cluster medoid (II.7 clustering method)
  action_id uuid not null references actions(id),
  deal_id text not null references deals_local(deal_id),
  filing_version_id uuid not null references filing_versions(id),
  span_hash text not null,
  quality_score numeric,
  release_id uuid not null references releases(release_id),
  produced_by_run_id uuid references pipeline_runs(run_id),
  created_at timestamptz default now(),
  constraint v5_phrase_index_release_action_span_uq unique (release_id, action_id, span_hash)
);
create index if not exists v5_phrase_index_topk_idx
  on phrase_index(release_id, action_type, attr_hash, phrase_cluster_id, quality_score desc);
create index if not exists v5_phrase_index_deal_idx on phrase_index(release_id, deal_id);

-- 2. cluster_id_map (II.7 stability contract): recluster runs assign ids by
--    maximum-overlap mapping to prior clusters so saved links survive.
create table if not exists cluster_id_map (
  old_cluster_id text not null,
  new_cluster_id text not null,
  overlap_share numeric
    constraint v5_cluster_id_map_overlap_chk
    check (overlap_share is null or (overlap_share >= 0 and overlap_share <= 1)),
  produced_by_run_id uuid references pipeline_runs(run_id),
  created_at timestamptz default now(),
  constraint v5_cluster_id_map_pk primary key (old_cluster_id, new_cluster_id)
);

-- 3. agg_stats (II.7/II.9): all market stats precomputed WITH exclusion
--    counts baked in at publish; drill_query is a stored bounded IR query
--    that MUST reproduce the published n at its release watermark.
--    value is jsonb (medians are scalars, distributions are shapes);
--    denominators is jsonb with EXACTLY the six distinct-deal counts:
--    {eligible, applicable, examined, present, comparable, excluded}.
create table if not exists agg_stats (
  id uuid primary key default gen_random_uuid(),
  stat_key text not null references stat_registry(stat_key),
  cohort jsonb not null default '{}',
  value jsonb,                           -- null only on explicit typed-reason exclusion rows
  n int
    constraint v5_agg_stats_n_chk check (n is null or n >= 0),
  denominators jsonb not null default '{}',
  drill_query jsonb,                     -- validated Query IR (III.0)
  excluded jsonb not null default '{}',  -- open_world / guard_failed / date_unknown counts + typed reasons
  release_id uuid not null references releases(release_id),
  produced_by_run_id uuid references pipeline_runs(run_id),
  created_at timestamptz default now(),
  constraint v5_agg_stats_release_stat_cohort_uq unique (release_id, stat_key, cohort)
);
create index if not exists v5_agg_stats_lookup_idx on agg_stats(release_id, stat_key);

-- 4. coverage_index (II.7): open_world + guard-failed span text behind a
--    generated tsvector + GIN. Coverage lookups are index hits, never scans;
--    per-kind coverage counts are capped tsquery counts of concept
--    text_signatures against this table.
create table if not exists coverage_index (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null references deals_local(deal_id),
  action_id uuid not null references actions(id),
  reason text not null
    constraint v5_coverage_index_reason_chk check (reason in ('open_world','guard_failed')),
  span_text text not null,
  span_tsv tsvector generated always as (to_tsvector('english', span_text)) stored,
  release_id uuid not null references releases(release_id),
  produced_by_run_id uuid references pipeline_runs(run_id),
  created_at timestamptz default now(),
  constraint v5_coverage_index_release_action_uq unique (release_id, action_id)
);
create index if not exists v5_coverage_index_tsv_gin on coverage_index using gin (span_tsv);
create index if not exists v5_coverage_index_deal_idx on coverage_index(release_id, deal_id);

-- 5. deal_summaries (II.7): per-deal header/storyline/timeline payloads,
--    served from DB (replaces the committed 2.3 MB JSON). Envelope
--    (enumerated, II.7): every numeric in payload is {value, unit, basis_ref:
--    {table, id}} with basis_ref into consideration_packages/actions/
--    positions; _basis.inputs MUST be row ids, never bare numbers. Numbers
--    travel typed, format at the edge (IV.5 rule 1).
create table if not exists deal_summaries (
  deal_id text not null references deals_local(deal_id),
  release_id uuid not null references releases(release_id),
  payload jsonb not null,
  produced_by_run_id uuid references pipeline_runs(run_id),
  created_at timestamptz default now(),
  constraint v5_deal_summaries_pk primary key (deal_id, release_id)
);

-- RLS: house posture — enabled, no policies (service-role only). --------------
alter table phrase_index enable row level security;
alter table cluster_id_map enable row level security;
alter table agg_stats enable row level security;
alter table coverage_index enable row level security;
alter table deal_summaries enable row level security;
