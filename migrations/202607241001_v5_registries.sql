-- WP-V5-010 (step 5) migration 1/6 — Registries.
-- Roadmap: REBUILD-ROADMAP.md II.1 (action_types, attribute_registry, link_types,
-- concepts + concept_versions, vocab_versions), II.9 (stat_registry + stat_families),
-- taxonomy-v1.1-amendments.md §C item 21 (display_label on every registry) and
-- §H (per-term-key value_schema jsonb on attribute_registry).
-- Vocabulary sets live as ROWS (Principle 7: no Postgres enums for vocabularies);
-- check constraints below guard structural/status fields only.
-- Additive only. Seeds load via scripts/load-vocab-seeds.js (never from DDL).

-- 1. vocab_versions — every registry change is stamped (II.1). ----------------
-- `kind` is deliberately unconstrained text: II.1 enumerates no closed set and
-- new registry kinds must be insertable without DDL.
create table if not exists vocab_versions (
  id uuid primary key default gen_random_uuid(),
  kind text not null,                    -- 'action_types'|'attributes'|'link_types'|'boundary_rules'|'concepts'|'stat_registry'|...
  label text,                            -- human version label, e.g. 'v1.1'
  content_hash text,                     -- sha256 of the seed payload (loader idempotency)
  notes text,
  created_at timestamptz default now()
);
-- One stamp per (kind, content): re-loading identical seeds mints no new version.
create unique index if not exists v5_vocab_versions_kind_hash_uq
  on vocab_versions(kind, content_hash) where content_hash is not null;

-- 2. action_types (II.1; seeded from db/seeds/vocab/action_types.json). -------
-- family is nullable ONLY for the structural 'open_world' sentinel minted in
-- migration 3/6 (II.2 open-world rows FK here); every seeded key carries F1–F16.
create table if not exists action_types (
  key text primary key,
  family text
    constraint v5_action_types_family_chk check (family is null or family in
      ('F1','F2','F3','F4','F5','F6','F7','F8','F9','F10','F11','F12','F13','F14','F15','F16')),
  family_name text,                      -- display name of the family (from seeds)
  definition text not null,
  directionality text
    constraint v5_action_types_directionality_chk
    check (directionality is null or directionality in ('B','I','M','T','A')),
  display_label text,                    -- amendments §C item 21
  status text not null default 'proposed'
    constraint v5_action_types_status_chk check (status in ('active','proposed','retired')),
  pending_owner boolean not null default false,  -- §G open items awaiting Ben
  added_in_version text,
  evidence_note text,
  created_at timestamptz default now()
);

-- 3. link_types (II.1: 13 seeded keys; target_kind consumed by the action_links
--    composite FK + one-non-null-target check in migration 3/6). --------------
create table if not exists link_types (
  key text primary key,
  definition text not null,
  target_kind text not null
    constraint v5_link_types_target_kind_chk
    check (target_kind in ('action','track','agreement','process')),
  display_label text,
  status text not null default 'active'
    constraint v5_link_types_status_chk check (status in ('active','proposed','retired')),
  recall_class text not null default 'unmeasured'
    constraint v5_link_types_recall_class_chk check (recall_class in ('measured','unmeasured')),
  created_at timestamptz default now(),
  -- composite key so action_links can FK (link_type, target_kind) and enforce
  -- target agreement in a plain check constraint (II.2).
  constraint v5_link_types_key_target_uq unique (key, target_kind)
);

-- 4. attribute_registry (II.1) split as dimension header + per-key rows so the
--    seed shape (db/seeds/vocab/attributes.json: dimension-level definition +
--    per-value display_label) loads without invention. -----------------------
create table if not exists attribute_dimensions (
  dimension text primary key,
  definition text not null,
  status text not null default 'active'
    constraint v5_attribute_dimensions_status_chk check (status in ('active','proposed','retired')),
  pending_owner boolean not null default false,
  applies_to text[],                     -- per-type attributes (amendments §B); null = general
  created_at timestamptz default now()
);

create table if not exists attribute_registry (
  dimension text not null references attribute_dimensions(dimension),
  key text not null,
  display_label text,                    -- amendments §C item 21
  definition text,                       -- per-key definition when one exists; dimension-level otherwise
  status text not null default 'active'
    constraint v5_attribute_registry_status_chk check (status in ('active','proposed','retired')),
  -- amendments §H (binding for the term registry): per term_key a typed schema
  -- of sub-values — closed taxonomy of what can be included + field types
  -- (e.g. termination_fee → {amount, unit ($ | % of equity), trigger, tail,
  -- payer}). Positions store values against this schema; extraction prompts
  -- and IR dotted paths consume the same field names. Nullable: only term
  -- keys carry one; drafts for the top ~15 keys go to Ben with the concepts seed.
  value_schema jsonb,
  created_at timestamptz default now(),
  constraint v5_attribute_registry_pk primary key (dimension, key)
);

-- 5. boundary_rules (taxonomy §5 as revised by amendments §D; seeded from
--    db/seeds/vocab/boundary_rules.json — a registry table so the signed rules
--    are queryable data, not documentation). ---------------------------------
create table if not exists boundary_rules (
  rule_id text primary key,
  adjacent_keys text[] not null,         -- action_types keys the rule separates
  rule_text text not null,
  corpus_quote text,                     -- null where sources give no verbatim quote
  status text not null default 'active'
    constraint v5_boundary_rules_status_chk check (status in ('active','proposed','retired')),
  created_at timestamptz default now()
);

-- 6. concepts + concept_versions (II.1). Predicates are Query IR (III.0),
--    validated before sign-off; text_signature is used ONLY for coverage
--    counting, never for answering. db/seeds/vocab/concepts.json EXISTS and
--    seeds this table as status='proposed' (via scripts/gen-vocab-seed-sql.js
--    / load-vocab-seeds.js); activation to 'active' with approved_by/
--    approved_at is a later owner step after concept review. ----------------
create table if not exists concepts (
  key text primary key,
  label text not null,
  definition text,
  compiled_predicate jsonb,              -- Query IR (lib/query-ir schema)
  text_signature text[],                 -- coverage-counting terms/phrases only
  version int not null default 1
    constraint v5_concepts_version_chk check (version >= 1),
  status text not null default 'proposed'
    constraint v5_concepts_status_chk check (status in ('active','proposed','retired')),
  approved_by text,
  approved_at timestamptz,
  created_at timestamptz default now()
);

create table if not exists concept_versions (
  concept_key text not null references concepts(key),
  version int not null,
  label text,
  definition text,
  compiled_predicate jsonb,
  text_signature text[],
  status text,
  approved_by text,
  approved_at timestamptz,
  recorded_at timestamptz default now(),
  constraint v5_concept_versions_pk primary key (concept_key, version)
);

-- 7. stat_registry (II.9): every stat is a signed spec; agg_stats.stat_key and
--    comparability.stat_family FK here — no free-text stat identities.
--    stat_families exists so comparability's per-family rows have a real FK
--    (stat_registry's pk is stat_key; family needs its own keyed registry).
create table if not exists stat_families (
  key text primary key,
  definition text,
  created_at timestamptz default now()
);

create table if not exists stat_registry (
  stat_key text primary key,
  stat_family text not null references stat_families(key),
  -- DS-native rule vocabulary (II.9): all_deals | outcome_present(...) |
  -- action_family_present(F1..F16) | dates_resolved(a,b) | track_count_known.
  -- Stored as text expressions in that vocabulary; the 013c builder implements
  -- them, it does not improvise.
  eligibility_rule text not null,
  applicability_rule text,
  examined_rule text,
  denominator_semantics text not null
    constraint v5_stat_registry_denominator_chk
    check (denominator_semantics in ('prevalence','distribution','median')),
  normalization text,                    -- governed ratio / unit policy (II.9 normalization rules)
  value_basis_policy text,               -- never mixes nominal|npv|implied (II.9)
  status text not null default 'proposed'
    constraint v5_stat_registry_status_chk check (status in ('active','proposed','retired')),
  approved_by text,
  created_at timestamptz default now()
);

-- RLS: house posture — enabled, no policies (service-role only). --------------
alter table vocab_versions enable row level security;
alter table action_types enable row level security;
alter table link_types enable row level security;
alter table attribute_dimensions enable row level security;
alter table attribute_registry enable row level security;
alter table boundary_rules enable row level security;
alter table concepts enable row level security;
alter table concept_versions enable row level security;
alter table stat_families enable row level security;
alter table stat_registry enable row level security;
