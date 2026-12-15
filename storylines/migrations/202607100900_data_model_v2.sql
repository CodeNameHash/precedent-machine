-- Data Model v2, phase M1 (docs/architecture/DATA-MODEL-V2.md §4.1, §7).
-- L2 "resolved graph" tables: occurrences, date_resolutions, event_references,
-- agreements, agreement_versions, bid_terms, term_positions, interests,
-- holdings — derived from L1 mentions, versioned by _resolver_version,
-- re-runnable (invariant §5.1: regenerable from L1 alone).
--
-- Practical adjustments vs the doc's DDL sketch (each noted in the M2 PR):
--   1. `superseded_at` added to every L2 table (doc sketches it only on
--      occurrences). §4.2 requires version bumps to supersede prior L2 rows
--      mirroring the WP7 contract, which never deletes; a bare timestamp per
--      table is the minimum that makes that possible.
--   2. event_references gets a surrogate PK + unique (mention_id,
--      _resolver_version). The doc's `mention_id` PK would make it impossible
--      to keep a superseded reference row AND insert the new version's row
--      for the same mention.
--   3. agreement_versions.version_kind allows 'unknown': R3 classifies from
--      span language; when no cue is present and LLM assist is off or
--      low-confidence, the row is flagged for review rather than guessed
--      (§5.6) — a hard 4-value check would force a guess.
--   4. date_kind checks are repeated on bid_terms / term_positions /
--      agreement_versions (doc leaves them untyped there).
--   5. resolver_flags table added: the §5.6 review queue ("unresolved dates,
--      retrospective_unmatched, resolver low-confidence") needs a queryable
--      product surface; occurrences.date_kind='unresolved' covers only the
--      first of the three.

-- Taxonomy amendment (user review 2026-07-09): exclusivity extensions are a
-- distinct process state from grant/termination and feed the exclusivity
-- agreement lineage (R3).
alter type event_type add value if not exists 'exclusivity_extended' after 'exclusivity_granted';

-- events.mention_kind backfill column (M1). L1 rows are reinterpreted as
-- mentions; R2 stamps reference kinds. Default 'narration' (§7 M1).
alter table events add column if not exists mention_kind text not null default 'narration';
alter table events drop constraint if exists events_mention_kind_valid;
alter table events add constraint events_mention_kind_valid
  check (mention_kind in ('narration', 'recap', 'pluperfect_backstory', 'cross_reference', 'duplicate'));

-- One row per real-world happening. Merges duplicate/retrospective mentions.
create table if not exists occurrences (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null,
  event_type event_type not null,
  primary_mention_id uuid not null references events(id),  -- earliest full narration
  date_kind text not null check (date_kind in ('stated', 'contained', 'interval', 'unresolved')),
  date_start date,
  date_end date,                          -- equal when exact; interval bounds otherwise
  _resolver_version text not null,
  superseded_by_id uuid references occurrences(id),
  superseded_at timestamptz,
  created_at timestamptz default now()
);
create index if not exists occurrences_deal_id_idx on occurrences(deal_id);
create index if not exists occurrences_deal_date_idx on occurrences(deal_id, date_start);
create index if not exists occurrences_current_idx on occurrences(deal_id) where superseded_at is null;

-- Why we believe the date. One row per occurrence (none when unresolved); auditable.
create table if not exists date_resolutions (
  occurrence_id uuid primary key references occurrences(id) on delete cascade,
  method text not null check (method in
    ('stated_in_span', 'contained_in_dated_occasion', 'narrative_interval', 'stated_retrospectively')),
  anchor_before_mention_id uuid references events(id),  -- interval bounds / occasion anchor
  anchor_after_mention_id uuid references events(id),
  note text
);

-- Non-primary narrations of an occurrence (board-minutes recaps etc.)
create table if not exists event_references (
  id uuid primary key default gen_random_uuid(),
  mention_id uuid not null references events(id),
  occurrence_id uuid not null references occurrences(id) on delete cascade,
  reference_kind text not null check (reference_kind in
    ('recap', 'pluperfect_backstory', 'cross_reference', 'duplicate')),
  matched_by text not null check (matched_by in ('deterministic', 'assisted+verified')),
  _resolver_version text not null,
  superseded_at timestamptz,
  created_at timestamptz default now(),
  unique (mention_id, _resolver_version)
);
create index if not exists event_references_occurrence_idx on event_references(occurrence_id);

-- Agreement lineages (D3)
create table if not exists agreements (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null,
  agreement_type text not null check (agreement_type in
    ('merger_agreement', 'nda', 'exclusivity', 'process_letter', 'disclosure_letter',
     'voting_support', 'financing_commitment', 'cvr_agreement', 'other')),
  counterparty_actor_id uuid references actors(id),   -- the bidder thread it belongs to
  _resolver_version text not null,
  superseded_at timestamptz,
  created_at timestamptz default now()
);
create index if not exists agreements_deal_id_idx on agreements(deal_id);

create table if not exists agreement_versions (
  id uuid primary key default gen_random_uuid(),
  agreement_id uuid not null references agreements(id) on delete cascade,
  version_kind text not null check (version_kind in
    ('initial_draft', 'markup', 'revised_draft', 'execution', 'unknown')),
  version_seq int not null,
  occurred_on date,
  date_kind text not null check (date_kind in ('stated', 'contained', 'interval', 'unresolved')),
  sent_by_actor_id uuid references actors(id),
  received_by_actor_id uuid references actors(id),
  source_mention_id uuid not null references events(id),
  created_at timestamptz default now(),
  unique (agreement_id, version_seq)
);

-- Structured consideration per bid (D4). Parsed from price_note + span, re-guarded.
create table if not exists bid_terms (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null,
  mention_id uuid not null references events(id),
  bidder_actor_id uuid not null references actors(id),
  proposed_on date,
  date_kind text not null check (date_kind in ('stated', 'contained', 'interval', 'unresolved')),
  cash_per_share numeric,
  stock_ratio numeric,
  cvr_max_per_share numeric,
  cvr_trigger text,
  headline_total_per_share numeric,        -- "up to $90.00" style quotes
  total_value_usd numeric,                 -- aggregate quotes ("up to $10.5 billion")
  is_indicative boolean not null default false,   -- non-specific "would consider more"
  implied_value_incl_cvr numeric,          -- only when the filing states it
  _resolver_version text not null,
  superseded_at timestamptz,
  created_at timestamptz default now()
);
create index if not exists bid_terms_deal_id_idx on bid_terms(deal_id);

-- Negotiation positions per term per counterparty thread (D8).
-- Created in M1 per §4.1; no §4.2 resolver populates it yet (post-M2 pass).
create table if not exists term_positions (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null,
  counterparty_actor_id uuid references actors(id),  -- null = target-internal / market-wide
  term_key text not null,
  value_text text not null,
  value_numeric numeric,
  value_unit text,
  proposed_by_actor_id uuid references actors(id),   -- WHO took this position (D8)
  stated_on date,
  date_kind text not null check (date_kind in ('stated', 'contained', 'interval', 'unresolved')),
  agreement_version_id uuid references agreement_versions(id),
  source_mention_id uuid not null references events(id),
  is_final boolean not null default false,
  _resolver_version text not null,
  superseded_at timestamptz,
  created_at timestamptz default now()
);
create index if not exists term_positions_deal_id_idx on term_positions(deal_id);
create index if not exists term_positions_thread_idx
  on term_positions(deal_id, counterparty_actor_id, term_key);

-- Semantic conflicts model (D5): divided-loyalty facts only (§5.4).
create table if not exists interests (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null,
  holder_actor_id uuid not null references actors(id),      -- person/advisor with the interest
  interest_kind text not null check (interest_kind in
    ('advisor_prior_engagement', 'advisor_concurrent_engagement', 'advisor_ownership',
     'lender_overlap', 'director_ownership', 'director_board_seat', 'family_relationship',
     'management_coc_benefits', 'rollover', 'retention')),
  counterparty_actor_id uuid references actors(id),
  status text not null check (status in ('disclosed', 'cleared', 'waived', 'recused', 'unresolved')),
  amount_usd numeric,
  description text,
  source_mention_ids uuid[] not null,
  _resolver_version text not null,
  superseded_at timestamptz,
  created_at timestamptz default now()
);
create index if not exists interests_deal_id_idx on interests(deal_id);

-- Significant shareholders (D7)
create table if not exists holdings (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null,
  holder_actor_id uuid not null references actors(id),
  subject_actor_id uuid not null references actors(id),     -- whose shares
  stake_pct numeric,
  stake_text text,
  holder_kind text check (holder_kind in ('institutional', 'founder', 'activist', 'sponsor', 'insider', 'other')),
  source_mention_ids uuid[] not null,
  _resolver_version text not null,
  superseded_at timestamptz,
  created_at timestamptz default now()
);
create index if not exists holdings_deal_id_idx on holdings(deal_id);

-- Review queue surface (§5.6): unresolved dates live on occurrences;
-- everything else the resolvers refuse to guess lands here.
create table if not exists resolver_flags (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null,
  flag text not null,                     -- 'retrospective_unmatched'|'ambiguous_reference'|
                                          -- 'unclassified_version_kind'|'bid_missing_bidder'|
                                          -- 'holding_missing_subject'|'interest_missing_holder'|...
  occurrence_id uuid references occurrences(id) on delete cascade,
  mention_id uuid references events(id),
  note text,
  _resolver_version text not null,
  superseded_at timestamptz,
  created_at timestamptz default now()
);
create index if not exists resolver_flags_deal_id_idx on resolver_flags(deal_id);

-- RLS: same posture as WP0/WP1 — enabled, no policies (service-role only).
alter table occurrences enable row level security;
alter table date_resolutions enable row level security;
alter table event_references enable row level security;
alter table agreements enable row level security;
alter table agreement_versions enable row level security;
alter table bid_terms enable row level security;
alter table term_positions enable row level security;
alter table interests enable row level security;
alter table holdings enable row level security;
alter table resolver_flags enable row level security;
