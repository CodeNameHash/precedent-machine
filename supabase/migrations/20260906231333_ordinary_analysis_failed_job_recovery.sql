create or replace function public.storyline_analysis_job_request_valid(
  p_schema_version text, p_selection_key text, p_request_nonce text, p_host_id text, p_request jsonb)
returns boolean language plpgsql immutable security invoker set search_path = '' as $$
declare
  binding jsonb := p_request->'binding';
  public_request jsonb := p_request->'public';
  identity jsonb;
  expected_public_keys text[] := array['selection_key','request_nonce'];
  expected_binding_keys text[] := array['host_id','source_bundle_id','extraction_profile_identity',
    'source_audit_profile_identity','runner_version','provider_settings_digest'];
begin
  if p_schema_version = 'storylines-ordinary-analysis-job/1.2.0' then
    expected_public_keys := array_append(expected_public_keys, 'retry_of_job_id');
    expected_binding_keys := array_append(expected_binding_keys, 'assessment_partition');
  elsif p_schema_version = 'storylines-ordinary-analysis-job/1.1.0' then
    expected_binding_keys := array_append(expected_binding_keys, 'assessment_partition');
  elsif p_schema_version <> 'storylines-ordinary-analysis-job/1.0.0' then return false;
  end if;
  if (jsonb_typeof(p_request) = 'object' and p_request ?& array['schema','public','binding']
    and jsonb_typeof(p_request->'schema') = 'string'
    and jsonb_typeof(public_request) = 'object' and public_request ?& expected_public_keys
    and jsonb_typeof(public_request->'selection_key') = 'string'
    and jsonb_typeof(public_request->'request_nonce') = 'string'
    and jsonb_typeof(binding) = 'object' and binding ?& expected_binding_keys
    and jsonb_typeof(binding->'host_id') = 'string'
    and jsonb_typeof(binding->'source_bundle_id') = 'string'
    and jsonb_typeof(binding->'runner_version') = 'string'
    and jsonb_typeof(binding->'provider_settings_digest') = 'string') is not true then
    return false;
  end if;
  if jsonb_typeof(p_request) <> 'object'
    or p_request - array['schema','public','binding'] <> '{}'::jsonb
    or p_request->>'schema' <> replace(p_schema_version, '-job/', '-job-request/')
    or jsonb_typeof(public_request) <> 'object'
    or public_request - expected_public_keys <> '{}'::jsonb
    or not (public_request ?& expected_public_keys)
    or public_request->>'selection_key' <> p_selection_key
    or public_request->>'request_nonce' <> p_request_nonce
    or p_selection_key !~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    or p_request_nonce !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
    or (p_schema_version = 'storylines-ordinary-analysis-job/1.2.0'
      and (jsonb_typeof(public_request->'retry_of_job_id') <> 'string'
        or public_request->>'retry_of_job_id' !~ '^ordinary-analysis-job:[a-f0-9]{64}$'))
    or jsonb_typeof(binding) <> 'object' or not (binding ?& expected_binding_keys)
    or binding - expected_binding_keys <> '{}'::jsonb or binding->>'host_id' <> p_host_id
    or p_host_id !~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    or binding->>'source_bundle_id' !~ '^local-source-bundle:[a-f0-9]{64}$'
    or binding->>'runner_version' !~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    or binding->>'provider_settings_digest' !~ '^[a-f0-9]{64}$'
    or (p_schema_version <> 'storylines-ordinary-analysis-job/1.0.0'
      and (jsonb_typeof(binding->'assessment_partition') <> 'string'
        or binding->>'assessment_partition' not in ('DEVELOPMENT','EVALUATION'))) then return false;
  end if;
  foreach identity slice 0 in array array[binding->'extraction_profile_identity',
    binding->'source_audit_profile_identity'] loop
    if (jsonb_typeof(identity) = 'object'
      and identity - array['profile_id','version','contract_version','digest'] = '{}'::jsonb
      and identity ?& array['profile_id','version','contract_version','digest']
      and jsonb_typeof(identity->'profile_id') = 'string'
      and jsonb_typeof(identity->'version') = 'string'
      and jsonb_typeof(identity->'contract_version') = 'string'
      and jsonb_typeof(identity->'digest') = 'string'
      and identity->>'profile_id' ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
      and identity->>'version' ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
      and identity->>'contract_version' ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
      and identity->>'digest' ~ '^[a-f0-9]{64}$') is not true then return false;
    end if;
  end loop;
  return true;
exception when others then return false;
end;
$$;

revoke all on function public.storyline_analysis_job_request_valid(text,text,text,text,jsonb)
  from public, anon, authenticated;
grant execute on function public.storyline_analysis_job_request_valid(text,text,text,text,jsonb)
  to service_role;

alter table public.storyline_analysis_jobs
  add column retry_of_job_id text generated always as
    (request#>>'{public,retry_of_job_id}') stored;

alter table public.storyline_analysis_jobs
  add constraint storyline_analysis_jobs_retry_parent_check check
    (retry_of_job_id is null or retry_of_job_id ~ '^ordinary-analysis-job:[a-f0-9]{64}$'),
  add constraint storyline_analysis_jobs_retry_parent_fk foreign key (retry_of_job_id)
    references public.storyline_analysis_jobs(ordinary_analysis_job_id),
  drop constraint storyline_analysis_jobs_schema_check,
  drop constraint storyline_analysis_jobs_request_check;

alter table public.storyline_analysis_jobs
  add constraint storyline_analysis_jobs_schema_check check (schema_version in (
    'storylines-ordinary-analysis-job/1.0.0', 'storylines-ordinary-analysis-job/1.1.0',
    'storylines-ordinary-analysis-job/1.2.0')),
  add constraint storyline_analysis_jobs_request_check check
    (public.storyline_analysis_job_request_valid(
      schema_version, selection_key, request_nonce, host_id, request) is true);

create unique index storyline_analysis_jobs_one_retry_per_parent
  on public.storyline_analysis_jobs(retry_of_job_id) where retry_of_job_id is not null;

create or replace function public.storyline_retry_failed_analysis_job(
  p_ordinary_source_intake_id text, p_failed_job_id text, p_request_nonce text,
  p_requested_at timestamptz, p_proposed_job jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  intake public.storyline_source_intakes%rowtype;
  parent public.storyline_analysis_jobs%rowtype;
  saved public.storyline_analysis_jobs%rowtype;
  parent_depth integer;
begin
  if (p_ordinary_source_intake_id ~ '^ordinary-source-intake:[a-f0-9]{64}$'
    and p_failed_job_id ~ '^ordinary-analysis-job:[a-f0-9]{64}$'
    and p_request_nonce ~* '^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
    and p_requested_at is not null and jsonb_typeof(p_proposed_job) = 'object'
    and p_proposed_job ?& array['schema','ordinary_analysis_job_id','request','status','version',
      'created_at','updated_at','claim','outcome']
    and p_proposed_job - array['schema','ordinary_analysis_job_id','request','status','version',
      'created_at','updated_at','claim','outcome'] = '{}'::jsonb) is not true then
    raise exception 'ORDINARY_ANALYSIS_JOB_RETRY_INPUT_INVALID' using errcode = '22023';
  end if;
  select * into intake from public.storyline_source_intakes
    where ordinary_source_intake_id = p_ordinary_source_intake_id for update;
  if not found or intake.status <> 'ANALYSIS_ENQUEUED' or intake.analysis_job_id is null then
    raise exception 'ORDINARY_ANALYSIS_JOB_RETRY_INTAKE_INVALID' using errcode = '22023';
  end if;
  select * into parent from public.storyline_analysis_jobs
    where ordinary_analysis_job_id = p_failed_job_id for update;
  if not found or parent.status <> 'FAILED'
    or parent.outcome <> '{"code":"ORDINARY_ANALYSIS_RUN_FAILED"}'::jsonb then
    raise exception 'ORDINARY_ANALYSIS_JOB_RETRY_PARENT_INVALID' using errcode = '22023';
  end if;
  with recursive chain(job_id, depth) as (
    select intake.analysis_job_id, 0
    union all
    select child.ordinary_analysis_job_id, chain.depth + 1 from chain
      join public.storyline_analysis_jobs child on child.retry_of_job_id = chain.job_id
      where chain.depth < 16
  ) select depth into parent_depth from chain where job_id = p_failed_job_id;
  if parent_depth is null then
    raise exception 'ORDINARY_ANALYSIS_JOB_RETRY_SCOPE_INVALID' using errcode = '22023';
  end if;
  select * into saved from public.storyline_analysis_jobs
    where retry_of_job_id = p_failed_job_id;
  if found then
    if saved.request#>>'{public,request_nonce}' = p_request_nonce
      and saved.ordinary_analysis_job_id = p_proposed_job->>'ordinary_analysis_job_id'
      and saved.request = p_proposed_job->'request' then
      return jsonb_build_object('schema',saved.schema_version,
        'ordinary_analysis_job_id',saved.ordinary_analysis_job_id,'request',saved.request,
        'status',saved.status,'version',saved.version,
        'created_at',to_char(saved.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'updated_at',to_char(saved.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'claim',saved.claim,'outcome',saved.outcome);
    end if;
    raise exception 'ORDINARY_ANALYSIS_JOB_RETRY_CONFLICT' using errcode = '23505';
  end if;
  if parent_depth >= 16 then
    raise exception 'ORDINARY_ANALYSIS_JOB_RETRY_DEPTH_EXCEEDED' using errcode = '22023';
  end if;
  if (jsonb_typeof(p_proposed_job->'schema') = 'string'
    and p_proposed_job->>'schema' = 'storylines-ordinary-analysis-job/1.2.0'
    and jsonb_typeof(p_proposed_job->'ordinary_analysis_job_id') = 'string'
    and p_proposed_job->>'ordinary_analysis_job_id' ~ '^ordinary-analysis-job:[a-f0-9]{64}$'
    and jsonb_typeof(p_proposed_job->'request') = 'object'
    and p_proposed_job#>>'{request,schema}' = 'storylines-ordinary-analysis-job-request/1.2.0'
    and jsonb_typeof(p_proposed_job#>'{request,public,retry_of_job_id}') = 'string'
    and p_proposed_job#>>'{request,public,retry_of_job_id}' = p_failed_job_id
    and jsonb_typeof(p_proposed_job#>'{request,public,request_nonce}') = 'string'
    and p_proposed_job#>>'{request,public,request_nonce}' = p_request_nonce
    and jsonb_typeof(p_proposed_job#>'{request,public,selection_key}') = 'string'
    and p_proposed_job#>>'{request,public,selection_key}' = parent.selection_key
    and p_proposed_job#>'{request,binding}' is not distinct from parent.request->'binding'
    and jsonb_typeof(p_proposed_job->'status') = 'string'
    and p_proposed_job->>'status' = 'QUEUED'
    and jsonb_typeof(p_proposed_job->'version') = 'number'
    and p_proposed_job->>'version' = '0'
    and p_proposed_job->'claim' = 'null'::jsonb and p_proposed_job->'outcome' = 'null'::jsonb
    and jsonb_typeof(p_proposed_job->'created_at') = 'string'
    and p_proposed_job->>'created_at' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
    and (p_proposed_job->>'created_at')::timestamptz = p_requested_at
    and jsonb_typeof(p_proposed_job->'updated_at') = 'string'
    and p_proposed_job->>'updated_at' = p_proposed_job->>'created_at') is not true then
    raise exception 'ORDINARY_ANALYSIS_JOB_RETRY_INPUT_INVALID' using errcode = '22023';
  end if;
  insert into public.storyline_analysis_jobs(ordinary_analysis_job_id,schema_version,selection_key,
    request_nonce,host_id,request,status,version,created_at,updated_at,claim,outcome)
  values(p_proposed_job->>'ordinary_analysis_job_id',p_proposed_job->>'schema',parent.selection_key,
    p_request_nonce,parent.host_id,p_proposed_job->'request','QUEUED',0,p_requested_at,p_requested_at,null,null)
  returning * into saved;
  return jsonb_build_object('schema',saved.schema_version,
    'ordinary_analysis_job_id',saved.ordinary_analysis_job_id,'request',saved.request,
    'status',saved.status,'version',saved.version,
    'created_at',to_char(saved.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updated_at',to_char(saved.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'claim',saved.claim,'outcome',saved.outcome);
exception when unique_violation then
  select * into saved from public.storyline_analysis_jobs where retry_of_job_id = p_failed_job_id;
  if found and saved.request#>>'{public,request_nonce}' = p_request_nonce
    and saved.ordinary_analysis_job_id = p_proposed_job->>'ordinary_analysis_job_id'
    and saved.request = p_proposed_job->'request' then
    return jsonb_build_object('schema',saved.schema_version,
      'ordinary_analysis_job_id',saved.ordinary_analysis_job_id,'request',saved.request,
      'status',saved.status,'version',saved.version,
      'created_at',to_char(saved.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'updated_at',to_char(saved.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'claim',saved.claim,'outcome',saved.outcome);
  end if;
  raise;
end;
$$;

revoke all on function public.storyline_retry_failed_analysis_job(text,text,text,timestamptz,jsonb)
  from public, anon, authenticated;
grant execute on function public.storyline_retry_failed_analysis_job(text,text,text,timestamptz,jsonb)
  to service_role;
