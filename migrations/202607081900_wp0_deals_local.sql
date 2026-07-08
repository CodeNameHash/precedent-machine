create table deals_local (
  deal_id text primary key,
  pm_last_synced_at timestamptz,
  pm_target text,
  pm_acquirer text,
  pm_sector text,
  pm_announce_date date,
  storylines_status text default 'pending',
  storylines_last_run_at timestamptz,
  created_at timestamptz default now()
);

create table pm_resolution_misses (
  id uuid primary key default gen_random_uuid(),
  target_hint text,
  cik text,
  announce_date_hint date,
  first_seen_at timestamptz default now(),
  last_retry_at timestamptz,
  resolved_deal_id text
);

create table deal_id_aliases (
  canonical_deal_id text not null,
  alias_deal_id text not null,
  source text default 'pm',
  resolved_at timestamptz default now(),
  primary key (alias_deal_id)
);

alter table deals_local enable row level security;
alter table pm_resolution_misses enable row level security;
alter table deal_id_aliases enable row level security;
