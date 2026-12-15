create function public.storyline_narrative_generation_state_valid(s jsonb)
returns boolean language plpgsql immutable security invoker set search_path = ''
as $$
declare r jsonb := s -> 'request'; c jsonb := s -> 'claim'; o jsonb := s -> 'outcome';
begin
  if (jsonb_typeof(s) = 'object' and octet_length(s::text) <= 4194304
    and s ?& array['schema','narrative_generation_job_id','request','status','version',
      'created_at','updated_at','claim','outcome']
    and s - array['schema','narrative_generation_job_id','request','status','version',
      'created_at','updated_at','claim','outcome'] = '{}'::jsonb
    and s ->> 'schema' = 'storylines-ordinary-narrative-generation-job/1.0.0'
    and s ->> 'narrative_generation_job_id'
      ~ '^ordinary-narrative-generation-job:[a-f0-9]{64}$'
    and jsonb_typeof(s -> 'version') = 'number' and s ->> 'version' ~ '^(0|[1-9][0-9]*)$'
    and (s ->> 'version')::numeric between 0 and 9007199254740991
    and s ->> 'created_at' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
    and s ->> 'updated_at' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
    and (s ->> 'updated_at')::timestamptz >= (s ->> 'created_at')::timestamptz
    and jsonb_typeof(r) = 'object'
    and r ?& array['ordinary_analysis_job_id','analysis_snapshot_id','source_bundle_id',
      'ordinary_result_receipt_id','storyline_release_id','reviewed_snapshot_id',
      'narrative_input_id','expected_narrative_head_id','operation_id','host_id',
      'provider_settings_digest']
    and r - array['ordinary_analysis_job_id','analysis_snapshot_id','source_bundle_id',
      'ordinary_result_receipt_id','storyline_release_id','reviewed_snapshot_id',
      'narrative_input_id','expected_narrative_head_id','operation_id','host_id',
      'provider_settings_digest'] = '{}'::jsonb
    and r ->> 'ordinary_analysis_job_id' ~ '^ordinary-analysis-job:[a-f0-9]{64}$'
    and r ->> 'analysis_snapshot_id' ~ '^analysis-snapshot:[a-f0-9]{64}$'
    and r ->> 'source_bundle_id' ~ '^local-source-bundle:[a-f0-9]{64}$'
    and r ->> 'ordinary_result_receipt_id'
      ~ '^ordinary-analysis-result-package-receipt:[a-f0-9]{64}$'
    and r ->> 'storyline_release_id' ~ '^storyline-release:[a-f0-9]{64}$'
    and r ->> 'reviewed_snapshot_id' ~ '^reviewed-snapshot:[a-f0-9]{64}$'
    and r ->> 'narrative_input_id' ~ '^narrative-input:[a-f0-9]{64}$'
    and (r -> 'expected_narrative_head_id' = 'null'::jsonb
      or r ->> 'expected_narrative_head_id' ~ '^narrative-revision:[a-f0-9]{64}$')
    and r ->> 'operation_id' ~* '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
    and r ->> 'host_id' ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    and r ->> 'provider_settings_digest' ~ '^[a-f0-9]{64}$') is not true then
    return false;
  end if;
  if s ->> 'status' = 'QUEUED' then
    return c = 'null'::jsonb and o = 'null'::jsonb and s ->> 'version' = '0';
  elsif s ->> 'status' = 'RUNNING' then
    return (s ->> 'version')::numeric >= 1
      and jsonb_typeof(c) = 'object' and o = 'null'::jsonb
      and c ?& array['claim_token','worker_id','host_id','provider_timeout_ms',
        'claimed_at','lease_expires_at']
      and c - array['claim_token','worker_id','host_id','provider_timeout_ms',
        'claimed_at','lease_expires_at'] = '{}'::jsonb
      and c ->> 'claim_token' ~* '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
      and c ->> 'worker_id' ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
      and c ->> 'host_id' = r ->> 'host_id'
      and jsonb_typeof(c -> 'provider_timeout_ms') = 'number'
      and (c ->> 'provider_timeout_ms')::numeric between 1000 and 600000
      and c ->> 'claimed_at' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
      and c ->> 'lease_expires_at' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
      and (c ->> 'lease_expires_at')::timestamptz
        = (c ->> 'claimed_at')::timestamptz
          + (((c ->> 'provider_timeout_ms')::bigint + 60000)::text || ' milliseconds')::interval;
  elsif s ->> 'status' = 'READY' then
    return (s ->> 'version')::numeric >= 2
      and c = 'null'::jsonb and jsonb_typeof(o) = 'object'
      and o ?& array['narrative_revision_id','narrative_model_run_id','narrative_input_id']
      and o - array['narrative_revision_id','narrative_model_run_id','narrative_input_id'] = '{}'::jsonb
      and o ->> 'narrative_revision_id' ~ '^narrative-revision:[a-f0-9]{64}$'
      and o ->> 'narrative_model_run_id' ~ '^narrative-model-run:[a-f0-9]{64}$'
      and o ->> 'narrative_input_id' = r ->> 'narrative_input_id';
  elsif s ->> 'status' in ('FAILED','RECOVERY_REQUIRED') then
    return (s ->> 'version')::numeric >= 2
      and c = 'null'::jsonb and jsonb_typeof(o) = 'object' and o ? 'code'
      and o - 'code' = '{}'::jsonb and o ->> 'code' ~ '^[A-Z][A-Z0-9_]{0,127}$';
  end if;
  return false;
exception when others then return false;
end;
$$;

create table public.storyline_narrative_generation_jobs (
  narrative_generation_job_id text primary key,
  ordinary_analysis_job_id text not null references public.storyline_analysis_jobs(ordinary_analysis_job_id),
  host_id text not null, version bigint not null, last_transition_claim_token text, state jsonb not null,
  constraint storyline_narrative_generation_transition_token_check check (
    last_transition_claim_token is null or last_transition_claim_token
      ~* '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'),
  constraint storyline_narrative_generation_state_check check (
    public.storyline_narrative_generation_state_valid(state) is true),
  constraint storyline_narrative_generation_columns_check check ((
    narrative_generation_job_id = state ->> 'narrative_generation_job_id'
    and ordinary_analysis_job_id = state #>> '{request,ordinary_analysis_job_id}'
    and host_id = state #>> '{request,host_id}'
    and version = (state ->> 'version')::bigint) is true)
);
alter table public.storyline_narrative_generation_jobs enable row level security;
create index storyline_narrative_generation_claimable_idx
  on public.storyline_narrative_generation_jobs(host_id, narrative_generation_job_id)
  where state ->> 'status' in ('QUEUED','RUNNING');
create index storyline_narrative_generation_release_idx
  on public.storyline_narrative_generation_jobs(ordinary_analysis_job_id,
    ((state #>> '{request,storyline_release_id}')), ((state ->> 'updated_at')) desc);

create function public.storyline_narrative_generation_job_guard()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare parent public.storyline_analysis_jobs%rowtype;
begin
  if tg_op = 'INSERT' then
    if new.version <> 0 or new.state ->> 'status' <> 'QUEUED'
      or new.last_transition_claim_token is not null then
      raise exception 'NARRATIVE_GENERATION_INITIAL_STATE_INVALID' using errcode = '22023';
    end if;
    select * into parent from public.storyline_analysis_jobs
      where ordinary_analysis_job_id = new.ordinary_analysis_job_id for key share;
    if not found or parent.status <> 'READY'
      or parent.request #>> '{binding,assessment_partition}' is distinct from 'DEVELOPMENT'
      or parent.outcome ->> 'analysis_snapshot_id' is distinct from new.state #>> '{request,analysis_snapshot_id}'
      or parent.request #>> '{binding,source_bundle_id}' is distinct from new.state #>> '{request,source_bundle_id}'
      or parent.host_id is distinct from new.host_id
      or parent.request #>> '{binding,provider_settings_digest}'
        is distinct from new.state #>> '{request,provider_settings_digest}' then
      raise exception 'NARRATIVE_GENERATION_PARENT_BINDING_INVALID' using errcode = '22023';
    end if;
  elsif new.narrative_generation_job_id is distinct from old.narrative_generation_job_id
    or new.ordinary_analysis_job_id is distinct from old.ordinary_analysis_job_id
    or new.host_id is distinct from old.host_id
    or new.state -> 'request' is distinct from old.state -> 'request'
    or new.state -> 'created_at' is distinct from old.state -> 'created_at'
    or (new.state ->> 'updated_at')::timestamptz
      < (old.state ->> 'updated_at')::timestamptz
    or new.version <> old.version + 1
    or new.last_transition_claim_token is distinct from
      (case when old.state ->> 'status' = 'RUNNING'
        then old.state #>> '{claim,claim_token}' else null end)
    or (old.state ->> 'status' = 'RUNNING' and new.state ->> 'status' = 'RUNNING'
      and (clock_timestamp() < (old.state #>> '{claim,lease_expires_at}')::timestamptz
        or new.state #>> '{claim,claim_token}' = old.state #>> '{claim,claim_token}'))
    or not ((old.state ->> 'status' = 'QUEUED' and new.state ->> 'status' = 'RUNNING')
      or (old.state ->> 'status' = 'RUNNING'
        and new.state ->> 'status' in ('RUNNING','READY','FAILED','RECOVERY_REQUIRED'))) then
    raise exception 'NARRATIVE_GENERATION_TRANSITION_INVALID' using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger storyline_narrative_generation_job_guard before insert or update
on public.storyline_narrative_generation_jobs for each row
execute function public.storyline_narrative_generation_job_guard();

create function public.storyline_save_narrative_generation_job(
  p_job_id text, p_expected_version bigint, p_next_state jsonb, p_claim_token text
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare saved public.storyline_narrative_generation_jobs%rowtype;
begin
  if p_job_id is null or not public.storyline_narrative_generation_state_valid(p_next_state)
    or p_job_id is distinct from p_next_state ->> 'narrative_generation_job_id' then
    raise exception 'NARRATIVE_GENERATION_SAVE_INPUT_INVALID' using errcode = '22023';
  end if;
  if p_expected_version is null then
    if p_claim_token is not null or p_next_state ->> 'status' <> 'QUEUED'
      or p_next_state ->> 'version' <> '0' then
      raise exception 'NARRATIVE_GENERATION_INITIAL_STATE_INVALID' using errcode = '22023';
    end if;
    insert into public.storyline_narrative_generation_jobs
      (narrative_generation_job_id,ordinary_analysis_job_id,host_id,version,state)
      values(p_job_id,p_next_state #>> '{request,ordinary_analysis_job_id}',
        p_next_state #>> '{request,host_id}',0,p_next_state)
      on conflict (narrative_generation_job_id) do nothing;
    select * into strict saved from public.storyline_narrative_generation_jobs
      where narrative_generation_job_id = p_job_id;
    if saved.state -> 'request' is distinct from p_next_state -> 'request' then
      raise exception 'NARRATIVE_GENERATION_REQUEST_CONFLICT' using errcode = '22023';
    end if;
    return saved.state;
  end if;
  select * into saved from public.storyline_narrative_generation_jobs
    where narrative_generation_job_id = p_job_id for update;
  if not found then return null; end if;
  if saved.version = p_expected_version + 1 and saved.state = p_next_state then
    if saved.last_transition_claim_token is distinct from p_claim_token then return null; end if;
    return saved.state;
  end if;
  if saved.version <> p_expected_version then return null; end if;
  if saved.state ->> 'status' = 'RUNNING' then
    if p_claim_token is distinct from saved.state #>> '{claim,claim_token}' then return null; end if;
    if p_next_state ->> 'status' = 'RUNNING' and (
      clock_timestamp() < (saved.state #>> '{claim,lease_expires_at}')::timestamptz
      or p_next_state #>> '{claim,claim_token}' = saved.state #>> '{claim,claim_token}') then
      return null;
    elsif p_next_state ->> 'status' not in ('RUNNING','RECOVERY_REQUIRED')
      and clock_timestamp() >= (saved.state #>> '{claim,lease_expires_at}')::timestamptz then
      return null;
    end if;
  elsif p_claim_token is not null then return null; end if;
  if p_next_state ->> 'status' = 'RUNNING' and (
    abs(extract(epoch from (clock_timestamp()
      - (p_next_state #>> '{claim,claimed_at}')::timestamptz))) > 60
    or clock_timestamp() >= (p_next_state #>> '{claim,lease_expires_at}')::timestamptz) then
    raise exception 'NARRATIVE_GENERATION_CLAIM_TIME_INVALID' using errcode = '22023';
  end if;
  update public.storyline_narrative_generation_jobs
    set version = (p_next_state ->> 'version')::bigint, state = p_next_state,
      last_transition_claim_token = p_claim_token
    where narrative_generation_job_id = p_job_id returning * into saved;
  return saved.state;
end;
$$;

create function public.storyline_list_claimable_narrative_generation_jobs(
  p_host_id text, p_limit integer default 25
) returns setof jsonb language sql stable security invoker set search_path = '' as $$
  select state from public.storyline_narrative_generation_jobs
  where host_id = p_host_id and state ->> 'status' in ('QUEUED','RUNNING')
  order by case when state ->> 'status' = 'RUNNING' then 0 else 1 end,
    state ->> 'created_at', narrative_generation_job_id limit p_limit;
$$;

revoke all on table public.storyline_narrative_generation_jobs from public, anon, authenticated;
revoke all on function public.storyline_narrative_generation_state_valid(jsonb) from public, anon, authenticated;
revoke all on function public.storyline_narrative_generation_job_guard() from public, anon, authenticated;
revoke all on function public.storyline_save_narrative_generation_job(text,bigint,jsonb,text) from public, anon, authenticated;
revoke all on function public.storyline_list_claimable_narrative_generation_jobs(text,integer) from public, anon, authenticated;
grant select, insert, update on table public.storyline_narrative_generation_jobs to service_role;
grant execute on function public.storyline_narrative_generation_state_valid(jsonb) to service_role;
grant execute on function public.storyline_save_narrative_generation_job(text,bigint,jsonb,text) to service_role;
grant execute on function public.storyline_list_claimable_narrative_generation_jobs(text,integer) to service_role;
