create table if not exists public.storyline_analysis_worker_health (
  host_id text primary key,
  generation uuid not null,
  version bigint not null check (version between 1 and 9007199254740991),
  reported_state text not null check (reported_state in (
    'AVAILABLE', 'BUDGET_EXHAUSTED', 'RECOVERY_REQUIRED', 'SAFE_STOPPED')),
  total_durable_reserved_calls bigint,
  absolute_call_ceiling bigint,
  stop_reason text,
  checked_at timestamptz not null,
  expires_at timestamptz not null,
  constraint storyline_analysis_worker_health_host_check
    check (host_id ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$'),
  constraint storyline_analysis_worker_health_counts_check check (
    (total_durable_reserved_calls is null and absolute_call_ceiling is null)
    or (total_durable_reserved_calls is not null and absolute_call_ceiling is not null
      and total_durable_reserved_calls between 0 and 9007199254740991
      and absolute_call_ceiling between 0 and 9007199254740991
      and total_durable_reserved_calls <= absolute_call_ceiling)),
  constraint storyline_analysis_worker_health_reason_check check (
    (reported_state = 'AVAILABLE' and stop_reason is null)
    or (reported_state <> 'AVAILABLE' and stop_reason is not null
      and length(stop_reason) between 1 and 64
      and stop_reason ~ '^[A-Z][A-Z0-9_]*$')),
  constraint storyline_analysis_worker_health_budget_check check (
    reported_state <> 'BUDGET_EXHAUSTED'
    or (total_durable_reserved_calls is not null
      and total_durable_reserved_calls = absolute_call_ceiling)),
  constraint storyline_analysis_worker_health_expiry_check check (expires_at > checked_at)
);

alter table public.storyline_analysis_worker_health enable row level security;
revoke all on table public.storyline_analysis_worker_health from public, anon, authenticated;
grant select, insert, update on table public.storyline_analysis_worker_health to service_role;

create or replace function public.storyline_write_analysis_worker_health(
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
declare
  v_now timestamptz;
  v_current public.storyline_analysis_worker_health%rowtype;
  v_saved public.storyline_analysis_worker_health%rowtype;
begin
  if p_host_id is null or p_host_id !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$'
    or p_generation is null or p_reported_state is null or p_reported_state not in (
      'AVAILABLE', 'BUDGET_EXHAUSTED', 'RECOVERY_REQUIRED', 'SAFE_STOPPED')
    or (p_expected_version is not null
      and p_expected_version not between 1 and 9007199254740990)
    or p_ttl_seconds is null or p_ttl_seconds not between 15 and 300
    or ((p_total_durable_reserved_calls is null) <> (p_absolute_call_ceiling is null))
    or (p_total_durable_reserved_calls is not null and (
      p_total_durable_reserved_calls < 0 or p_absolute_call_ceiling < 0
      or p_total_durable_reserved_calls > p_absolute_call_ceiling
      or p_total_durable_reserved_calls > 9007199254740991
      or p_absolute_call_ceiling > 9007199254740991))
    or (p_reported_state = 'AVAILABLE' and p_stop_reason is not null)
    or (p_reported_state <> 'AVAILABLE' and (p_stop_reason is null
      or length(p_stop_reason) not between 1 and 64
      or p_stop_reason !~ '^[A-Z][A-Z0-9_]*$'))
    or (p_reported_state = 'BUDGET_EXHAUSTED' and (
      p_total_durable_reserved_calls is null
      or p_total_durable_reserved_calls <> p_absolute_call_ceiling)) then
    raise exception 'ORDINARY_ANALYSIS_WORKER_HEALTH_INPUT_INVALID';
  end if;

  select * into v_current from public.storyline_analysis_worker_health
    where host_id = p_host_id for update;
  v_now := clock_timestamp();
  if not found then
    if p_expected_version is not null then
      raise exception 'ORDINARY_ANALYSIS_WORKER_HEALTH_STALE';
    end if;
    insert into public.storyline_analysis_worker_health (
      host_id, generation, version, reported_state, total_durable_reserved_calls,
      absolute_call_ceiling, stop_reason, checked_at, expires_at)
    values (p_host_id, p_generation, 1, p_reported_state,
      p_total_durable_reserved_calls, p_absolute_call_ceiling, p_stop_reason,
      v_now, v_now + make_interval(secs => p_ttl_seconds))
    returning * into v_saved;
  else
    if p_expected_version is null or p_expected_version <> v_current.version
      or (p_generation <> v_current.generation and v_current.expires_at > v_now)
      or (p_generation = v_current.generation
        and v_current.reported_state <> 'AVAILABLE' and p_reported_state = 'AVAILABLE')
      or (v_current.total_durable_reserved_calls is not null
        and p_generation = v_current.generation
        and p_total_durable_reserved_calls is null)
      or (v_current.total_durable_reserved_calls is not null
        and p_total_durable_reserved_calls is not null
        and p_total_durable_reserved_calls < v_current.total_durable_reserved_calls)
      or (p_generation = v_current.generation
        and v_current.absolute_call_ceiling is not null
        and p_absolute_call_ceiling is not null
        and p_absolute_call_ceiling <> v_current.absolute_call_ceiling) then
      raise exception 'ORDINARY_ANALYSIS_WORKER_HEALTH_STALE';
    end if;
    update public.storyline_analysis_worker_health set
      generation = p_generation,
      version = v_current.version + 1,
      reported_state = p_reported_state,
      total_durable_reserved_calls = p_total_durable_reserved_calls,
      absolute_call_ceiling = p_absolute_call_ceiling,
      stop_reason = p_stop_reason,
      checked_at = v_now,
      expires_at = v_now + make_interval(secs => p_ttl_seconds)
    where host_id = p_host_id and version = v_current.version
    returning * into v_saved;
    if not found then raise exception 'ORDINARY_ANALYSIS_WORKER_HEALTH_STALE'; end if;
  end if;

  return jsonb_build_object(
    'host_id', v_saved.host_id,
    'generation', v_saved.generation::text,
    'version', v_saved.version,
    'reported_state', v_saved.reported_state,
    'total_durable_reserved_calls', v_saved.total_durable_reserved_calls,
    'absolute_call_ceiling', v_saved.absolute_call_ceiling,
    'stop_reason', v_saved.stop_reason,
    'checked_at', to_char(v_saved.checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'expires_at', to_char(v_saved.expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end;
$$;

create or replace function public.storyline_read_analysis_worker_health(p_host_id text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_current public.storyline_analysis_worker_health%rowtype;
begin
  if p_host_id is null or p_host_id !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$' then
    raise exception 'ORDINARY_ANALYSIS_WORKER_HEALTH_INPUT_INVALID';
  end if;
  select * into v_current from public.storyline_analysis_worker_health where host_id = p_host_id;
  if not found then return null; end if;
  return jsonb_build_object(
    'schema', 'storylines-ordinary-analysis-worker-health-public/1.0.0',
    'status', case when v_current.expires_at <= v_now then 'OFFLINE' else v_current.reported_state end,
    'checked_at', to_char(v_current.checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'expires_at', to_char(v_current.expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'total_durable_reserved_calls', v_current.total_durable_reserved_calls,
    'absolute_call_ceiling', v_current.absolute_call_ceiling,
    'stop_reason', v_current.stop_reason);
end;
$$;

create or replace function public.storyline_read_analysis_worker_health_private(p_host_id text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_current public.storyline_analysis_worker_health%rowtype;
begin
  if p_host_id is null or p_host_id !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$' then
    raise exception 'ORDINARY_ANALYSIS_WORKER_HEALTH_INPUT_INVALID';
  end if;
  select * into v_current from public.storyline_analysis_worker_health where host_id = p_host_id;
  if not found then return null; end if;
  return jsonb_build_object(
    'host_id', v_current.host_id,
    'generation', v_current.generation::text,
    'version', v_current.version,
    'reported_state', v_current.reported_state,
    'total_durable_reserved_calls', v_current.total_durable_reserved_calls,
    'absolute_call_ceiling', v_current.absolute_call_ceiling,
    'stop_reason', v_current.stop_reason,
    'checked_at', to_char(v_current.checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'expires_at', to_char(v_current.expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end;
$$;

revoke all on function public.storyline_write_analysis_worker_health(
  text, uuid, bigint, text, bigint, bigint, text, integer) from public, anon, authenticated;
revoke all on function public.storyline_read_analysis_worker_health(text)
  from public, anon, authenticated;
revoke all on function public.storyline_read_analysis_worker_health_private(text)
  from public, anon, authenticated;
grant execute on function public.storyline_write_analysis_worker_health(
  text, uuid, bigint, text, bigint, bigint, text, integer) to service_role;
grant execute on function public.storyline_read_analysis_worker_health(text) to service_role;
grant execute on function public.storyline_read_analysis_worker_health_private(text) to service_role;
