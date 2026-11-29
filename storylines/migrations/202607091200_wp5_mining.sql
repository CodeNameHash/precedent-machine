-- WP5 mining subsystem. Spec: docs/spec/wp/WP5-mining.md
-- Four levels: 1 feature outliers (MAD), 2 sequence motifs, 3 phrasing
-- anomalies (domain LM), 4 LLM concept discovery -> concept_candidates.
-- Findings are append-only per run; consumers read the latest finished run
-- per level (see lib/mining/persist.js latestRunId).

create table if not exists mining_runs (
  id uuid primary key default gen_random_uuid(),
  level int not null check (level between 1 and 4),
  params jsonb,
  corpus_deal_count int,
  extractor_versions text[],
  started_at timestamptz default now(),
  finished_at timestamptz
);

create table if not exists mining_findings (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references mining_runs(id) on delete cascade,
  level int not null,
  -- 'stratum_summary' | 'feature_outlier' | 'motif' | 'motif_absence' | 'phrasing_anomaly'
  finding_type text not null,
  deal_id text null,
  cohort_dimension text,
  cohort_value text,
  cohort_n int,
  -- Gate 6 (PLAN.md): strata with n < 20 are labeled insufficient_data,
  -- never silently pooled. sufficient=false marks exactly those rows.
  sufficient boolean not null default false,
  feature text,
  value numeric,
  cohort_median numeric,
  cohort_mad numeric,
  robust_z numeric,
  -- citations: [{event_id, filing_version_id, char_start, char_end}], plus
  -- level-specific payloads (motif pattern, support, anomaly excerpt...).
  detail jsonb,
  created_at timestamptz default now()
);
create index if not exists mining_findings_run_id_idx on mining_findings(run_id);
create index if not exists mining_findings_level_type_idx on mining_findings(level, finding_type);
create index if not exists mining_findings_deal_id_idx on mining_findings(deal_id);

-- Level 3 phrasing index: one row per event verbatim_span, refreshed each
-- run. WP8's drafting canon reads this to prefer low-perplexity (canonical)
-- phrasings as exemplars and to quarantine anomalies.
create table if not exists phrasing_stats (
  event_id uuid primary key references events(id) on delete cascade,
  run_id uuid references mining_runs(id) on delete set null,
  model_version text not null,
  token_count int,
  logprob_per_token numeric,
  perplexity numeric,
  is_anomaly boolean not null default false,
  updated_at timestamptz default now()
);
create index if not exists phrasing_stats_perplexity_idx on phrasing_stats(perplexity);

-- Level 4 output. Human-in-the-loop only: rows never auto-promote to the
-- event_type enum or the rule pack (WP5 exit criteria).
create table if not exists concept_candidates (
  id uuid primary key default gen_random_uuid(),
  run_id uuid references mining_runs(id) on delete cascade,
  source text not null,           -- 'high_perplexity_span' | 'unclustered_summary'
  kind text not null,             -- 'event_type' | 'rule'
  name text not null,
  description text,
  sample_event_ids uuid[],
  raw jsonb,
  status text not null default 'pending',   -- 'pending' | 'approved' | 'rejected'
  reviewed_by text,
  created_at timestamptz default now()
);

alter table mining_runs enable row level security;
alter table mining_findings enable row level security;
alter table phrasing_stats enable row level security;
alter table concept_candidates enable row level security;
