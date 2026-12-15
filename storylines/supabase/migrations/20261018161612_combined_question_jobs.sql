begin;
create table public.storyline_combined_question_jobs (
  job_id text primary key check (job_id ~ '^hosted-combined-question-job:[a-f0-9]{64}$'),
  host_id text not null,
  reviewer_id text not null,
  reading_revision text not null check (reading_revision ~ '^[a-f0-9]{64}$'),
  index_id text not null check (index_id ~ '^combined-search-index:[a-f0-9]{64}$'),
  status text not null check (status in ('QUEUED','RUNNING','COMPLETE','FAILED','RECOVERY_REQUIRED')),
  version integer not null check (version between 0 and 2),
  state jsonb not null check (octet_length(state::text) <= 1600000),
  created_at timestamptz not null default now(),
  check ((state->>'job_id' = job_id) is true),
  check ((state->>'state' = status) is true),
  check (((state->>'version')::integer = version) is true),
  check ((state->'request'->>'host_id' = host_id) is true),
  check ((state->'request'->>'reviewer_id' = reviewer_id) is true),
  check ((state->'request'->>'index_id' = index_id) is true),
  check ((state->'request'->'selection'->>'reading_revision' = reading_revision) is true)
);
create index storyline_combined_question_queue on public.storyline_combined_question_jobs(host_id,created_at) where status='QUEUED';
alter table public.storyline_combined_question_jobs enable row level security;
revoke all on public.storyline_combined_question_jobs from public,anon,authenticated,service_role;
grant select,insert,update on public.storyline_combined_question_jobs to service_role;
commit;
