create table public.storyline_ordinary_item_comments (
  comment_id text primary key check (comment_id ~ '^ordinary-item-comment:[a-f0-9]{64}$'),
  comment_request_id uuid not null unique,
  ordinary_analysis_job_id text not null
    check (ordinary_analysis_job_id ~ '^ordinary-analysis-job:[a-f0-9]{64}$'),
  analysis_snapshot_id text not null
    check (analysis_snapshot_id ~ '^analysis-snapshot:[a-f0-9]{64}$'),
  ordinary_chronological_account_id text not null
    check (ordinary_chronological_account_id ~ '^ordinary-chronological-account:[a-f0-9]{64}$'),
  occurrence_id text not null check (occurrence_id ~ '^occurrence:[a-f0-9]{64}$'),
  storyline_release_id text
    check (storyline_release_id is null
      or storyline_release_id ~ '^storyline-release:[a-f0-9]{64}$'),
  reviewer_id text not null check (char_length(reviewer_id) between 3 and 128),
  comment_text text not null check (
    comment_text = btrim(comment_text)
    and char_length(comment_text) between 1 and 5000
  ),
  created_at timestamptz not null default timezone('utc', now()),
  comment_sequence bigint generated always as identity unique
);

create index storyline_ordinary_item_comments_scope_sequence_idx
  on public.storyline_ordinary_item_comments (
    ordinary_analysis_job_id,
    analysis_snapshot_id,
    ordinary_chronological_account_id,
    occurrence_id,
    storyline_release_id,
    comment_sequence
  );

alter table public.storyline_ordinary_item_comments enable row level security;

revoke all on table public.storyline_ordinary_item_comments
  from public, anon, authenticated, service_role;
revoke all on sequence public.storyline_ordinary_item_comments_comment_sequence_seq
  from public, anon, authenticated, service_role;
grant select, insert on table public.storyline_ordinary_item_comments to service_role;
grant usage, select on sequence public.storyline_ordinary_item_comments_comment_sequence_seq
  to service_role;
