-- WP-V5-010 (step 5) migration 3/6 — Actions ledger.
-- Roadmap: REBUILD-ROADMAP.md II.2 (actions full column list incl. lineage_key
-- + row_version + produced_by_run_id; action_participants; action_links with
-- one-non-null-target matching link_types.target_kind; action_type_history;
-- open_world_candidates; positions/postures owned by actions).
-- Depends on: 202607241001 (registries), 202607241002 (pipeline_runs).
-- NOTE: actions.track_id and the action_links.to_track_id FK are added in
-- migration 4/6, where tracks is created (II.2 lists track_id on actions; the
-- packet's file split creates tracks after the ledger).

-- 0. Structural sentinel: unmappable extractions land as actions rows with
--    action_type='open_world' (II.2). Minted here — not part of the signed
--    vocabulary seeds — so the actions.action_type FK holds end-to-end.
insert into action_types
  (key, family, definition, directionality, display_label, status, added_in_version, evidence_note)
values
  ('open_world', null,
   'Structural sentinel (II.2 open-world): an extraction that maps to no signed action type; held for triage/promotion via open_world_candidates. Not part of the signed vocabulary.',
   null, 'Unclassified (open world)', 'active', 'v5-schema',
   'Minted by migration 202607241003, not by seed files.')
on conflict (key) do nothing;

-- 1. actions (II.2, the atomic unit). ----------------------------------------
create table if not exists actions (
  id uuid primary key default gen_random_uuid(),
  -- lineage matching (II.2, binding): hash of (filing_version_id, char_start,
  -- char_end, participant-set hash, emission ordinal); matched rows KEEP id.
  lineage_key text not null,
  deal_id text not null references deals_local(deal_id),
  -- track_id uuid added by 202607241004 (tracks created there)
  action_type text not null references action_types(key),
  occurred_on date,
  date_kind text not null default 'unresolved'
    constraint v5_actions_date_kind_chk
    check (date_kind in ('stated','contained','interval','unresolved')),
  date_lo date,
  date_hi date,
  date_method text,                      -- resolver method (carried from resolver v2 R1)
  date_anchor_action_id uuid references actions(id),
  -- attribute values: registry-governed data (Principle 7); validated against
  -- attribute_registry at write time by the resolver, not by DDL check lists.
  channel text,
  valence text,
  publicity text,
  conditioned_on text[],
  cause text,
  agreement_type text,
  document_stage text,
  -- F1 (Fable review fix pass): per-type registry-governed attributes that are
  -- not first-class columns, as a jsonb map validated at WRITE TIME against
  -- attribute_dimensions.applies_to + attribute_registry (Principle 7 — never
  -- a DDL check list). Keys: context, revision, solicited, first_contact,
  -- check_type, scope, disposition, outcome, terms_indicated, catalyst_kind.
  -- e.g. ioi_submitted → {"context": "topping", "revision": "revised"}.
  attrs jsonb not null default '{}',
  -- provenance quintuple (Principle 1)
  filing_version_id uuid not null references filing_versions(id),
  char_start int not null,
  char_end int not null,
  context_start int,
  context_end int,
  verbatim_span text not null,
  confidence numeric,
  guard_passed boolean not null default false,
  unverified_reason text,
  extractor_version text not null,
  superseded_by_id uuid references actions(id),
  superseded_at timestamptz,
  superseded_reason text,
  source_mention_ids uuid[],             -- events.id values (array; no FK on elements)
  row_version int not null default 1
    constraint v5_actions_row_version_chk check (row_version >= 1),
  produced_by_run_id uuid references pipeline_runs(run_id),
  created_at timestamptz default now(),
  constraint v5_actions_span_chk check (char_start >= 0 and char_end > char_start),
  constraint v5_actions_context_chk check (
    (context_start is null and context_end is null)
    or (context_start is not null and context_end is not null
        and context_start <= char_start and context_end >= char_end)),
  constraint v5_actions_date_interval_chk
    check (date_lo is null or date_hi is null or date_lo <= date_hi),
  -- guard flag-never-drop (house pattern from events): a failed guard must say why
  constraint v5_actions_unverified_reason_chk
    check (guard_passed or unverified_reason is not null)
);
create index if not exists v5_actions_deal_idx on actions(deal_id, occurred_on);
create index if not exists v5_actions_type_idx on actions(action_type);
create index if not exists v5_actions_fv_idx on actions(filing_version_id);
create index if not exists v5_actions_current_idx
  on actions(deal_id) where superseded_by_id is null and superseded_at is null;
-- one current row per lineage key (supersede-never-delete keeps history rows)
create unique index if not exists v5_actions_lineage_current_uq
  on actions(lineage_key) where superseded_by_id is null and superseded_at is null;

-- 2. action_participants (II.2): cardinality > 1 = aggregate actors
--    ("19 of the 44 contacted parties"); cohort members resolvable later
--    without changing action identity. party substrate = actors (II.5:
--    parties/aliases carried from actor resolution unchanged).
create table if not exists action_participants (
  id uuid primary key default gen_random_uuid(),
  action_id uuid not null references actions(id) on delete cascade,
  party_id uuid not null references actors(id),
  role text not null
    constraint v5_action_participants_role_chk
    check (role in ('actor','counterparty','on_behalf_of','subject','present')),
  side text,                             -- e.g. 'target'|'bidder'; free text, resolver-stamped
  cardinality int not null default 1
    constraint v5_action_participants_cardinality_chk check (cardinality >= 1),
  cohort_note text,
  created_at timestamptz default now()
);
create index if not exists v5_action_participants_action_idx on action_participants(action_id);
create index if not exists v5_action_participants_party_idx on action_participants(party_id, role);

-- 3. action_links (II.2): exactly one non-null target matching
--    link_types.target_kind. target_kind is denormalized onto the row via a
--    composite FK to link_types(key, target_kind) so the agreement can be
--    enforced in a plain check. target_kind='process' carries NO target id —
--    II.2's shape has no to_process column; the process is the deal's own,
--    implicit from from_action_id (drafting resolution, see report).
--    Under the II.2 lineage contract (R3 closure): lineage_key + row_version +
--    supersede columns like the other lineage tables.
create table if not exists action_links (
  id uuid primary key default gen_random_uuid(),
  from_action_id uuid not null references actions(id),
  link_type text not null references link_types(key),
  target_kind text not null,
  to_action_id uuid references actions(id),
  -- to_track_id FK added by 202607241004 (tracks created there)
  to_track_id uuid,
  to_agreement_id uuid references agreements(id),
  evidence_action_id uuid references actions(id),
  confidence numeric,
  lineage_key text,
  row_version int not null default 1
    constraint v5_action_links_row_version_chk check (row_version >= 1),
  superseded_by_id uuid references action_links(id),
  superseded_at timestamptz,
  produced_by_run_id uuid references pipeline_runs(run_id),
  created_at timestamptz default now(),
  constraint v5_action_links_type_kind_fk
    foreign key (link_type, target_kind) references link_types(key, target_kind),
  constraint v5_action_links_one_target_chk check (
    (target_kind = 'action'    and to_action_id is not null and to_track_id is null     and to_agreement_id is null)
    or (target_kind = 'track'     and to_track_id is not null  and to_action_id is null    and to_agreement_id is null)
    or (target_kind = 'agreement' and to_agreement_id is not null and to_action_id is null and to_track_id is null)
    or (target_kind = 'process'   and to_action_id is null     and to_track_id is null     and to_agreement_id is null))
);
create index if not exists v5_action_links_from_idx on action_links(from_action_id, link_type);
create index if not exists v5_action_links_to_action_idx on action_links(to_action_id);
create unique index if not exists v5_action_links_lineage_current_uq
  on action_links(lineage_key)
  where lineage_key is not null and superseded_by_id is null and superseded_at is null;

-- 4. action_type_history (II.2): promotions relabel stored evidence, never
--    naked mutation; releases pin vocab versions, history makes any release
--    reproducible as-of.
create table if not exists action_type_history (
  id uuid primary key default gen_random_uuid(),
  action_id uuid not null references actions(id),
  from_type text references action_types(key),
  to_type text not null references action_types(key),
  vocab_version_id uuid references vocab_versions(id),
  changed_by text,
  changed_at timestamptz default now()
);
create index if not exists v5_action_type_history_action_idx on action_type_history(action_id);

-- 5. open_world_candidates (II.2): triage surface for open-world actions.
create table if not exists open_world_candidates (
  action_id uuid primary key references actions(id),
  proposed_label text,
  proposed_family text
    constraint v5_open_world_candidates_family_chk
    check (proposed_family is null or proposed_family in
      ('F1','F2','F3','F4','F5','F6','F7','F8','F9','F10','F11','F12','F13','F14','F15','F16')),
  cluster_id text,                       -- phrase cluster id (span_hash of medoid)
  triage text not null default 'queued'
    constraint v5_open_world_candidates_triage_chk
    check (triage in ('queued','parked','promoted','rejected')),
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz default now()
);
create index if not exists v5_open_world_candidates_triage_idx on open_world_candidates(triage);

-- 6. Actions OWN positions and postures (II.2): nullable FK — legacy rows
--    predate the ledger and attach during corpus mapping (step 6). Lineage
--    contract columns (lineage_key, row_version) added so l2_revisions'
--    every-increment-explained invariant covers both ledgers. Additive only.
alter table positions add column if not exists action_id uuid references actions(id);
alter table positions add column if not exists produced_by_run_id uuid references pipeline_runs(run_id);
alter table positions add column if not exists lineage_key text;
alter table positions add column if not exists row_version int not null default 1;
-- F2 (Fable review fix pass): how the stating party holds the term at that
-- moment. Nullable; validated at WRITE TIME against the attribute registry
-- dimension 'position_stance' (db/seeds/vocab/attributes.json), values
-- proposed|countered|rejected|granted|withdrawn — registry rows with
-- display_labels, never a DDL check list (Principle 7).
alter table positions add column if not exists stance text;
-- F3 (Fable review fix pass): structured sub-values of the position, validated
-- at write time against attribute_registry.value_schema for the position's
-- term_key (amendments §H: positions store values against their term's typed
-- schema; extraction prompts and IR dotted paths consume the same field names).
alter table positions add column if not exists value_struct jsonb;
-- F4 (Fable review fix pass): drop the v2 positions channel CHECK. The v2
-- migration (202607101400_v2_positions.sql) declared it as an unnamed inline
-- column check, which Postgres auto-names positions_channel_check. Channel
-- validity moves to write-time validation against the 'channel' registry
-- dimension (Principle 7: vocabularies are rows, not DDL enums/checks) — the
-- v1.1 seed splits 'filing' into sec_filing/regulatory_submission, which the
-- frozen v2 check list would reject. Down file restores the v2 list verbatim.
alter table positions drop constraint if exists positions_channel_check;
create index if not exists v5_positions_action_idx on positions(action_id);

alter table postures add column if not exists action_id uuid references actions(id);
alter table postures add column if not exists produced_by_run_id uuid references pipeline_runs(run_id);
alter table postures add column if not exists lineage_key text;
alter table postures add column if not exists row_version int not null default 1;
create index if not exists v5_postures_action_idx on postures(action_id);

-- RLS: house posture — enabled, no policies (service-role only). --------------
alter table actions enable row level security;
alter table action_participants enable row level security;
alter table action_links enable row level security;
alter table action_type_history enable row level security;
alter table open_world_candidates enable row level security;
