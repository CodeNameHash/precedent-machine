create or replace function public.storyline_claim_analysis_job_provider_uncertain_audit_retry(
  p_ordinary_analysis_job_id text,
  p_expected_version bigint,
  p_expected_request jsonb,
  p_claim jsonb
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved public.storyline_analysis_jobs%rowtype;
  claimed_database_at timestamptz;
  claimed_at timestamptz;
  lease_expires_at timestamptz;
  normalised_claim jsonb;
begin
  if p_ordinary_analysis_job_id is null
    or p_expected_version is null
    or p_expected_request is null
    or p_claim is null
    or p_ordinary_analysis_job_id !~ '^ordinary-analysis-job:[a-f0-9]{64}$'
    or p_expected_version < 1
    or jsonb_typeof(p_expected_request) <> 'object'
    or jsonb_typeof(p_claim) <> 'object'
    or not (p_claim ?& array['claim_token', 'worker_id', 'host_id',
      'provider_timeout_ms', 'claimed_at', 'lease_expires_at'])
    or p_claim - array['claim_token', 'worker_id', 'host_id', 'provider_timeout_ms',
      'claimed_at', 'lease_expires_at'] <> '{}'::jsonb
    or jsonb_typeof(p_claim -> 'claim_token') <> 'string'
    or jsonb_typeof(p_claim -> 'worker_id') <> 'string'
    or jsonb_typeof(p_claim -> 'host_id') <> 'string'
    or jsonb_typeof(p_claim -> 'provider_timeout_ms') <> 'number'
    or jsonb_typeof(p_claim -> 'claimed_at') <> 'string'
    or jsonb_typeof(p_claim -> 'lease_expires_at') <> 'string'
    or (p_claim ->> 'claim_token') !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
    or (p_claim ->> 'worker_id') !~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    or (p_claim ->> 'host_id') !~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    or p_claim ->> 'provider_timeout_ms' <> '600000'
    or (p_claim ->> 'claimed_at') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
    or (p_claim ->> 'lease_expires_at') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
  then
    raise exception 'ORDINARY_ANALYSIS_AUDIT_RETRY_CLAIM_INPUT_INVALID'
      using errcode = '22023';
  end if;

  begin
    claimed_at := (p_claim ->> 'claimed_at')::timestamptz;
    lease_expires_at := (p_claim ->> 'lease_expires_at')::timestamptz;
  exception when others then
    raise exception 'ORDINARY_ANALYSIS_AUDIT_RETRY_CLAIM_INPUT_INVALID'
      using errcode = '22023';
  end;

  if to_char(claimed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      <> p_claim ->> 'claimed_at'
    or to_char(lease_expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      <> p_claim ->> 'lease_expires_at'
    or lease_expires_at <> claimed_at + interval '660 seconds'
  then
    raise exception 'ORDINARY_ANALYSIS_AUDIT_RETRY_CLAIM_INPUT_INVALID'
      using errcode = '22023';
  end if;

  normalised_claim := jsonb_build_object(
    'claim_token', p_claim ->> 'claim_token',
    'worker_id', p_claim ->> 'worker_id',
    'host_id', p_claim ->> 'host_id',
    'provider_timeout_ms', 600000,
    'claimed_at', to_char(claimed_at at time zone 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'lease_expires_at', to_char(lease_expires_at at time zone 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );

  select * into saved
    from public.storyline_analysis_jobs
    where ordinary_analysis_job_id = p_ordinary_analysis_job_id
    for update;
  if not found then
    raise exception 'ORDINARY_ANALYSIS_AUDIT_RETRY_CLAIM_STATE_INVALID'
      using errcode = '40001';
  end if;

  if saved.status = 'RUNNING'
    and saved.version = p_expected_version + 1
    and saved.request is not distinct from p_expected_request
    and saved.claim is not distinct from normalised_claim
    and saved.outcome is null
  then
    return jsonb_build_object(
      'schema', saved.schema_version,
      'ordinary_analysis_job_id', saved.ordinary_analysis_job_id,
      'request', saved.request,
      'status', saved.status,
      'version', saved.version,
      'created_at', to_char(saved.created_at at time zone 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'updated_at', to_char(saved.updated_at at time zone 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'claim', saved.claim,
      'outcome', saved.outcome
    );
  end if;

  claimed_database_at := clock_timestamp();
  if claimed_at < claimed_database_at - interval '30 seconds'
    or claimed_at > claimed_database_at + interval '30 seconds'
    or lease_expires_at <= claimed_database_at + interval '630 seconds'
  then
    raise exception 'ORDINARY_ANALYSIS_AUDIT_RETRY_CLAIM_INPUT_INVALID'
      using errcode = '22023';
  end if;

  if saved.status <> 'RECOVERY_REQUIRED'
    or saved.version <> p_expected_version
    or saved.request is distinct from p_expected_request
    or saved.host_id <> p_claim ->> 'host_id'
    or saved.claim is not null
    or saved.outcome is distinct from
      jsonb_build_object('code', 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN')
  then
    raise exception 'ORDINARY_ANALYSIS_AUDIT_RETRY_CLAIM_STATE_INVALID'
      using errcode = '40001';
  end if;

  update public.storyline_analysis_jobs
    set status = 'RUNNING', version = version + 1, updated_at = claimed_at,
      claim = normalised_claim, outcome = null
    where ordinary_analysis_job_id = p_ordinary_analysis_job_id
      and status = 'RECOVERY_REQUIRED'
      and version = p_expected_version
      and request is not distinct from p_expected_request
      and host_id = p_claim ->> 'host_id'
      and claim is null
      and outcome is not distinct from
        jsonb_build_object('code', 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN')
    returning * into saved;
  if not found then
    raise exception 'ORDINARY_ANALYSIS_AUDIT_RETRY_CLAIM_STATE_INVALID'
      using errcode = '40001';
  end if;

  return jsonb_build_object(
    'schema', saved.schema_version,
    'ordinary_analysis_job_id', saved.ordinary_analysis_job_id,
    'request', saved.request,
    'status', saved.status,
    'version', saved.version,
    'created_at', to_char(saved.created_at at time zone 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updated_at', to_char(saved.updated_at at time zone 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'claim', saved.claim,
    'outcome', saved.outcome
  );
end;
$$;

revoke all on function public.storyline_claim_analysis_job_provider_uncertain_audit_retry(
  text, bigint, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.storyline_claim_analysis_job_provider_uncertain_audit_retry(
  text, bigint, jsonb, jsonb) to service_role;
