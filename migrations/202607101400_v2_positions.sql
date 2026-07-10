-- Data Model v2, positions + posturing layer (DATA-MODEL-V2.md §9 addenda).
-- Approved unified model: a "positions" ledger replaces bid_terms +
-- term_positions (any stated position on any term, by any party, via any
-- channel, grouped into proposal bundles); a "postures" ledger captures
-- negotiating moves (threats, ultimatums, best-and-final claims, leverage).
--
-- Storage split follows the L1/L2 discipline everywhere else in the model:
--   L1  extractor v0.4.0 stages guarded positions[]/postures[] payloads on
--       the mention row (events.positions_payload / postures_payload, JSONB;
--       every value verbatim-checked against the span before storage);
--   L2  the R4 resolver materializes `positions` / `postures` rows from the
--       payloads with resolved dates, occurrence links, proposal grouping,
--       and _resolver_version supersede semantics (regenerable from L1 alone,
--       invariant §5.1).

-- 1. Documentation re-typing (§9): generic verbs x agreement_type. Old
--    document event types are KEPT for back-compat; resolvers map both.
alter type event_type add value if not exists 'draft_shared' after 'agreement_signed';
alter type event_type add value if not exists 'comments_shared' after 'draft_shared';
alter type event_type add value if not exists 'document_agreed' after 'comments_shared';

-- 2. General-practice narration is off-timeline but queryable (§9 escalation
--    tier 1): mention_kind gains 'background_statement'.
alter table events drop constraint if exists events_mention_kind_valid;
alter table events add constraint events_mention_kind_valid
  check (mention_kind in ('narration', 'recap', 'pluperfect_backstory', 'cross_reference',
                          'duplicate', 'background_statement'));

-- 3. Channel (§9): only when the filing states it; null otherwise.
alter table events add column if not exists channel text;
alter table events drop constraint if exists events_channel_valid;
alter table events add constraint events_channel_valid
  check (channel is null or channel in
    ('call', 'email', 'letter', 'meeting', 'videoconference', 'filing', 'press_release'));
alter table occurrences add column if not exists channel text;
alter table occurrences drop constraint if exists occurrences_channel_valid;
alter table occurrences add constraint occurrences_channel_valid
  check (channel is null or channel in
    ('call', 'email', 'letter', 'meeting', 'videoconference', 'filing', 'press_release'));

-- 4. Participant direction (§9): who initiated vs received vs was present.
alter table event_actors add column if not exists direction text;
alter table event_actors drop constraint if exists event_actors_direction_valid;
alter table event_actors add constraint event_actors_direction_valid
  check (direction is null or direction in ('initiator', 'recipient', 'both', 'present'));

-- 5. L1 staging payloads (guarded at extraction; see lib/extract/parse.js).
alter table events add column if not exists positions_payload jsonb;
alter table events add column if not exists postures_payload jsonb;

-- 6. Recaps as analysis objects (§9): where the retelling happened.
alter table event_references add column if not exists recapped_in_occurrence_id
  uuid references occurrences(id);

-- 7. Positions ledger (unified model; replaces bid_terms + term_positions).
create table if not exists positions (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null,
  mention_id uuid not null references events(id),
  occurrence_id uuid references occurrences(id),      -- nullable: position may outlive occurrence resolution
  counterparty_actor_id uuid references actors(id),   -- negotiation thread; null = target-internal / market-wide
  term_key text not null,                             -- registry key or 'other'
  proposed_label text,                                -- escape valve: set when term_key='other'
  value_text text not null,                           -- verbatim-grounded statement of the position
  value_numeric numeric,
  value_unit text,                                    -- 'usd' | 'usd_per_share' | 'pct' | 'days' | 'ratio' | ...
  proposed_by_actor_id uuid references actors(id),
  directed_at_actor_id uuid references actors(id),
  channel text check (channel is null or channel in
    ('call', 'email', 'letter', 'meeting', 'videoconference', 'filing', 'press_release')),
  proposal_group_id uuid,                             -- bundles positions stated as one proposal ("bids")
  stated_on date,
  date_kind text not null check (date_kind in ('stated', 'contained', 'interval', 'unresolved')),
  is_final boolean not null default false,
  _resolver_version text not null,
  superseded_at timestamptz,
  created_at timestamptz default now(),
  constraint positions_other_needs_label check (term_key <> 'other' or proposed_label is not null)
);
create index if not exists positions_deal_id_idx on positions(deal_id);
create index if not exists positions_thread_idx on positions(deal_id, counterparty_actor_id, term_key);
create index if not exists positions_group_idx on positions(proposal_group_id);

-- 8. Postures ledger.
create table if not exists postures (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null,
  mention_id uuid not null references events(id),
  occurrence_id uuid references occurrences(id),
  actor_id uuid references actors(id),                -- who postured
  directed_at_actor_id uuid references actors(id),
  posture_type text not null,                         -- registry key or 'other'
  proposed_label text,                                -- escape valve: set when posture_type='other'
  description text,                                   -- verbatim-grounded statement of the move
  channel text check (channel is null or channel in
    ('call', 'email', 'letter', 'meeting', 'videoconference', 'filing', 'press_release')),
  stated_on date,
  date_kind text not null check (date_kind in ('stated', 'contained', 'interval', 'unresolved')),
  _resolver_version text not null,
  superseded_at timestamptz,
  created_at timestamptz default now(),
  constraint postures_other_needs_label check (posture_type <> 'other' or proposed_label is not null)
);
create index if not exists postures_deal_id_idx on postures(deal_id);
create index if not exists postures_type_idx on postures(deal_id, posture_type);

alter table positions enable row level security;
alter table postures enable row level security;

-- 9. Drop the never-populated §4.1 sketch tables the unified model replaces
--    (verified 0 rows in the live corpus before this migration; the M1 PR
--    noted no resolver populated them).
drop table if exists term_positions;
drop table if exists bid_terms;
