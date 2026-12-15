-- WP-V5-010 (step 5) migration 4/6 — Tracks & phases.
-- Roadmap: REBUILD-ROADMAP.md II.4 (tracks with parent_track_id/is_cohort/
-- cardinality + cohort split rule; track_phases with the 13-phase set, round,
-- lo/hi boundary pairs, certainty; deal_phases thin overlay).
-- Depends on: 202607241003 (actions). Completes deferred FKs:
-- actions.track_id and action_links.to_track_id.

-- 1. tracks (II.4): one per (deal x counterparty); cohort tracks first-class;
--    cohort split spawns a child track (cardinality set, parent_track_id set,
--    linked part_of). Under the II.2 lineage contract.
create table if not exists tracks (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null references deals_local(deal_id),
  counterparty_party_id uuid references actors(id),   -- null for cohort/unnamed tracks
  is_cohort boolean not null default false,
  cardinality int
    constraint v5_tracks_cardinality_chk check (cardinality is null or cardinality >= 1),
  parent_track_id uuid references tracks(id),
  label text,
  lineage_key text,
  row_version int not null default 1
    constraint v5_tracks_row_version_chk check (row_version >= 1),
  superseded_by_id uuid references tracks(id),
  superseded_at timestamptz,
  produced_by_run_id uuid references pipeline_runs(run_id),
  created_at timestamptz default now()
);
create index if not exists v5_tracks_deal_idx on tracks(deal_id);
create index if not exists v5_tracks_parent_idx on tracks(parent_track_id);
create unique index if not exists v5_tracks_lineage_current_uq
  on tracks(lineage_key)
  where lineage_key is not null and superseded_by_id is null and superseded_at is null;

-- 2. track_phases (II.4): boundaries carry date RANGES, not points; sequence
--    queries evaluate three-valued over [lo,hi] intervals (III.0). No go-shop
--    phase states in v1 (zero corpus instances).
create table if not exists track_phases (
  id uuid primary key default gen_random_uuid(),
  track_id uuid not null references tracks(id),
  phase text not null
    constraint v5_track_phases_phase_chk check (phase in
      ('pre_contact','contacted','nda_diligence','bidding','negotiating_documents',
       'exclusive','dormant','withdrawn','declined','signed','topping_period',
       'amended','terminated')),
  round int
    constraint v5_track_phases_round_chk check (round is null or round >= 1),
  start_action_id uuid references actions(id),
  end_action_id uuid references actions(id),      -- null = open-ended
  start_lo date,
  start_hi date,
  end_lo date,
  end_hi date,
  certainty text not null default 'open'
    constraint v5_track_phases_certainty_chk check (certainty in ('firm','fuzzy','open')),
  produced_by_run_id uuid references pipeline_runs(run_id),
  created_at timestamptz default now(),
  -- date sanity (step-8 ⊕ invariant seeds): no inverted intervals
  constraint v5_track_phases_start_bounds_chk
    check (start_lo is null or start_hi is null or start_lo <= start_hi),
  constraint v5_track_phases_end_bounds_chk
    check (end_lo is null or end_hi is null or end_lo <= end_hi),
  constraint v5_track_phases_order_chk
    check (start_lo is null or end_hi is null or start_lo <= end_hi)
);
create index if not exists v5_track_phases_track_idx on track_phases(track_id, phase);

-- 3. deal_phases (II.4): thin deal-level overlay derived from tracks. The
--    spec's ellipsis is resolved as the same boundary shape as track_phases
--    (lo/hi pairs + certainty) — the conservative mirror (see report).
create table if not exists deal_phases (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null references deals_local(deal_id),
  phase text not null
    constraint v5_deal_phases_phase_chk check (phase in
      ('quiet_exploration','announced_process','paused','concluded_standalone',
       'signed','contested_post_signing')),
  start_action_id uuid references actions(id),
  end_action_id uuid references actions(id),
  start_lo date,
  start_hi date,
  end_lo date,
  end_hi date,
  certainty text not null default 'open'
    constraint v5_deal_phases_certainty_chk check (certainty in ('firm','fuzzy','open')),
  produced_by_run_id uuid references pipeline_runs(run_id),
  created_at timestamptz default now(),
  constraint v5_deal_phases_start_bounds_chk
    check (start_lo is null or start_hi is null or start_lo <= start_hi),
  constraint v5_deal_phases_end_bounds_chk
    check (end_lo is null or end_hi is null or end_lo <= end_hi),
  constraint v5_deal_phases_order_chk
    check (start_lo is null or end_hi is null or start_lo <= end_hi)
);
create index if not exists v5_deal_phases_deal_idx on deal_phases(deal_id, phase);

-- 4. Deferred FKs from migration 3/6 (tracks now exists).
alter table actions add column if not exists track_id uuid references tracks(id);
create index if not exists v5_actions_track_idx on actions(track_id);

do $$ begin
  alter table action_links add constraint v5_action_links_to_track_fk
    foreign key (to_track_id) references tracks(id);
exception when duplicate_object then null;
end $$;

-- RLS: house posture — enabled, no policies (service-role only). --------------
alter table tracks enable row level security;
alter table track_phases enable row level security;
alter table deal_phases enable row level security;
