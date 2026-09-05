create table public.storyline_review_workspaces (
  workspace_key text not null unique,
  analysis_snapshot_id text primary key,
  transaction_id text not null,
  version bigint not null default 0 check (version >= 0),
  state jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint storyline_review_workspace_schema_check
    check (state ->> 'schema' = 'storylines-phase1b-review-store/1.0.0'),
  constraint storyline_review_workspace_snapshot_check
    check (state #>> '{analysis_snapshot,analysis_snapshot_id}' = analysis_snapshot_id),
  constraint storyline_review_workspace_transaction_check
    check (state #>> '{analysis_snapshot,transaction_id}' = transaction_id)
);

alter table public.storyline_review_workspaces enable row level security;
revoke all on table public.storyline_review_workspaces from anon, authenticated;
grant select, insert, update on table public.storyline_review_workspaces to service_role;

create function public.storyline_replay_compare_and_swap(
  p_source_id text,
  p_expected_source_version bigint,
  p_target_id text,
  p_expected_target_version bigint,
  p_next_target_state jsonb
) returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  source_version bigint;
  target_version bigint;
begin
  if p_source_id = p_target_id then
    raise exception 'PHASE1B_REPLAY_DISTINCT_WORKSPACES_REQUIRED' using errcode = '22023';
  end if;

  perform 1
    from public.storyline_review_workspaces
    where analysis_snapshot_id in (p_source_id, p_target_id)
    order by analysis_snapshot_id
    for update;

  select version into source_version
    from public.storyline_review_workspaces
    where analysis_snapshot_id = p_source_id;
  select version into target_version
    from public.storyline_review_workspaces
    where analysis_snapshot_id = p_target_id;

  if source_version is null or target_version is null then
    raise exception 'PHASE1B_WORKSPACE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if source_version <> p_expected_source_version or target_version <> p_expected_target_version then
    raise exception 'PHASE1B_STORE_STALE_VERSION' using errcode = '40001';
  end if;

  update public.storyline_review_workspaces
    set version = version + 1,
        state = p_next_target_state,
        updated_at = now()
    where analysis_snapshot_id = p_target_id
    returning version into target_version;
  return target_version;
end;
$$;

revoke all on function public.storyline_replay_compare_and_swap(text, bigint, text, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.storyline_replay_compare_and_swap(text, bigint, text, bigint, jsonb) to service_role;
