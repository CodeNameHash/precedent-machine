begin;

create table public.storyline_registered_reading_note_versions (
  reading_revision text not null check (reading_revision ~ '^[a-f0-9]{64}$'),
  event_id text not null check (event_id ~ '^[a-zA-Z0-9][a-zA-Z0-9:_-]{0,159}$'),
  version integer not null check (version between 1 and 99999999),
  note_text text not null check (char_length(note_text) <= 20000),
  reviewer_id text not null check (reviewer_id ~ '^[a-zA-Z0-9._:@-]{3,128}$'),
  saved_at timestamptz not null default now(),
  primary key (reading_revision, event_id, version)
);

alter table public.storyline_registered_reading_note_versions enable row level security;
revoke all on public.storyline_registered_reading_note_versions
  from public, anon, authenticated, service_role;
grant select, insert on public.storyline_registered_reading_note_versions to service_role;

commit;
