-- WP1 schema DDL. Spec: docs/spec/wp/WP1-schema.md
-- Provenance columns (filing_version_id, char_start, char_end, _extractor_version, _confidence)
-- pin to filing_versions.id, never filings.id (PLAN.md non-negotiables #2, #3).

create extension if not exists vector;

-- 1. Filings and versions -------------------------------------------------

create table if not exists filings (
  id uuid primary key default gen_random_uuid(),
  cik text not null,
  form_type text not null,           -- DEFM14A|PREM14A|SC 14D9|DEFM14C|S-4|S-4/A|DEFA14A|PREC14A|DFAN14A
  accession_number text not null unique,
  filing_date date not null,
  primary_document text not null,
  primary_document_url text not null,
  deal_id text,                      -- FK-in-spirit to PM.deals.id, resolved later
  filing_scope text,                 -- 'target'|'acquirer'|'opposition'
  created_at timestamptz default now()
);

create table if not exists filing_versions (
  id uuid primary key default gen_random_uuid(),
  filing_id uuid not null references filings(id),
  content_hash text not null unique,     -- sha256 of raw HTML
  fetched_at timestamptz default now(),
  raw_bytes_url text,                    -- pointer to S3/Storage
  normalized_text_url text,              -- pointer to S3/Storage (with <h_synth> markup)
  char_count int,
  section_map jsonb,                     -- {section_name: [start, end]} in normalized_text
  created_at timestamptz default now()
);

create index if not exists filings_deal_id_idx on filings(deal_id);
create index if not exists filings_form_type_filing_date_idx on filings(form_type, filing_date);
create index if not exists filing_versions_filing_id_idx on filing_versions(filing_id);

-- 2. Actors ----------------------------------------------------------------

create table if not exists actors (
  id uuid primary key default gen_random_uuid(),
  canonical_name text not null,
  actor_type text not null,          -- 'company'|'individual'|'law_firm'|'financial_advisor'|'other'
  cik text null,
  is_pseudonym boolean default false,
  deal_id text null,                 -- pseudonyms are deal-scoped
  created_at timestamptz default now()
);

create table if not exists actor_aliases (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references actors(id),
  alias text not null,
  alias_scope text default 'global', -- 'global'|'deal'|'filing'
  scope_id text null                 -- deal_id or filing_id when scoped
);
create unique index if not exists actor_aliases_alias_scope_uidx
  on actor_aliases(alias, alias_scope, coalesce(scope_id, ''));

-- 3. Events ------------------------------------------------------------------

do $$ begin
  create type event_type as enum (
    -- process
    'outreach_by_bidder',
    'outreach_by_target',
    'nda_signed',
    'indication_received',
    'exclusivity_granted',
    'exclusivity_terminated',
    'negotiation_meeting',
    'board_meeting',
    'special_committee_meeting',
    'special_committee_formed',
    'process_paused',
    'process_resumed',
    'management_projections_delivered',
    'fairness_opinion_delivered',
    'agreement_signed',
    'announcement',
    -- interests / conflicts (v4, first-class)
    'director_conflict_disclosed',
    'director_conflict_cleared',
    'director_recusal',
    'director_ownership_disclosed',
    'family_member_relationship_disclosed',
    'management_side_agreement_signed',
    '280g_analysis_delivered',
    'contingent_payout_disclosed',
    -- law firm / financial advisor conflicts (v4)
    'financial_advisor_engaged',
    'financial_advisor_conflict_disclosed',
    'financial_advisor_conflict_cleared',
    'financial_advisor_disclosure_letter_delivered',
    'legal_counsel_engaged',
    'legal_counsel_conflict_disclosed',
    'legal_counsel_conflict_cleared',
    'legal_counsel_role_change',
    -- contested / activist
    'activist_position_disclosed',
    'activist_opposition_filed',
    'counter_proxy_filed',
    'litigation_filed',
    -- related-party / financing
    'related_party_agreement_disclosed',
    'contingent_financing_signed'
  );
exception when duplicate_object then null;
end $$;

create table if not exists events (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null,
  filing_version_id uuid not null references filing_versions(id),
  char_start int not null,
  char_end int not null,
  event_type event_type not null,
  date_start date null,
  date_end date null,
  date_expression text null,             -- verbatim: "throughout April 2026"
  verbatim_span text not null,
  narrative_summary text null,
  canonical_event_id uuid null,          -- cluster ID for same-real-world-event
  superseded_by_id uuid null references events(id),
  hallucination_check_passed boolean not null default false,
  unverified_reason text null,
  _extractor_version text not null,
  _confidence numeric,
  created_at timestamptz default now(),
  unique (filing_version_id, char_start, char_end, event_type),
  constraint events_char_span_valid check (char_start >= 0 and char_end > char_start),
  -- three-part guard (PLAN.md non-negotiable #5): failing rows are stored
  -- flagged, never silently dropped -- so a failed check must carry a reason
  constraint events_unverified_reason_required
    check (hallucination_check_passed or unverified_reason is not null)
);
create index if not exists events_deal_id_date_start_idx on events(deal_id, date_start);
create index if not exists events_canonical_event_id_idx on events(canonical_event_id);
create index if not exists events_event_type_idx on events(event_type);

-- 4. Event actors (counsel-role typology, v4) --------------------------------

do $$ begin
  create type actor_role as enum (
    -- sides
    'target', 'bidder', 'target_shareholder', 'bidder_shareholder',
    -- advisors
    'target_financial_advisor', 'bidder_financial_advisor',
    'target_legal_counsel', 'bidder_legal_counsel',
    'target_specialty_counsel', 'bidder_specialty_counsel',
    'target_regular_counsel', 'bidder_regular_counsel',
    'conflicts_counsel',
    'target_accountant', 'bidder_accountant',
    -- board / management
    'director', 'special_committee_member', 'management',
    -- other
    'regulator', 'litigant', 'activist', 'financing_source', 'other'
  );
exception when duplicate_object then null;
end $$;

create table if not exists event_actors (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  actor_id uuid not null references actors(id),
  role actor_role not null,
  is_related_party boolean default false,
  related_party_type text null,          -- 'affiliated_entity'|'family'|'shared_investor'|...
  role_notes text null                   -- verbatim: "regular outside legal counsel"
);
create index if not exists event_actors_event_id_idx on event_actors(event_id);
create index if not exists event_actors_actor_id_role_idx on event_actors(actor_id, role);

-- 5. Actor relationships ------------------------------------------------------

do $$ begin
  create type relationship_type as enum (
    'affiliated_entity',
    'family_member',
    'former_employer',
    'shared_investor',
    'contingent_financial_interest',
    'prior_legal_representation',
    'concurrent_legal_representation',
    'prior_financial_advisory',
    'concurrent_financial_advisory',
    'ownership_interest',
    'board_service_other_company',
    'other'
  );
exception when duplicate_object then null;
end $$;

create table if not exists actor_relationships (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null,
  actor_a_id uuid not null references actors(id),
  actor_b_id uuid not null references actors(id),
  relationship_type relationship_type not null,
  disclosed_status text,                 -- 'disclosed_at_time'|'undisclosed_at_time'|'immaterial'|'waived'
  cleared_by text,                       -- 'board'|'special_committee'|'shareholders'|'not_cleared'
  source_event_id uuid references events(id),
  disclosed_date_start date,
  disclosed_date_end date,
  verbatim_span text,
  _extractor_version text,
  _confidence numeric,
  created_at timestamptz default now()
);

-- 6. Contingent arrangements ---------------------------------------------------

do $$ begin
  create type arrangement_type as enum (
    'royalty_financing',
    '280g_gross_up',
    'retention_bonus',
    'change_in_control_severance',
    'management_rollover',
    'tax_receivable_agreement',
    'earnout_side_letter',
    'other'
  );
exception when duplicate_object then null;
end $$;

create table if not exists contingent_arrangements (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null,
  arrangement_type arrangement_type not null,
  counterparty_actor_id uuid references actors(id),
  beneficiary_actor_id uuid references actors(id),
  signed_date_start date,
  signed_date_end date,
  payout_trigger text,
  amount_usd numeric null,
  disclosed_in_event_id uuid references events(id),
  verbatim_span text,
  _extractor_version text,
  _confidence numeric
);

-- 7. Termination fees ------------------------------------------------------------

create table if not exists termination_fees (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null,
  direction text not null,             -- 'target_pays'|'buyer_pays'
  tier text not null,                  -- 'full'|'reduced'|'window_shop'|'go_shop'
  amount_usd numeric,
  amount_pct_of_equity numeric,
  trigger_description text,
  window_days int,
  source_event_id uuid references events(id),
  verbatim_span text
);

-- 8. Price terms -------------------------------------------------------------------

create table if not exists price_terms (
  deal_id text primary key,
  per_share_cash numeric,
  per_share_stock_ratio numeric,
  reference_price numeric,
  cvr_present boolean default false,
  cvr_max_value numeric,
  collar_present boolean default false,
  collar_low numeric,
  collar_high numeric,
  structure_notes jsonb,
  _source_event_id uuid references events(id),
  _extractor_version text,
  _confidence numeric
);

-- 9. Storylines -----------------------------------------------------------------------

create table if not exists storylines (
  id uuid primary key default gen_random_uuid(),
  deal_id text not null,
  rule_name text not null,              -- FK-in-spirit to YAML rule registry
  rule_version text not null,
  severity numeric,
  headline text,
  fired_at timestamptz default now(),
  superseded_by_id uuid references storylines(id),
  _extractor_version text
);

create table if not exists storyline_events (
  id uuid primary key default gen_random_uuid(),
  storyline_id uuid not null references storylines(id) on delete cascade,
  event_id uuid not null references events(id),
  role text                             -- 'trigger'|'context'|'aftermath'
);
create index if not exists storyline_events_storyline_id_idx on storyline_events(storyline_id);

-- 10. Feedback (WP7-owned, declared here so schema is complete) --------------------------

create table if not exists event_corrections (
  id uuid primary key default gen_random_uuid(),
  event_id uuid references events(id),
  correction_type text,                 -- 'wrong_type'|'wrong_date'|'wrong_actor'|'hallucination'|'other'
  correction_payload jsonb,
  corrected_by text,
  correction_note text,
  created_at timestamptz default now()
);

create table if not exists storyline_feedback (
  id uuid primary key default gen_random_uuid(),
  storyline_id uuid references storylines(id),
  verdict text,                         -- 'correct'|'wrong'|'partial'|'boring'
  feedback_note text,
  submitted_by text,
  created_at timestamptz default now()
);

-- 11. Embeddings (dimension-agnostic) ------------------------------------------------------
-- Deviation from spec text: the spec's check casts vector->real[] and requires
-- embedding not null, which rejects legitimate rows and is not a valid pgvector
-- cast on all versions. vector_dims() is the native equivalent; null embedding
-- passes (column is nullable by design).

create table if not exists storyline_embeddings (
  storyline_id uuid primary key references storylines(id) on delete cascade,
  embedding_model text not null,
  dim int not null,
  embedding vector,
  created_at timestamptz default now(),
  constraint storyline_embeddings_dim_matches
    check (embedding is null or vector_dims(embedding) = dim)
);

-- RLS: same posture as WP0 -- enabled, no policies (service-role only) -----------------------

alter table filings enable row level security;
alter table filing_versions enable row level security;
alter table actors enable row level security;
alter table actor_aliases enable row level security;
alter table events enable row level security;
alter table event_actors enable row level security;
alter table actor_relationships enable row level security;
alter table contingent_arrangements enable row level security;
alter table termination_fees enable row level security;
alter table price_terms enable row level security;
alter table storylines enable row level security;
alter table storyline_events enable row level security;
alter table event_corrections enable row level security;
alter table storyline_feedback enable row level security;
alter table storyline_embeddings enable row level security;
