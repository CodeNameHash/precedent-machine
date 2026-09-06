create index if not exists storyline_review_workspaces_releases_gin
  on public.storyline_review_workspaces
  using gin ((state -> 'releases'));

create function public.storyline_review_workspace_by_release(
  p_storyline_release_id text
) returns table (
  analysis_snapshot_id text,
  version bigint,
  state jsonb
)
language sql
stable
security invoker
set search_path = ''
as $$
  select workspace.analysis_snapshot_id, workspace.version, workspace.state
    from public.storyline_review_workspaces as workspace
    where (workspace.state -> 'releases') ? p_storyline_release_id
    order by workspace.analysis_snapshot_id
    limit 2;
$$;

revoke execute on function public.storyline_review_workspace_by_release(text)
  from public, anon, authenticated;
grant execute on function public.storyline_review_workspace_by_release(text)
  to service_role;
