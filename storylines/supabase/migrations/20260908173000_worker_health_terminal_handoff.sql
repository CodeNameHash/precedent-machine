alter function public.storyline_write_analysis_worker_health(
  text, uuid, bigint, text, bigint, bigint, text, integer)
  rename to storyline_write_analysis_worker_health_v1;

create function public.storyline_write_analysis_worker_health(
  p_host_id text,
  p_generation uuid,
  p_expected_version bigint,
  p_reported_state text,
  p_total_durable_reserved_calls bigint,
  p_absolute_call_ceiling bigint,
  p_stop_reason text,
  p_ttl_seconds integer
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.storyline_analysis_worker_health set
      checked_at = checked_at - interval '1 microsecond',
      expires_at = checked_at
    where host_id = p_host_id
      and version = p_expected_version
      and generation <> p_generation
      and reported_state <> 'AVAILABLE';

  return public.storyline_write_analysis_worker_health_v1(
    p_host_id, p_generation, p_expected_version, p_reported_state,
    p_total_durable_reserved_calls, p_absolute_call_ceiling,
    p_stop_reason, p_ttl_seconds);
end;
$$;

revoke all on function public.storyline_write_analysis_worker_health(
  text, uuid, bigint, text, bigint, bigint, text, integer) from public, anon, authenticated;
grant execute on function public.storyline_write_analysis_worker_health(
  text, uuid, bigint, text, bigint, bigint, text, integer) to service_role;
