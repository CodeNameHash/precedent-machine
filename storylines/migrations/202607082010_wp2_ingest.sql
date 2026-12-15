-- WP2: paragraph classification storage + ingest audit log.
-- Spec: docs/spec/wp/WP2-ingest.md ("Paragraph classifier", "Exit criteria":
-- failures logged with reason, no silent drops).

create table if not exists section_paragraphs (
  id uuid primary key default gen_random_uuid(),
  filing_version_id uuid not null references filing_versions(id) on delete cascade,
  section_name text not null,
  para_index int not null,
  char_start int not null,               -- offsets into the version's normalized text
  char_end int not null,
  classification text not null,          -- event_paragraph|context_paragraph|boilerplate_paragraph|related_party_paragraph|interests_paragraph
  classifier_version text not null,
  created_at timestamptz default now(),
  unique (filing_version_id, section_name, para_index),
  constraint section_paragraphs_span_valid check (char_start >= 0 and char_end > char_start),
  constraint section_paragraphs_class_valid check (classification in (
    'event_paragraph', 'context_paragraph', 'boilerplate_paragraph',
    'related_party_paragraph', 'interests_paragraph'
  ))
);
create index if not exists section_paragraphs_fv_section_idx
  on section_paragraphs(filing_version_id, section_name);
create index if not exists section_paragraphs_classification_idx
  on section_paragraphs(filing_version_id, classification);

create table if not exists ingest_log (
  id uuid primary key default gen_random_uuid(),
  cik text,
  form_type text,
  accession_number text,
  stage text not null,                   -- 'fetch'|'ingest'
  status text not null,                  -- 'ok'|'ok_no_background'|'unchanged'|'error'
  reason text,
  filing_version_id uuid references filing_versions(id),
  created_at timestamptz default now()
);
create index if not exists ingest_log_accession_idx on ingest_log(accession_number);

alter table section_paragraphs enable row level security;
alter table ingest_log enable row level security;
