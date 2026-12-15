create table if not exists public.storyline_analysis_jobs (
  ordinary_analysis_job_id text primary key,
  schema_version text not null,
  selection_key text not null,
  request_nonce text not null,
  host_id text not null,
  request jsonb not null,
  status text not null,
  version bigint not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  claim jsonb,
  outcome jsonb,
  constraint storyline_analysis_jobs_public_request_unique unique (selection_key, request_nonce),
  constraint storyline_analysis_jobs_id_check
    check (ordinary_analysis_job_id ~ '^ordinary-analysis-job:[a-f0-9]{64}$'),
  constraint storyline_analysis_jobs_schema_check
    check (schema_version = 'storylines-ordinary-analysis-job/1.0.0'),
  constraint storyline_analysis_jobs_version_check check (version between 0 and 9007199254740991),
  constraint storyline_analysis_jobs_status_check
    check (status in ('QUEUED', 'RUNNING', 'PAUSED', 'READY', 'FAILED', 'RECOVERY_REQUIRED')),
  constraint storyline_analysis_jobs_request_check check ((
    jsonb_typeof(request) = 'object'
    and request ?& array['schema', 'public', 'binding']
    and request - array['schema', 'public', 'binding'] = '{}'::jsonb
    and jsonb_typeof(request -> 'schema') = 'string'
    and request ->> 'schema' = 'storylines-ordinary-analysis-job-request/1.0.0'
    and jsonb_typeof(request -> 'public') = 'object'
    and request -> 'public' ?& array['selection_key', 'request_nonce']
    and (request -> 'public') - array['selection_key', 'request_nonce'] = '{}'::jsonb
    and request #>> '{public,selection_key}' = selection_key
    and request #>> '{public,request_nonce}' = request_nonce
    and jsonb_typeof(request #> '{public,selection_key}') = 'string'
    and jsonb_typeof(request #> '{public,request_nonce}') = 'string'
    and selection_key ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    and request_nonce ~* '^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
    and jsonb_typeof(request -> 'binding') = 'object'
    and request -> 'binding' ?& array['host_id', 'source_bundle_id',
      'extraction_profile_identity', 'source_audit_profile_identity', 'runner_version',
      'provider_settings_digest']
    and (request -> 'binding') - array['host_id', 'source_bundle_id',
      'extraction_profile_identity', 'source_audit_profile_identity', 'runner_version',
      'provider_settings_digest'] = '{}'::jsonb
    and request #>> '{binding,host_id}' = host_id
    and jsonb_typeof(request #> '{binding,host_id}') = 'string'
    and jsonb_typeof(request #> '{binding,source_bundle_id}') = 'string'
    and jsonb_typeof(request #> '{binding,runner_version}') = 'string'
    and jsonb_typeof(request #> '{binding,provider_settings_digest}') = 'string'
    and host_id ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    and request #>> '{binding,source_bundle_id}' ~ '^local-source-bundle:[a-f0-9]{64}$'
    and request #>> '{binding,provider_settings_digest}' ~ '^[a-f0-9]{64}$'
    and request #>> '{binding,runner_version}' ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    and jsonb_typeof(request #> '{binding,extraction_profile_identity}') = 'object'
    and request #> '{binding,extraction_profile_identity}'
      ?& array['profile_id', 'version', 'contract_version', 'digest']
    and (request #> '{binding,extraction_profile_identity}')
      - array['profile_id', 'version', 'contract_version', 'digest'] = '{}'::jsonb
    and request #>> '{binding,extraction_profile_identity,profile_id}'
      ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    and request #>> '{binding,extraction_profile_identity,version}'
      ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    and request #>> '{binding,extraction_profile_identity,contract_version}'
      ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    and request #>> '{binding,extraction_profile_identity,digest}' ~ '^[a-f0-9]{64}$'
    and jsonb_typeof(request #> '{binding,extraction_profile_identity,profile_id}') = 'string'
    and jsonb_typeof(request #> '{binding,extraction_profile_identity,version}') = 'string'
    and jsonb_typeof(request #> '{binding,extraction_profile_identity,contract_version}') = 'string'
    and jsonb_typeof(request #> '{binding,extraction_profile_identity,digest}') = 'string'
    and jsonb_typeof(request #> '{binding,source_audit_profile_identity}') = 'object'
    and request #> '{binding,source_audit_profile_identity}'
      ?& array['profile_id', 'version', 'contract_version', 'digest']
    and (request #> '{binding,source_audit_profile_identity}')
      - array['profile_id', 'version', 'contract_version', 'digest'] = '{}'::jsonb
    and request #>> '{binding,source_audit_profile_identity,profile_id}'
      ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    and request #>> '{binding,source_audit_profile_identity,version}'
      ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    and request #>> '{binding,source_audit_profile_identity,contract_version}'
      ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    and request #>> '{binding,source_audit_profile_identity,digest}' ~ '^[a-f0-9]{64}$'
    and jsonb_typeof(request #> '{binding,source_audit_profile_identity,profile_id}') = 'string'
    and jsonb_typeof(request #> '{binding,source_audit_profile_identity,version}') = 'string'
    and jsonb_typeof(request #> '{binding,source_audit_profile_identity,contract_version}') = 'string'
    and jsonb_typeof(request #> '{binding,source_audit_profile_identity,digest}') = 'string'
  ) is true),
  constraint storyline_analysis_jobs_state_check check ((
    (status = 'QUEUED' and claim is null and outcome is null)
    or (status = 'RUNNING' and outcome is null
      and jsonb_typeof(claim) = 'object'
      and claim ?& array['claim_token', 'worker_id', 'host_id', 'provider_timeout_ms',
        'claimed_at', 'lease_expires_at']
      and claim - array['claim_token', 'worker_id', 'host_id', 'provider_timeout_ms',
        'claimed_at', 'lease_expires_at'] = '{}'::jsonb
      and jsonb_typeof(claim -> 'claim_token') = 'string'
      and jsonb_typeof(claim -> 'worker_id') = 'string'
      and jsonb_typeof(claim -> 'host_id') = 'string'
      and jsonb_typeof(claim -> 'provider_timeout_ms') = 'number'
      and jsonb_typeof(claim -> 'claimed_at') = 'string'
      and jsonb_typeof(claim -> 'lease_expires_at') = 'string'
      and claim ->> 'claim_token' ~* '^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
      and claim ->> 'worker_id' ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
      and claim ->> 'host_id' = host_id
      and claim ->> 'provider_timeout_ms' ~ '^[1-9][0-9]*$'
      and (claim ->> 'provider_timeout_ms')::numeric <= 9007199254740991
      and claim ->> 'claimed_at' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
      and claim ->> 'lease_expires_at' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
      and (claim ->> 'lease_expires_at')::timestamptz > (claim ->> 'claimed_at')::timestamptz
        + (((claim ->> 'provider_timeout_ms')::bigint + 30000)::text || ' milliseconds')::interval)
    or (status = 'READY' and claim is null and jsonb_typeof(outcome) = 'object'
      and outcome ?& array['analysis_run_id', 'analysis_snapshot_id', 'candidate_source_audit_id',
        'completed_source_units', 'total_source_units']
      and outcome - array['analysis_run_id', 'analysis_snapshot_id', 'candidate_source_audit_id',
        'completed_source_units', 'total_source_units'] = '{}'::jsonb
      and jsonb_typeof(outcome -> 'analysis_run_id') = 'string'
      and jsonb_typeof(outcome -> 'analysis_snapshot_id') = 'string'
      and jsonb_typeof(outcome -> 'candidate_source_audit_id') = 'string'
      and jsonb_typeof(outcome -> 'completed_source_units') = 'number'
      and jsonb_typeof(outcome -> 'total_source_units') = 'number'
      and outcome ->> 'analysis_run_id' ~ '^analysis-run:[a-f0-9]{64}$'
      and outcome ->> 'analysis_snapshot_id' ~ '^analysis-snapshot:[a-f0-9]{64}$'
      and outcome ->> 'candidate_source_audit_id' ~ '^candidate-source-audit:[a-f0-9]{64}$'
      and outcome ->> 'completed_source_units' ~ '^[1-9][0-9]*$'
      and outcome ->> 'completed_source_units' = outcome ->> 'total_source_units'
      and (outcome ->> 'total_source_units')::numeric <= 9007199254740991)
    or (status = 'FAILED' and claim is null and jsonb_typeof(outcome) = 'object'
      and outcome ?& array['code'] and outcome - array['code'] = '{}'::jsonb
      and jsonb_typeof(outcome -> 'code') = 'string'
      and outcome ->> 'code' in ('ORDINARY_ANALYSIS_BINDING_DRIFT',
        'ORDINARY_ANALYSIS_INPUT_INVALID', 'ORDINARY_ANALYSIS_RUN_FAILED'))
    or (status = 'RECOVERY_REQUIRED' and claim is null and jsonb_typeof(outcome) = 'object'
      and outcome ?& array['code'] and outcome - array['code'] = '{}'::jsonb
      and jsonb_typeof(outcome -> 'code') = 'string'
      and outcome ->> 'code' in ('ORDINARY_ANALYSIS_LEASE_EXPIRED',
        'ORDINARY_ANALYSIS_LOCK_ACTIVE', 'ORDINARY_ANALYSIS_LOCK_UNSAFE',
        'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN', 'ORDINARY_ANALYSIS_SAVED_RUN_ACTIVE'))
    or (status = 'PAUSED' and claim is null and jsonb_typeof(outcome) = 'object'
      and outcome ?& array['code', 'completed_source_units', 'total_source_units']
      and outcome - array['code', 'completed_source_units', 'total_source_units'] = '{}'::jsonb
      and jsonb_typeof(outcome -> 'code') = 'string'
      and jsonb_typeof(outcome -> 'completed_source_units') = 'number'
      and jsonb_typeof(outcome -> 'total_source_units') = 'number'
      and outcome ->> 'code' = 'ORDINARY_ANALYSIS_CLEAN_PAUSE'
      and outcome ->> 'completed_source_units' ~ '^(0|[1-9][0-9]*)$'
      and outcome ->> 'total_source_units' ~ '^(0|[1-9][0-9]*)$'
      and (outcome ->> 'completed_source_units')::numeric <= (outcome ->> 'total_source_units')::numeric
      and (outcome ->> 'total_source_units')::numeric <= 9007199254740991)
  ) is true)
);

alter table public.storyline_analysis_jobs enable row level security;

create index if not exists storyline_analysis_jobs_claimable_idx
  on public.storyline_analysis_jobs (host_id, created_at, ordinary_analysis_job_id)
  where status in ('QUEUED', 'PAUSED');

create or replace function public.storyline_analysis_job_immutable_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.ordinary_analysis_job_id is distinct from old.ordinary_analysis_job_id
    or new.schema_version is distinct from old.schema_version
    or new.selection_key is distinct from old.selection_key
    or new.request_nonce is distinct from old.request_nonce
    or new.host_id is distinct from old.host_id
    or new.request is distinct from old.request
    or new.created_at is distinct from old.created_at
  then
    raise exception 'ORDINARY_ANALYSIS_JOB_BINDING_IMMUTABLE' using errcode = '22023';
  end if;
  return new;
end;
$$;

create or replace function public.storyline_recover_expired_analysis_job(
  p_ordinary_analysis_job_id text,
  p_expected_version bigint,
  p_claim_token text
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved public.storyline_analysis_jobs%rowtype;
  recovered_at timestamptz;
begin
  if p_ordinary_analysis_job_id is null or p_expected_version is null or p_claim_token is null
    or p_ordinary_analysis_job_id !~ '^ordinary-analysis-job:[a-f0-9]{64}$'
    or p_expected_version < 1
    or p_claim_token !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
  then
    raise exception 'ORDINARY_ANALYSIS_JOB_RECOVERY_INVALID' using errcode = '22023';
  end if;
  select * into saved from public.storyline_analysis_jobs
    where ordinary_analysis_job_id = p_ordinary_analysis_job_id
      and status = 'RUNNING' and version = p_expected_version
      and claim ->> 'claim_token' = p_claim_token
    for update;
  recovered_at := clock_timestamp();
  if not found or (saved.claim ->> 'lease_expires_at')::timestamptz > recovered_at then
    raise exception 'ORDINARY_ANALYSIS_JOB_RECOVERY_NOT_AVAILABLE' using errcode = '40001';
  end if;
  update public.storyline_analysis_jobs
    set status = 'RECOVERY_REQUIRED', version = version + 1, updated_at = recovered_at,
      claim = null, outcome = jsonb_build_object('code', 'ORDINARY_ANALYSIS_LEASE_EXPIRED')
    where ordinary_analysis_job_id = p_ordinary_analysis_job_id returning * into saved;
  return jsonb_build_object('schema', saved.schema_version,
    'ordinary_analysis_job_id', saved.ordinary_analysis_job_id, 'request', saved.request,
    'status', saved.status, 'version', saved.version,
    'created_at', to_char(saved.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updated_at', to_char(saved.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'claim', saved.claim, 'outcome', saved.outcome);
end;
$$;

create or replace function public.storyline_recover_next_expired_analysis_job(
  p_host_id text
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved public.storyline_analysis_jobs%rowtype;
  recovered_at timestamptz;
begin
  if p_host_id is null
    or p_host_id !~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
  then
    raise exception 'ORDINARY_ANALYSIS_JOB_RECOVERY_INVALID' using errcode = '22023';
  end if;

  recovered_at := clock_timestamp();
  select * into saved
    from public.storyline_analysis_jobs candidate
    where candidate.host_id = p_host_id
      and candidate.status = 'RUNNING'
      and (candidate.claim ->> 'lease_expires_at')::timestamptz <= recovered_at
    order by (candidate.claim ->> 'lease_expires_at')::timestamptz,
      candidate.created_at, candidate.ordinary_analysis_job_id
    for update skip locked
    limit 1;
  if not found then return null; end if;

  recovered_at := clock_timestamp();
  if (saved.claim ->> 'lease_expires_at')::timestamptz > recovered_at then
    return null;
  end if;

  update public.storyline_analysis_jobs
    set status = 'RECOVERY_REQUIRED', version = version + 1, updated_at = recovered_at,
      claim = null, outcome = jsonb_build_object('code', 'ORDINARY_ANALYSIS_LEASE_EXPIRED')
    where ordinary_analysis_job_id = saved.ordinary_analysis_job_id
      and status = 'RUNNING'
      and version = saved.version
      and claim ->> 'claim_token' = saved.claim ->> 'claim_token'
      and (claim ->> 'lease_expires_at')::timestamptz <= recovered_at
    returning * into saved;
  if not found then
    raise exception 'ORDINARY_ANALYSIS_JOB_RECOVERY_NOT_AVAILABLE' using errcode = '40001';
  end if;

  return jsonb_build_object('schema', saved.schema_version,
    'ordinary_analysis_job_id', saved.ordinary_analysis_job_id, 'request', saved.request,
    'status', saved.status, 'version', saved.version,
    'created_at', to_char(saved.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updated_at', to_char(saved.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'claim', saved.claim, 'outcome', saved.outcome);
end;
$$;

drop trigger if exists storyline_analysis_job_immutable_guard
  on public.storyline_analysis_jobs;
create trigger storyline_analysis_job_immutable_guard
  before update on public.storyline_analysis_jobs
  for each row execute function public.storyline_analysis_job_immutable_guard();

create or replace function public.storyline_ensure_analysis_job(p_job jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved public.storyline_analysis_jobs%rowtype;
begin
  if p_job is null
    or jsonb_typeof(p_job) <> 'object'
    or not (p_job ?& array['schema', 'ordinary_analysis_job_id', 'request', 'status', 'version',
      'created_at', 'updated_at', 'claim', 'outcome'])
    or p_job - array['schema', 'ordinary_analysis_job_id', 'request', 'status', 'version',
      'created_at', 'updated_at', 'claim', 'outcome'] <> '{}'::jsonb
    or p_job ->> 'schema' <> 'storylines-ordinary-analysis-job/1.0.0'
    or (p_job ->> 'ordinary_analysis_job_id') !~ '^ordinary-analysis-job:[a-f0-9]{64}$'
    or jsonb_typeof(p_job -> 'request') <> 'object'
    or not (p_job -> 'request' ?& array['schema', 'public', 'binding'])
    or (p_job -> 'request') - array['schema', 'public', 'binding'] <> '{}'::jsonb
    or p_job #>> '{request,schema}' <> 'storylines-ordinary-analysis-job-request/1.0.0'
    or jsonb_typeof(p_job #> '{request,public}') <> 'object'
    or not (p_job #> '{request,public}' ?& array['selection_key', 'request_nonce'])
    or (p_job #> '{request,public}') - array['selection_key', 'request_nonce'] <> '{}'::jsonb
    or (p_job #>> '{request,public,selection_key}') !~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    or (p_job #>> '{request,public,request_nonce}') !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
    or jsonb_typeof(p_job #> '{request,binding}') <> 'object'
    or not (p_job #> '{request,binding}' ?& array['host_id', 'source_bundle_id',
      'extraction_profile_identity', 'source_audit_profile_identity', 'runner_version',
      'provider_settings_digest'])
    or (p_job #> '{request,binding}') - array['host_id', 'source_bundle_id',
      'extraction_profile_identity', 'source_audit_profile_identity', 'runner_version',
      'provider_settings_digest'] <> '{}'::jsonb
    or (p_job #>> '{request,binding,host_id}') !~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    or (p_job #>> '{request,binding,source_bundle_id}') !~ '^local-source-bundle:[a-f0-9]{64}$'
    or (p_job #>> '{request,binding,provider_settings_digest}') !~ '^[a-f0-9]{64}$'
    or (p_job ->> 'status') <> 'QUEUED'
    or (p_job ->> 'version') <> '0'
    or p_job -> 'claim' <> 'null'::jsonb
    or p_job -> 'outcome' <> 'null'::jsonb
    or (p_job ->> 'created_at') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
    or p_job ->> 'updated_at' <> p_job ->> 'created_at'
    or jsonb_typeof(p_job -> 'ordinary_analysis_job_id') <> 'string'
    or jsonb_typeof(p_job -> 'status') <> 'string'
    or jsonb_typeof(p_job -> 'version') <> 'number'
    or jsonb_typeof(p_job -> 'created_at') <> 'string'
    or jsonb_typeof(p_job -> 'updated_at') <> 'string'
  then
    raise exception 'ORDINARY_ANALYSIS_JOB_INPUT_INVALID' using errcode = '22023';
  end if;

  insert into public.storyline_analysis_jobs (
    ordinary_analysis_job_id, schema_version, selection_key, request_nonce, host_id, request,
    status, version, created_at, updated_at, claim, outcome
  ) values (
    p_job ->> 'ordinary_analysis_job_id', p_job ->> 'schema',
    p_job #>> '{request,public,selection_key}', p_job #>> '{request,public,request_nonce}',
    p_job #>> '{request,binding,host_id}', p_job -> 'request', p_job ->> 'status',
    (p_job ->> 'version')::bigint, (p_job ->> 'created_at')::timestamptz,
    (p_job ->> 'updated_at')::timestamptz, null, null
  ) on conflict do nothing;

  select * into saved
    from public.storyline_analysis_jobs
    where selection_key = p_job #>> '{request,public,selection_key}'
      and request_nonce = p_job #>> '{request,public,request_nonce}';
  if not found then
    raise exception 'ORDINARY_ANALYSIS_JOB_ID_CONFLICT' using errcode = '23505';
  end if;
  if saved.ordinary_analysis_job_id <> p_job ->> 'ordinary_analysis_job_id'
    or saved.schema_version <> p_job ->> 'schema'
    or saved.request is distinct from p_job -> 'request'
    or saved.host_id <> p_job #>> '{request,binding,host_id}'
  then
    raise exception 'ORDINARY_ANALYSIS_JOB_PUBLIC_KEY_CONFLICT' using errcode = '23505';
  end if;
  return jsonb_build_object(
    'schema', saved.schema_version,
    'ordinary_analysis_job_id', saved.ordinary_analysis_job_id,
    'request', saved.request,
    'status', saved.status,
    'version', saved.version,
    'created_at', to_char(saved.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updated_at', to_char(saved.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'claim', saved.claim,
    'outcome', saved.outcome
  );
end;
$$;

create or replace function public.storyline_claim_analysis_job(
  p_host_id text,
  p_worker_id text,
  p_provider_timeout_ms bigint,
  p_claim_token text,
  p_claimed_at timestamptz,
  p_lease_expires_at timestamptz
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved public.storyline_analysis_jobs%rowtype;
  claimed_database_at timestamptz;
begin
  claimed_database_at := clock_timestamp();
  if p_host_id is null or p_worker_id is null or p_provider_timeout_ms is null
    or p_claim_token is null or p_claimed_at is null or p_lease_expires_at is null
    or p_host_id !~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    or p_worker_id !~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    or p_provider_timeout_ms <= 0
    or p_claimed_at < claimed_database_at - interval '30 seconds'
    or p_claimed_at > claimed_database_at + interval '30 seconds'
    or p_claim_token !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
    or p_lease_expires_at <= p_claimed_at
      + ((p_provider_timeout_ms + 30000)::text || ' milliseconds')::interval
    or p_lease_expires_at <= claimed_database_at
      + ((p_provider_timeout_ms + 30000)::text || ' milliseconds')::interval
  then
    raise exception 'ORDINARY_ANALYSIS_JOB_CLAIM_INVALID' using errcode = '22023';
  end if;

  update public.storyline_analysis_jobs
    set status = 'RUNNING',
        version = version + 1,
        updated_at = p_claimed_at,
        claim = jsonb_build_object(
          'claim_token', p_claim_token,
          'worker_id', p_worker_id,
          'host_id', p_host_id,
          'provider_timeout_ms', p_provider_timeout_ms,
          'claimed_at', to_char(p_claimed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'lease_expires_at', to_char(p_lease_expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        ),
        outcome = null
    where ordinary_analysis_job_id = (
      select candidate.ordinary_analysis_job_id
      from public.storyline_analysis_jobs candidate
      where candidate.host_id = p_host_id
        and candidate.status in ('QUEUED', 'PAUSED')
      order by candidate.created_at, candidate.ordinary_analysis_job_id
      for update skip locked
      limit 1
    )
    returning * into saved;
  if not found then return null; end if;
  return jsonb_build_object(
    'schema', saved.schema_version,
    'ordinary_analysis_job_id', saved.ordinary_analysis_job_id,
    'request', saved.request,
    'status', saved.status,
    'version', saved.version,
    'created_at', to_char(saved.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updated_at', to_char(saved.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'claim', saved.claim,
    'outcome', saved.outcome
  );
end;
$$;

create or replace function public.storyline_compare_and_swap_analysis_job_claim(
  p_ordinary_analysis_job_id text,
  p_expected_version bigint,
  p_claim_token text,
  p_must_be_unexpired_at timestamptz,
  p_patch jsonb
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved public.storyline_analysis_jobs%rowtype;
  renewal boolean;
  final_status text;
  final_outcome jsonb;
begin
  if p_ordinary_analysis_job_id is null or p_expected_version is null
    or p_claim_token is null or p_must_be_unexpired_at is null or p_patch is null
    or p_ordinary_analysis_job_id !~ '^ordinary-analysis-job:[a-f0-9]{64}$'
    or p_expected_version < 1
    or p_claim_token !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
    or jsonb_typeof(p_patch) <> 'object'
  then
    raise exception 'ORDINARY_ANALYSIS_JOB_PATCH_INVALID' using errcode = '22023';
  end if;
  renewal := p_patch ?& array['updated_at', 'claim']
    and p_patch - array['updated_at', 'claim'] = '{}'::jsonb;
  if not renewal and not (p_patch ?& array['status', 'updated_at', 'claim', 'outcome']
    and p_patch - array['status', 'updated_at', 'claim', 'outcome'] = '{}'::jsonb) then
    raise exception 'ORDINARY_ANALYSIS_JOB_PATCH_INVALID' using errcode = '22023';
  end if;
  if (p_patch ->> 'updated_at') <> to_char(p_must_be_unexpired_at at time zone 'UTC',
    'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    or jsonb_typeof(p_patch -> 'updated_at') <> 'string' then
    raise exception 'ORDINARY_ANALYSIS_JOB_PATCH_INVALID' using errcode = '22023';
  end if;

  select * into saved
    from public.storyline_analysis_jobs
    where ordinary_analysis_job_id = p_ordinary_analysis_job_id
      and status = 'RUNNING'
      and version = p_expected_version
      and claim ->> 'claim_token' = p_claim_token
      and (claim ->> 'lease_expires_at')::timestamptz > p_must_be_unexpired_at
      and (claim ->> 'lease_expires_at')::timestamptz > clock_timestamp()
    for update;
  if not found then
    raise exception 'ORDINARY_ANALYSIS_JOB_STALE_OR_EXPIRED_CLAIM' using errcode = '40001';
  end if;
  if (saved.claim ->> 'lease_expires_at')::timestamptz <= clock_timestamp() then
    raise exception 'ORDINARY_ANALYSIS_JOB_STALE_OR_EXPIRED_CLAIM' using errcode = '40001';
  end if;

  if renewal then
    if jsonb_typeof(p_patch -> 'claim') <> 'object'
      or not (p_patch -> 'claim' ?& array['claim_token', 'worker_id', 'host_id',
        'provider_timeout_ms', 'claimed_at', 'lease_expires_at'])
      or (p_patch -> 'claim') - array['claim_token', 'worker_id', 'host_id',
        'provider_timeout_ms', 'claimed_at', 'lease_expires_at'] <> '{}'::jsonb
      or jsonb_typeof(p_patch #> '{claim,claim_token}') <> 'string'
      or jsonb_typeof(p_patch #> '{claim,worker_id}') <> 'string'
      or jsonb_typeof(p_patch #> '{claim,host_id}') <> 'string'
      or jsonb_typeof(p_patch #> '{claim,provider_timeout_ms}') <> 'number'
      or jsonb_typeof(p_patch #> '{claim,claimed_at}') <> 'string'
      or jsonb_typeof(p_patch #> '{claim,lease_expires_at}') <> 'string'
      or p_patch #>> '{claim,claim_token}' <> saved.claim ->> 'claim_token'
      or p_patch #>> '{claim,worker_id}' <> saved.claim ->> 'worker_id'
      or p_patch #>> '{claim,host_id}' <> saved.claim ->> 'host_id'
      or p_patch #>> '{claim,provider_timeout_ms}' <> saved.claim ->> 'provider_timeout_ms'
      or p_patch #>> '{claim,claimed_at}' <> saved.claim ->> 'claimed_at'
      or (p_patch #>> '{claim,lease_expires_at}')::timestamptz <= p_must_be_unexpired_at
        + (((saved.claim ->> 'provider_timeout_ms')::bigint + 30000)::text || ' milliseconds')::interval
      or (p_patch #>> '{claim,lease_expires_at}')::timestamptz <= clock_timestamp()
        + (((saved.claim ->> 'provider_timeout_ms')::bigint + 30000)::text || ' milliseconds')::interval
    then
      raise exception 'ORDINARY_ANALYSIS_JOB_PATCH_INVALID' using errcode = '22023';
    end if;
    update public.storyline_analysis_jobs
      set version = version + 1,
          updated_at = p_must_be_unexpired_at,
          claim = p_patch -> 'claim'
      where ordinary_analysis_job_id = p_ordinary_analysis_job_id
      returning * into saved;
  else
    final_status := p_patch ->> 'status';
    final_outcome := p_patch -> 'outcome';
    if p_patch -> 'claim' <> 'null'::jsonb
      or final_status not in ('PAUSED', 'READY', 'FAILED', 'RECOVERY_REQUIRED')
      or jsonb_typeof(p_patch -> 'status') <> 'string'
      or jsonb_typeof(final_outcome) <> 'object'
      or (final_status = 'READY' and not (
        final_outcome ?& array['analysis_run_id', 'analysis_snapshot_id', 'candidate_source_audit_id',
          'completed_source_units', 'total_source_units']
        and final_outcome - array['analysis_run_id', 'analysis_snapshot_id', 'candidate_source_audit_id',
          'completed_source_units', 'total_source_units'] = '{}'::jsonb
        and jsonb_typeof(final_outcome -> 'analysis_run_id') = 'string'
        and jsonb_typeof(final_outcome -> 'analysis_snapshot_id') = 'string'
        and jsonb_typeof(final_outcome -> 'candidate_source_audit_id') = 'string'
        and jsonb_typeof(final_outcome -> 'completed_source_units') = 'number'
        and jsonb_typeof(final_outcome -> 'total_source_units') = 'number'
        and (final_outcome ->> 'analysis_run_id') ~ '^analysis-run:[a-f0-9]{64}$'
        and (final_outcome ->> 'analysis_snapshot_id') ~ '^analysis-snapshot:[a-f0-9]{64}$'
        and (final_outcome ->> 'candidate_source_audit_id') ~ '^candidate-source-audit:[a-f0-9]{64}$'
        and (final_outcome ->> 'completed_source_units') ~ '^[1-9][0-9]*$'
        and final_outcome ->> 'completed_source_units' = final_outcome ->> 'total_source_units'
        and (final_outcome ->> 'total_source_units')::numeric <= 9007199254740991
      ))
      or (final_status = 'FAILED' and not (
        final_outcome ?& array['code'] and final_outcome - array['code'] = '{}'::jsonb
        and jsonb_typeof(final_outcome -> 'code') = 'string'
        and final_outcome ->> 'code' in ('ORDINARY_ANALYSIS_BINDING_DRIFT',
          'ORDINARY_ANALYSIS_INPUT_INVALID', 'ORDINARY_ANALYSIS_RUN_FAILED')
      ))
      or (final_status = 'RECOVERY_REQUIRED' and not (
        final_outcome ?& array['code'] and final_outcome - array['code'] = '{}'::jsonb
        and jsonb_typeof(final_outcome -> 'code') = 'string'
        and final_outcome ->> 'code' in ('ORDINARY_ANALYSIS_LEASE_EXPIRED',
          'ORDINARY_ANALYSIS_LOCK_ACTIVE', 'ORDINARY_ANALYSIS_LOCK_UNSAFE',
          'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN', 'ORDINARY_ANALYSIS_SAVED_RUN_ACTIVE')
      ))
      or (final_status = 'PAUSED' and not (
        final_outcome ?& array['code', 'completed_source_units', 'total_source_units']
        and final_outcome - array['code', 'completed_source_units', 'total_source_units'] = '{}'::jsonb
        and jsonb_typeof(final_outcome -> 'code') = 'string'
        and jsonb_typeof(final_outcome -> 'completed_source_units') = 'number'
        and jsonb_typeof(final_outcome -> 'total_source_units') = 'number'
        and final_outcome ->> 'code' = 'ORDINARY_ANALYSIS_CLEAN_PAUSE'
        and (final_outcome ->> 'completed_source_units') ~ '^(0|[1-9][0-9]*)$'
        and (final_outcome ->> 'total_source_units') ~ '^(0|[1-9][0-9]*)$'
        and (final_outcome ->> 'completed_source_units')::numeric
          <= (final_outcome ->> 'total_source_units')::numeric
        and (final_outcome ->> 'total_source_units')::numeric <= 9007199254740991
      ))
    then
      raise exception 'ORDINARY_ANALYSIS_JOB_PATCH_INVALID' using errcode = '22023';
    end if;
    update public.storyline_analysis_jobs
      set status = final_status,
          version = version + 1,
          updated_at = p_must_be_unexpired_at,
          claim = null,
          outcome = final_outcome
      where ordinary_analysis_job_id = p_ordinary_analysis_job_id
      returning * into saved;
  end if;
  return jsonb_build_object(
    'schema', saved.schema_version,
    'ordinary_analysis_job_id', saved.ordinary_analysis_job_id,
    'request', saved.request,
    'status', saved.status,
    'version', saved.version,
    'created_at', to_char(saved.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updated_at', to_char(saved.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'claim', saved.claim,
    'outcome', saved.outcome
  );
end;
$$;

revoke all on table public.storyline_analysis_jobs from public, anon, authenticated, service_role;
grant select, insert, update on table public.storyline_analysis_jobs to service_role;

revoke all on function public.storyline_ensure_analysis_job(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.storyline_ensure_analysis_job(jsonb) to service_role;

revoke all on function public.storyline_claim_analysis_job(text, text, bigint, text, timestamptz, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.storyline_claim_analysis_job(text, text, bigint, text, timestamptz, timestamptz)
  to service_role;

revoke all on function public.storyline_compare_and_swap_analysis_job_claim(text, bigint, text, timestamptz, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.storyline_compare_and_swap_analysis_job_claim(text, bigint, text, timestamptz, jsonb)
  to service_role;

revoke all on function public.storyline_recover_expired_analysis_job(text, bigint, text)
  from public, anon, authenticated, service_role;
grant execute on function public.storyline_recover_expired_analysis_job(text, bigint, text)
  to service_role;

revoke all on function public.storyline_recover_next_expired_analysis_job(text)
  from public, anon, authenticated, service_role;
grant execute on function public.storyline_recover_next_expired_analysis_job(text)
  to service_role;

revoke all on function public.storyline_analysis_job_immutable_guard()
  from public, anon, authenticated, service_role;
