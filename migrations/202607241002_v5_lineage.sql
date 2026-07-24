-- WP-V5-010 (step 5) migration 2/6 — Processing lineage ledger.
-- Roadmap: REBUILD-ROADMAP.md II.8 (pipeline_runs incl. git_ref +
-- consumed_paragraph_ids, stage receipts, releases + deal_watermarks,
-- legacy-run backfill + chain_exception grading, filing_versions
-- normalized_text_hash/normalizer_version) and II.2 (l2_revisions).
-- Additive only: existing columns are never dropped or narrowed.

-- 1. pipeline_runs (II.8). Doubles as the stage receipt: a run row is written
--    with status 'begun' BEFORE touching data and flipped to ok/failed/partial
--    only after its write batch commits; anything not 'ok' is a visible
--    receipt whose outputs are excluded from publish until resolved.
create table if not exists pipeline_runs (
  run_id uuid primary key default gen_random_uuid(),
  stage text not null
    constraint v5_pipeline_runs_stage_chk check (stage in
      ('fetch','normalize','locate','classify','extract','resolve','overlay_apply','publish')),
  -- deal_id is text WITHOUT an FK: fetch/normalize runs precede deal
  -- resolution, so a deals_local row may not exist yet (see report note).
  deal_id text,
  input_refs jsonb,                      -- upstream artifacts: filing_version_ids, upstream run_ids (runs form a DAG)
  code_version text,
  git_ref text,
  vocab_version_id uuid references vocab_versions(id),
  model_id text,                         -- extract runs only (generative stage, II.8 determinism boundary)
  prompt_hash text,
  started_at timestamptz default now(),
  finished_at timestamptz,
  status text not null default 'begun'
    constraint v5_pipeline_runs_status_chk check (status in ('begun','ok','failed','partial')),
  output_counts jsonb,
  consumed_paragraph_ids jsonb,          -- extract runs: "examined and empty" vs "never examined"
  notes text
);
create index if not exists v5_pipeline_runs_stage_deal_idx on pipeline_runs(stage, deal_id);
-- Stage-receipt lookup: open/failed/partial receipts (publish exclusion set).
create index if not exists v5_pipeline_runs_open_receipts_idx
  on pipeline_runs(stage, started_at) where status <> 'ok';

-- 2. releases (II.8): releases are rows, not stamps. deal_watermarks maps each
--    deal_id to the max l2_revisions.id included; as-of = revisions <= watermark.
create table if not exists releases (
  release_id uuid primary key default gen_random_uuid(),
  created_at timestamptz default now(),
  publish_run_ids uuid[] not null default '{}',
  vocab_version_id uuid references vocab_versions(id),
  extractor_versions text[] not null default '{}',
  deal_watermarks jsonb not null default '{}'
);

-- 3. l2_revisions (II.2, binding): append-only, uncapped, full-row content
--    history for every lineage-matched row. The live table holds latest state;
--    every row_version increment has exactly one explaining revision here
--    (invariant-tested). This single mechanism is the edit before/after log,
--    the run snapshot, and the as-of substrate for releases.
--    row_id is text (not uuid) because deals_local (overlayable display
--    fields) has a text primary key; uuid-keyed tables store the uuid as text.
create table if not exists l2_revisions (
  id bigint generated always as identity primary key,
  table_name text not null
    constraint v5_l2_revisions_table_chk check (table_name in
      ('actions','action_participants','positions','postures','action_links',
       'tracks','party_relationships','deals_local')),
  row_id text not null,
  row_version int not null
    constraint v5_l2_revisions_row_version_chk check (row_version >= 1),
  row jsonb not null,
  cause text not null
    constraint v5_l2_revisions_cause_chk check (cause in ('resolver','overlay','promotion')),
  cause_ref text,                        -- overlay_id when cause='overlay'; promotion ref when 'promotion'
  produced_by_run_id uuid not null references pipeline_runs(run_id),
  created_at timestamptz default now(),
  constraint v5_l2_revisions_version_uq unique (table_name, row_id, row_version)
);
create index if not exists v5_l2_revisions_row_idx on l2_revisions(table_name, row_id);
create index if not exists v5_l2_revisions_run_idx on l2_revisions(produced_by_run_id);

-- Append-only enforced IN-DATABASE (Fable review, minor adopted): the II.2
-- invariant ("append-only, uncapped") was previously convention-only. A BEFORE
-- UPDATE OR DELETE trigger raises, so no client — service-role included — can
-- rewrite or trim revision history. Corrections are new revisions, never edits.
create or replace function v5_l2_revisions_append_only() returns trigger
language plpgsql as $fn$
begin
  raise exception 'l2_revisions is append-only (II.2): % rejected — write a new revision instead', tg_op;
end;
$fn$;
drop trigger if exists v5_l2_revisions_append_only on l2_revisions;
create trigger v5_l2_revisions_append_only
  before update or delete on l2_revisions
  for each row execute function v5_l2_revisions_append_only();

-- 4. filing_versions: offsets anchor to hashed, versioned normalized text
--    (II.8). Nullable: legacy rows predate the normalizer hash; the walk-back
--    invariant grades them, re-normalization creates a NEW filing_version row.
alter table filing_versions add column if not exists normalized_text_hash text;
alter table filing_versions add column if not exists normalizer_version text;

-- 5. events (mentions): produced_by_run_id is a COLUMN, not prose (II.8
--    enumeration); chain_exception grades mentions whose run genuinely cannot
--    be reconstructed ('pre-ledger') — visible, tolerated, counted.
alter table events add column if not exists produced_by_run_id uuid references pipeline_runs(run_id);
alter table events add column if not exists chain_exception text;
create index if not exists v5_events_produced_by_run_idx on events(produced_by_run_id);

-- 6. Legacy-run backfill (II.8, binding): the 12-deal corpus predates this
--    ledger. Mint retroactive pipeline_runs rows (status='ok',
--    notes='backfilled-lineage') from ingest_log (fetch/normalize stages) and
--    from the events rows themselves (extract stage per filing_version x
--    _extractor_version — the extractor checkpoint identity persisted on each
--    mention), then link events.produced_by_run_id. Idempotent: guarded by the
--    backfilled-lineage marker; re-running inserts/updates nothing new.

-- 6a. fetch/normalize runs from ingest_log.
insert into pipeline_runs
  (stage, input_refs, code_version, started_at, finished_at, status, notes)
select
  case il.stage when 'fetch' then 'fetch' else 'normalize' end,
  jsonb_build_object(
    'ingest_log_id', il.id::text,
    'accession_number', il.accession_number,
    'filing_version_id', il.filing_version_id::text),
  'pre-ledger',
  il.created_at, il.created_at,
  'ok',
  'backfilled-lineage'
from ingest_log il
where il.status in ('ok', 'ok_no_background', 'unchanged')
  and not exists (
    select 1 from pipeline_runs pr
    where pr.notes = 'backfilled-lineage'
      and pr.stage = case il.stage when 'fetch' then 'fetch' else 'normalize' end
      and pr.input_refs->>'ingest_log_id' = il.id::text);

-- 6b. extract runs reconstructed from mentions (one per filing_version x
--     extractor version; started/finished bounds from the mention timestamps).
insert into pipeline_runs
  (stage, deal_id, input_refs, code_version, started_at, finished_at, status, notes)
select
  'extract', e.deal_id,
  jsonb_build_object('filing_version_id', e.filing_version_id::text),
  e._extractor_version,
  e.first_created, e.last_created,
  'ok',
  'backfilled-lineage'
from (
  select deal_id, filing_version_id, _extractor_version,
         min(created_at) as first_created, max(created_at) as last_created
  from events
  group by deal_id, filing_version_id, _extractor_version
) e
where not exists (
  select 1 from pipeline_runs pr
  where pr.notes = 'backfilled-lineage'
    and pr.stage = 'extract'
    and pr.input_refs->>'filing_version_id' = e.filing_version_id::text
    and pr.code_version = e._extractor_version);

-- 6c. link mentions to their reconstructed extract runs.
update events e
set produced_by_run_id = pr.run_id
from pipeline_runs pr
where e.produced_by_run_id is null
  and pr.notes = 'backfilled-lineage'
  and pr.stage = 'extract'
  and pr.input_refs->>'filing_version_id' = e.filing_version_id::text
  and pr.code_version = e._extractor_version;

-- 6d. grade anything still unlinked (should be none: _extractor_version and
--     filing_version_id are both not null) as a tolerated chain exception.
update events
set chain_exception = 'pre-ledger'
where produced_by_run_id is null
  and chain_exception is null;

-- RLS: house posture — enabled, no policies (service-role only). --------------
alter table pipeline_runs enable row level security;
alter table releases enable row level security;
alter table l2_revisions enable row level security;
