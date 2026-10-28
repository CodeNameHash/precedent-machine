create or replace function public.storyline_analysis_job_request_valid(
  p_schema_version text, p_selection_key text, p_request_nonce text, p_host_id text, p_request jsonb)
returns boolean language plpgsql immutable security invoker set search_path = '' as $$
declare
  binding jsonb := p_request->'binding';
  public_request jsonb := p_request->'public';
  identity jsonb;
  role_selection jsonb := binding->'role_source_selection';
  persistent jsonb;
  source_row jsonb;
  source_key text;
  expected_public_keys text[] := array['selection_key','request_nonce'];
  expected_binding_keys text[] := array['host_id','source_bundle_id','extraction_profile_identity',
    'source_audit_profile_identity','runner_version','provider_settings_digest'];
begin
  if p_schema_version is null or p_selection_key is null or p_request_nonce is null
    or p_host_id is null then return false; end if;
  if p_schema_version = 'storylines-ordinary-analysis-job/1.7.0' then
    expected_binding_keys := array_append(expected_binding_keys, 'candidate_proof_processing');
    if (binding->'candidate_proof_processing' =
      '{"version":"reported-occurrence-candidate-disposition/1","mode":"DEVELOPMENT"}'::jsonb) is not true
      then return false; end if;
  elsif binding ? 'candidate_proof_processing' then return false;
  end if;
  if p_schema_version not in ('storylines-ordinary-analysis-job/1.6.0','storylines-ordinary-analysis-job/1.7.0')
    and (binding#>>'{extraction_profile_identity,contract_version}' = 'storylines-process-extraction/2.10.0'
      or binding->>'extraction_prompt_version' = '1.4.0') then return false; end if;
  if p_schema_version <> 'storylines-ordinary-analysis-job/1.5.0'
    and binding#>>'{extraction_profile_identity,contract_version}' = 'storylines-process-extraction/2.9.0'
    then return false; end if;
  if p_schema_version in ('storylines-ordinary-analysis-job/1.5.0','storylines-ordinary-analysis-job/1.6.0','storylines-ordinary-analysis-job/1.7.0') then
    expected_binding_keys := array_append(expected_binding_keys, 'role_source_selection');
    if (binding->>'assessment_partition' = 'DEVELOPMENT'
      and ((p_schema_version = 'storylines-ordinary-analysis-job/1.5.0' and binding->>'extraction_prompt_version' = '1.3.0')
        or (p_schema_version in ('storylines-ordinary-analysis-job/1.6.0','storylines-ordinary-analysis-job/1.7.0') and binding->>'extraction_prompt_version' = '1.4.0'
          and role_selection->>'version' = 'ordinary-role-source-selection/2'
          and binding->'source_audit_profile_identity' = '{"profile_id":"storylines-candidate-source-audit","version":"2.1.0","contract_version":"storylines-candidate-source-audit/2.1.0","digest":"7a1416120e23481f9d47021f500ff07ec339512dd24d92d25fa041d990ad1345"}'::jsonb))
      and not (binding ? 'combined_source_bundle_id')
      and binding->'extraction_profile_identity' = case when p_schema_version in ('storylines-ordinary-analysis-job/1.6.0','storylines-ordinary-analysis-job/1.7.0')
        then '{"profile_id":"storylines-process-extraction","version":"2.10.0","contract_version":"storylines-process-extraction/2.10.0","digest":"d927e0616204cb756c461ca7326cdd0d93b1b45b3708163da2a5288b21de9a29"}'::jsonb
        else '{"profile_id":"storylines-process-extraction","version":"2.9.0","contract_version":"storylines-process-extraction/2.9.0","digest":"ae9fd0326ecf91b3f63fc1a7e4d4a8ef4f130c243d2bb466184831007deb30ba"}'::jsonb end
      and jsonb_typeof(role_selection) = 'object'
      and role_selection ?& array['version','selection_id','persistent_source_evidence']
      and role_selection - array['version','selection_id','persistent_source_evidence'] = '{}'::jsonb
      and role_selection->>'version' in ('ordinary-role-source-selection/1','ordinary-role-source-selection/2')
      and jsonb_typeof(role_selection->'selection_id') = 'string'
      and role_selection->>'selection_id' ~ '^role-source-retrieval:[a-f0-9]{64}$') is not true
      then return false; end if;
    persistent := role_selection->'persistent_source_evidence';
    if persistent <> 'null'::jsonb then
      if (jsonb_typeof(persistent) = 'object'
        and persistent ?& array['version','sources']
        and persistent - array['version','sources'] = '{}'::jsonb
        and persistent->>'version' = 'storylines-persistent-source-evidence/1.0.0'
        and jsonb_typeof(persistent->'sources') = 'array'
        and jsonb_array_length(persistent->'sources') between 1 and 64) is not true
        then return false; end if;
      for source_row in select value from jsonb_array_elements(persistent->'sources') loop
        if (jsonb_typeof(source_row) = 'object'
          and source_row ?& array['transaction_id','admission_set_id','document_id','source_unit_id','start_byte','end_byte','text_sha256']
          and source_row - array['transaction_id','admission_set_id','document_id','source_unit_id','start_byte','end_byte','text_sha256'] = '{}'::jsonb
          and jsonb_typeof(source_row->'start_byte') = 'number'
          and jsonb_typeof(source_row->'end_byte') = 'number'
          and (source_row->>'start_byte')::numeric between 0 and 9007199254740991
          and (source_row->>'end_byte')::numeric between 0 and 9007199254740991
          and (source_row->>'start_byte')::numeric = trunc((source_row->>'start_byte')::numeric)
          and (source_row->>'end_byte')::numeric = trunc((source_row->>'end_byte')::numeric)
          and (source_row->>'end_byte')::numeric > (source_row->>'start_byte')::numeric) is not true
          then return false; end if;
        foreach source_key in array array['transaction_id','admission_set_id','document_id','source_unit_id','text_sha256'] loop
          if (jsonb_typeof(source_row->source_key) = 'string'
            and length(source_row->>source_key) > 0) is not true then return false; end if;
        end loop;
      end loop;
    end if;
  end if;
  if p_schema_version in ('storylines-ordinary-analysis-job/1.4.0','storylines-ordinary-analysis-job/1.5.0','storylines-ordinary-analysis-job/1.6.0','storylines-ordinary-analysis-job/1.7.0') then
    expected_binding_keys := expected_binding_keys
      || array['assessment_partition','extraction_prompt_version'];
    if binding ? 'combined_source_bundle_id' then
      expected_binding_keys := array_append(expected_binding_keys, 'combined_source_bundle_id');
    end if;
    if (jsonb_typeof(binding->'extraction_prompt_version') = 'string'
      and binding->>'extraction_prompt_version' in ('1.2.0', '1.3.0', '1.4.0')) is not true then
      return false;
    end if;
    if public_request ? 'retry_of_job_id' then
      expected_public_keys := array_append(expected_public_keys, 'retry_of_job_id');
    end if;
  elsif p_schema_version = 'storylines-ordinary-analysis-job/1.3.0' then
    expected_binding_keys := expected_binding_keys
      || array['assessment_partition','combined_source_bundle_id'];
    if public_request ? 'retry_of_job_id' then
      expected_public_keys := array_append(expected_public_keys, 'retry_of_job_id');
    end if;
  elsif p_schema_version = 'storylines-ordinary-analysis-job/1.2.0' then
    expected_public_keys := array_append(expected_public_keys, 'retry_of_job_id');
    expected_binding_keys := array_append(expected_binding_keys, 'assessment_partition');
  elsif p_schema_version = 'storylines-ordinary-analysis-job/1.1.0' then
    expected_binding_keys := array_append(expected_binding_keys, 'assessment_partition');
  elsif p_schema_version <> 'storylines-ordinary-analysis-job/1.0.0' then
    return false;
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
    or (public_request ? 'retry_of_job_id'
      and (p_schema_version not in ('storylines-ordinary-analysis-job/1.2.0',
          'storylines-ordinary-analysis-job/1.3.0','storylines-ordinary-analysis-job/1.4.0','storylines-ordinary-analysis-job/1.5.0','storylines-ordinary-analysis-job/1.6.0','storylines-ordinary-analysis-job/1.7.0')
        or jsonb_typeof(public_request->'retry_of_job_id') <> 'string'
        or public_request->>'retry_of_job_id' !~ '^ordinary-analysis-job:[a-f0-9]{64}$'))
    or jsonb_typeof(binding) <> 'object' or not (binding ?& expected_binding_keys)
    or binding - expected_binding_keys <> '{}'::jsonb or binding->>'host_id' <> p_host_id
    or p_host_id !~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    or binding->>'source_bundle_id' !~ '^local-source-bundle:[a-f0-9]{64}$'
    or binding->>'runner_version' !~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    or binding->>'provider_settings_digest' !~ '^[a-f0-9]{64}$'
    or (p_schema_version <> 'storylines-ordinary-analysis-job/1.0.0'
      and (jsonb_typeof(binding->'assessment_partition') <> 'string'
        or binding->>'assessment_partition' not in ('DEVELOPMENT','EVALUATION')))
    or ((p_schema_version = 'storylines-ordinary-analysis-job/1.3.0'
        or (p_schema_version = 'storylines-ordinary-analysis-job/1.4.0'
          and binding ? 'combined_source_bundle_id'))
      and (jsonb_typeof(binding->'combined_source_bundle_id') <> 'string'
        or binding->>'combined_source_bundle_id'
          !~ '^combined-local-source-bundle:[a-f0-9]{64}$')) then
    return false;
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
      and identity->>'digest' ~ '^[a-f0-9]{64}$') is not true then
      return false;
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
  drop constraint storyline_analysis_jobs_schema_check,
  drop constraint storyline_analysis_jobs_request_check;

alter table public.storyline_analysis_jobs
  add constraint storyline_analysis_jobs_schema_check check (schema_version in (
    'storylines-ordinary-analysis-job/1.0.0', 'storylines-ordinary-analysis-job/1.1.0',
    'storylines-ordinary-analysis-job/1.2.0', 'storylines-ordinary-analysis-job/1.3.0',
    'storylines-ordinary-analysis-job/1.4.0','storylines-ordinary-analysis-job/1.5.0','storylines-ordinary-analysis-job/1.6.0','storylines-ordinary-analysis-job/1.7.0')),
  add constraint storyline_analysis_jobs_request_check check
    (public.storyline_analysis_job_request_valid(
      schema_version, selection_key, request_nonce, host_id, request) is true);

create or replace function public.storyline_ensure_analysis_job(p_job jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare saved public.storyline_analysis_jobs%rowtype;
begin
  if p_job is null or jsonb_typeof(p_job) <> 'object'
    or not (p_job ?& array['schema','ordinary_analysis_job_id','request','status','version',
      'created_at','updated_at','claim','outcome'])
    or p_job - array['schema','ordinary_analysis_job_id','request','status','version',
      'created_at','updated_at','claim','outcome'] <> '{}'::jsonb
    or p_job->>'schema' not in ('storylines-ordinary-analysis-job/1.0.0',
      'storylines-ordinary-analysis-job/1.1.0','storylines-ordinary-analysis-job/1.3.0',
      'storylines-ordinary-analysis-job/1.4.0','storylines-ordinary-analysis-job/1.5.0','storylines-ordinary-analysis-job/1.6.0','storylines-ordinary-analysis-job/1.7.0')
    or p_job#>'{request,public}' ? 'retry_of_job_id'
    or public.storyline_analysis_job_request_valid(p_job->>'schema',
      p_job#>>'{request,public,selection_key}', p_job#>>'{request,public,request_nonce}',
      p_job#>>'{request,binding,host_id}', p_job->'request') is not true
    or p_job->>'ordinary_analysis_job_id' !~ '^ordinary-analysis-job:[a-f0-9]{64}$'
    or p_job->>'status' <> 'QUEUED' or p_job->>'version' <> '0'
    or p_job->'claim' <> 'null'::jsonb or p_job->'outcome' <> 'null'::jsonb
    or p_job->>'created_at' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
    or p_job->>'updated_at' <> p_job->>'created_at'
    or jsonb_typeof(p_job->'ordinary_analysis_job_id') <> 'string'
    or jsonb_typeof(p_job->'status') <> 'string'
    or jsonb_typeof(p_job->'version') <> 'number'
    or jsonb_typeof(p_job->'created_at') <> 'string'
    or jsonb_typeof(p_job->'updated_at') <> 'string' then
    raise exception 'ORDINARY_ANALYSIS_JOB_INPUT_INVALID' using errcode = '22023';
  end if;
  insert into public.storyline_analysis_jobs(ordinary_analysis_job_id,schema_version,selection_key,
    request_nonce,host_id,request,status,version,created_at,updated_at,claim,outcome)
  values(p_job->>'ordinary_analysis_job_id',p_job->>'schema',
    p_job#>>'{request,public,selection_key}',p_job#>>'{request,public,request_nonce}',
    p_job#>>'{request,binding,host_id}',p_job->'request','QUEUED',0,
    (p_job->>'created_at')::timestamptz,(p_job->>'updated_at')::timestamptz,null,null)
  on conflict do nothing;
  select * into saved from public.storyline_analysis_jobs
    where selection_key=p_job#>>'{request,public,selection_key}'
      and request_nonce=p_job#>>'{request,public,request_nonce}';
  if not found then
    raise exception 'ORDINARY_ANALYSIS_JOB_ID_CONFLICT' using errcode = '23505';
  end if;
  if saved.ordinary_analysis_job_id <> p_job->>'ordinary_analysis_job_id'
    or saved.schema_version <> p_job->>'schema' or saved.request is distinct from p_job->'request'
    or saved.host_id <> p_job#>>'{request,binding,host_id}' then
    raise exception 'ORDINARY_ANALYSIS_JOB_PUBLIC_KEY_CONFLICT' using errcode = '23505';
  end if;
  return jsonb_build_object('schema',saved.schema_version,
    'ordinary_analysis_job_id',saved.ordinary_analysis_job_id,'request',saved.request,
    'status',saved.status,'version',saved.version,
    'created_at',to_char(saved.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updated_at',to_char(saved.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'claim',saved.claim,'outcome',saved.outcome);
end;
$$;

revoke all on function public.storyline_ensure_analysis_job(jsonb) from public, anon, authenticated;
grant execute on function public.storyline_ensure_analysis_job(jsonb) to service_role;

do $$ begin
  if to_regprocedure('public.storyline_retry_failed_analysis_job_v1_2(text,text,text,timestamptz,jsonb)')
    is null then
    alter function public.storyline_retry_failed_analysis_job(text,text,text,timestamptz,jsonb)
      rename to storyline_retry_failed_analysis_job_v1_2;
  end if;
end $$;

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
  if jsonb_typeof(p_proposed_job->'schema') is distinct from 'string' then
    raise exception 'ORDINARY_ANALYSIS_JOB_RETRY_INPUT_INVALID' using errcode = '22023';
  end if;
  if p_proposed_job->>'schema' not in ('storylines-ordinary-analysis-job/1.3.0',
    'storylines-ordinary-analysis-job/1.4.0','storylines-ordinary-analysis-job/1.5.0','storylines-ordinary-analysis-job/1.6.0','storylines-ordinary-analysis-job/1.7.0') then
    if exists(select 1 from public.storyline_analysis_jobs
      where ordinary_analysis_job_id = p_failed_job_id
        and (request->'binding' ? 'combined_source_bundle_id'
          or request->'binding' ? 'extraction_prompt_version')) then
      raise exception 'ORDINARY_ANALYSIS_JOB_RETRY_PARENT_INVALID' using errcode = '22023';
    end if;
    return public.storyline_retry_failed_analysis_job_v1_2(p_ordinary_source_intake_id,
      p_failed_job_id,p_request_nonce,p_requested_at,p_proposed_job);
  end if;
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
    where ordinary_source_intake_id=p_ordinary_source_intake_id for update;
  if not found or intake.status <> 'ANALYSIS_ENQUEUED' or intake.analysis_job_id is null then
    raise exception 'ORDINARY_ANALYSIS_JOB_RETRY_INTAKE_INVALID' using errcode = '22023';
  end if;
  select * into parent from public.storyline_analysis_jobs
    where ordinary_analysis_job_id=p_failed_job_id for update;
  if not found or parent.status <> 'FAILED'
    or parent.outcome <> '{"code":"ORDINARY_ANALYSIS_RUN_FAILED"}'::jsonb
    or parent.schema_version <> p_proposed_job->>'schema'
    or (parent.schema_version = 'storylines-ordinary-analysis-job/1.3.0'
      and not (parent.request->'binding' ? 'combined_source_bundle_id')) then
    raise exception 'ORDINARY_ANALYSIS_JOB_RETRY_PARENT_INVALID' using errcode = '22023';
  end if;
  with recursive chain(job_id,depth) as (
    select intake.analysis_job_id,0 union all
    select child.ordinary_analysis_job_id,chain.depth+1 from chain
      join public.storyline_analysis_jobs child on child.retry_of_job_id=chain.job_id
      where chain.depth < 16
  ) select depth into parent_depth from chain where job_id=p_failed_job_id;
  if parent_depth is null then
    raise exception 'ORDINARY_ANALYSIS_JOB_RETRY_SCOPE_INVALID' using errcode = '22023';
  end if;
  select * into saved from public.storyline_analysis_jobs where retry_of_job_id=p_failed_job_id;
  if found then
    if saved.request#>>'{public,request_nonce}'=p_request_nonce
      and saved.ordinary_analysis_job_id=p_proposed_job->>'ordinary_analysis_job_id'
      and saved.request=p_proposed_job->'request' then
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
  if (p_proposed_job#>>'{request,schema}'=replace(parent.schema_version, '-job/', '-job-request/')
    and jsonb_typeof(p_proposed_job->'version') = 'number'
    and p_proposed_job->>'ordinary_analysis_job_id' ~ '^ordinary-analysis-job:[a-f0-9]{64}$'
    and p_proposed_job#>>'{request,public,retry_of_job_id}'=p_failed_job_id
    and p_proposed_job#>>'{request,public,request_nonce}'=p_request_nonce
    and p_proposed_job#>>'{request,public,selection_key}'=parent.selection_key
    and p_proposed_job#>'{request,binding}' is not distinct from parent.request->'binding'
    and public.storyline_analysis_job_request_valid(p_proposed_job->>'schema',parent.selection_key,
      p_request_nonce,parent.host_id,p_proposed_job->'request') is true
    and p_proposed_job->>'status'='QUEUED' and p_proposed_job->>'version'='0'
    and p_proposed_job->'claim'='null'::jsonb and p_proposed_job->'outcome'='null'::jsonb
    and p_proposed_job->>'created_at' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
    and (p_proposed_job->>'created_at')::timestamptz=p_requested_at
    and p_proposed_job->>'updated_at'=p_proposed_job->>'created_at') is not true then
    raise exception 'ORDINARY_ANALYSIS_JOB_RETRY_INPUT_INVALID' using errcode = '22023';
  end if;
  insert into public.storyline_analysis_jobs(ordinary_analysis_job_id,schema_version,selection_key,
    request_nonce,host_id,request,status,version,created_at,updated_at,claim,outcome)
  values(p_proposed_job->>'ordinary_analysis_job_id',p_proposed_job->>'schema',parent.selection_key,
    p_request_nonce,parent.host_id,p_proposed_job->'request','QUEUED',0,p_requested_at,p_requested_at,
    null,null) returning * into saved;
  return jsonb_build_object('schema',saved.schema_version,
    'ordinary_analysis_job_id',saved.ordinary_analysis_job_id,'request',saved.request,
    'status',saved.status,'version',saved.version,
    'created_at',to_char(saved.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updated_at',to_char(saved.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'claim',saved.claim,'outcome',saved.outcome);
end;
$$;

revoke all on function public.storyline_retry_failed_analysis_job(text,text,text,timestamptz,jsonb)
  from public, anon, authenticated;
grant execute on function public.storyline_retry_failed_analysis_job(text,text,text,timestamptz,jsonb)
  to service_role;
create or replace function public.storyline_selected_review_role_binding_valid(p_snapshot jsonb, p_batch jsonb)
returns boolean language plpgsql stable security invoker set search_path = '' as $$
declare
  job public.storyline_analysis_jobs%rowtype;
  binding jsonb;
  selection jsonb := p_batch->'role_source_selection';
  expected_job text;
  expected_profile text;
begin
  if p_batch->>'schema' = 'storylines-ordinary-selected-review-batch/1.3.0' then
    if (p_batch->'candidate_proof_processing' =
        '{"version":"reported-occurrence-candidate-disposition/1","mode":"DEVELOPMENT"}'::jsonb
      and p_snapshot->'candidate_proof_processing' = p_batch->'candidate_proof_processing') is not true
      then return false; end if;
  elsif p_batch ? 'candidate_proof_processing' or p_snapshot ? 'candidate_proof_processing' then
    return false;
  end if;
  if p_batch->>'schema' = 'storylines-ordinary-selected-review-batch/1.0.0' then
    return not (p_batch ? 'role_source_selection')
      and coalesce(p_snapshot#>>'{extraction_profile,version}','') not in ('2.9.0','2.10.0');
  end if;
  if p_batch->>'schema' = 'storylines-ordinary-selected-review-batch/1.1.0' then
    expected_job := 'storylines-ordinary-analysis-job/1.5.0'; expected_profile := '2.9.0';
  elsif p_batch->>'schema' = 'storylines-ordinary-selected-review-batch/1.2.0' then
    expected_job := 'storylines-ordinary-analysis-job/1.6.0'; expected_profile := '2.10.0';
  elsif p_batch->>'schema' = 'storylines-ordinary-selected-review-batch/1.3.0' then
    expected_job := 'storylines-ordinary-analysis-job/1.7.0'; expected_profile := '2.10.0';
  else return false; end if;
  select * into job from public.storyline_analysis_jobs
    where ordinary_analysis_job_id = p_batch->>'ordinary_analysis_job_id';
  if not found then return false; end if;
  binding := job.request->'binding';
  if (job.schema_version = expected_job
    and public.storyline_analysis_job_request_valid(job.schema_version,job.selection_key,
      job.request_nonce,job.host_id,job.request) is true
    and p_batch->>'assessment_partition' = 'DEVELOPMENT'
    and p_batch->'candidate_proof_processing' is not distinct from binding->'candidate_proof_processing'
    and p_batch->'role_source_selection' = binding->'role_source_selection'
    and p_batch->>'source_bundle_id' = binding->>'source_bundle_id'
    and p_batch->>'analysis_run_id' = p_snapshot->>'analysis_run_id'
    and p_batch->>'analysis_snapshot_id' = p_snapshot->>'analysis_snapshot_id'
    and job.status = 'READY'
    and job.outcome->>'analysis_run_id' = p_snapshot->>'analysis_run_id'
    and job.outcome->>'analysis_snapshot_id' = p_snapshot->>'analysis_snapshot_id'
    and job.outcome->>'candidate_source_audit_id' = p_batch->>'candidate_source_audit_id'
    and p_snapshot#>>'{extraction_profile,profile_id}' = 'storylines-process-extraction'
    and p_snapshot#>>'{extraction_profile,version}' = expected_profile
    and p_snapshot#>>'{extraction_profile,process_contract_version}' = 'storylines-process-extraction/' || expected_profile
    and ((selection->'persistent_source_evidence' = 'null'::jsonb
      and not (p_snapshot ? 'audit_extraction_context'))
      or (selection->'persistent_source_evidence' <> 'null'::jsonb
        and p_snapshot#>'{audit_extraction_context,selection}' = selection->'persistent_source_evidence'))) is not true
    then return false; end if;
  return true;
exception when others then return false;
end;
$$;
revoke all on function public.storyline_selected_review_role_binding_valid(jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.storyline_selected_review_role_binding_valid(jsonb,jsonb) to service_role;
create or replace function public.storyline_append_selected_review_batch(p_initial_state jsonb, p_batch jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  snapshot_id text := p_initial_state #>> '{analysis_snapshot,analysis_snapshot_id}';
  transaction_id text := p_initial_state #>> '{analysis_snapshot,transaction_id}';
  selected_key text;
  current_row public.storyline_review_workspaces%rowtype;
  batches jsonb;
  saved jsonb;
  item jsonb;
  candidate jsonb;
  base jsonb;
  evidence_ids jsonb;
  name text;
  pattern text;
begin
  if snapshot_id is null or snapshot_id !~ '^analysis-snapshot:[a-f0-9]{64}$'
    or transaction_id is null or length(transaction_id) = 0
    or p_batch ->> 'analysis_snapshot_id' is distinct from snapshot_id then
    raise exception 'SELECTED_REVIEW_BATCH_INPUT_INVALID' using errcode = '22023';
  end if;
  if p_initial_state is distinct from jsonb_build_object(
    'schema', 'storylines-phase1b-review-store/1.0.0',
    'analysis_snapshot', p_initial_state -> 'analysis_snapshot',
    'overlay_head_id', null, 'review_overlays', '[]'::jsonb, 'review_comments', '[]'::jsonb,
    'coverage_confirmations', '[]'::jsonb, 'trust_envelopes', '{}'::jsonb,
    'reviewed_snapshots', '{}'::jsonb, 'releases', '{}'::jsonb,
    'release_pointer', jsonb_build_object('active_release_id', null, 'former_release_id', null),
    'replay_issues', '[]'::jsonb, 'parent_workspace_ref', null)
    or jsonb_typeof(p_batch) is distinct from 'object'
    or p_batch - array['schema','selected_review_batch_id','mode','assessment_partition',
      'qualification_effect','request_id','request_fingerprint','ordinary_analysis_job_id',
      'result_package_receipt_id','source_bundle_id','analysis_run_id','analysis_snapshot_id',
      'candidate_source_audit_id','reviewer_id','created_at','items','role_source_selection','candidate_proof_processing'] <> '{}'::jsonb
    or public.storyline_selected_review_role_binding_valid(p_initial_state->'analysis_snapshot',p_batch) is not true
    or p_batch ->> 'qualification_effect' is distinct from 'NONE'
    or coalesce(p_batch ->> 'mode', '') not in ('CALIBRATION','EXCEPTION')
    or coalesce(p_batch ->> 'assessment_partition', '') not in ('DEVELOPMENT','EVALUATION')
    or p_batch ->> 'analysis_run_id' is distinct from p_initial_state #>> '{analysis_snapshot,analysis_run_id}'
    or jsonb_typeof(p_batch -> 'items') is distinct from 'array' then
    raise exception 'SELECTED_REVIEW_BATCH_INPUT_INVALID' using errcode = '22023';
  end if;
  for name, pattern in select * from (values
    ('selected_review_batch_id','^ordinary-selected-review-batch:[a-f0-9]{64}$'),
    ('request_id','^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'),
    ('request_fingerprint','^ordinary-selected-review-request:[a-f0-9]{64}$'),
    ('ordinary_analysis_job_id','^ordinary-analysis-job:[a-f0-9]{64}$'),
    ('result_package_receipt_id','^ordinary-analysis-result-package-receipt:[a-f0-9]{64}$'),
    ('source_bundle_id','^local-source-bundle:[a-f0-9]{64}$'),
    ('analysis_run_id','^analysis-run:[a-f0-9]{64}$'),
    ('analysis_snapshot_id','^analysis-snapshot:[a-f0-9]{64}$'),
    ('candidate_source_audit_id','^candidate-source-audit:[a-f0-9]{64}$'),
    ('reviewer_id','^.{1,200}$'),
    ('created_at','^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$')
  ) as fields(name,pattern) loop
    if jsonb_typeof(p_batch -> name) is distinct from 'string'
      or not (p_batch ->> name ~ pattern) then
      raise exception 'SELECTED_REVIEW_BATCH_INPUT_INVALID' using errcode = '22023';
    end if;
  end loop;
  if jsonb_array_length(p_batch -> 'items') not between 1 and 100
    or (select count(distinct value ->> 'candidate_id') from jsonb_array_elements(p_batch -> 'items'))
      <> jsonb_array_length(p_batch -> 'items') then
    raise exception 'SELECTED_REVIEW_BATCH_INPUT_INVALID' using errcode = '22023';
  end if;
  for item in select value from jsonb_array_elements(p_batch -> 'items') loop
    if jsonb_typeof(item) is distinct from 'object'
      or item - array['candidate_id','selected_revision_id','selected_value_id','evidence_span_ids'] <> '{}'::jsonb
      or coalesce(item ->> 'candidate_id','') !~ '^candidate:[a-f0-9]{64}$'
      or coalesce(item ->> 'selected_revision_id','') !~ '^revision:[a-f0-9]{64}$'
      or coalesce(item ->> 'selected_value_id','') !~ '^ordinary-draft-value:[a-f0-9]{64}$'
      or jsonb_typeof(item -> 'evidence_span_ids') is distinct from 'array' then
      raise exception 'SELECTED_REVIEW_BATCH_INPUT_INVALID' using errcode = '22023';
    end if;
    if (select count(*) from jsonb_array_elements(p_initial_state #> '{analysis_snapshot,candidates}') c
        where c ->> 'candidate_id' = item ->> 'candidate_id') <> 1
      or (select count(*) from jsonb_array_elements(p_initial_state #> '{analysis_snapshot,revisions}') r
        where r ->> 'candidate_id' = item ->> 'candidate_id' and r ->> 'prior_revision_id' is null) <> 1 then
      raise exception 'SELECTED_REVIEW_BATCH_INPUT_INVALID' using errcode = '22023';
    end if;
    select value into candidate from jsonb_array_elements(p_initial_state #> '{analysis_snapshot,candidates}')
      where value ->> 'candidate_id' = item ->> 'candidate_id';
    select value into base from jsonb_array_elements(p_initial_state #> '{analysis_snapshot,revisions}')
      where value ->> 'candidate_id' = item ->> 'candidate_id' and value ->> 'prior_revision_id' is null;
    if base ->> 'revision_id' is distinct from item ->> 'selected_revision_id'
      or base -> 'proposed_value' is distinct from candidate -> 'value'
      or base ->> 'review_state' is distinct from 'PROPOSED'
      or candidate ->> 'review_state' is distinct from 'PROPOSED' then
      raise exception 'SELECTED_REVIEW_BATCH_INPUT_INVALID' using errcode = '22023';
    end if;
    select jsonb_agg(span order by span) into evidence_ids from (
      select distinct span from (
        select base -> 'evidence_span_id' as span
        union all select value from jsonb_array_elements(coalesce(base -> 'evidence_span_ids', '[]'::jsonb))
        union all select candidate #> '{evidence,evidence_span_id}'
        union all select value -> 'evidence_span_id' from jsonb_array_elements(coalesce(candidate -> 'supporting_evidence','[]'::jsonb))
      ) spans where span is not null and span <> 'null'::jsonb
    ) unique_spans;
    if evidence_ids is null or evidence_ids is distinct from item -> 'evidence_span_ids' then
      raise exception 'SELECTED_REVIEW_BATCH_INPUT_INVALID' using errcode = '22023';
    end if;
  end loop;
  selected_key := 'ordinary-review:' || substring(snapshot_id from 19);
  insert into public.storyline_review_workspaces(workspace_key, analysis_snapshot_id, transaction_id, state)
    values (selected_key, snapshot_id, transaction_id, p_initial_state)
    on conflict do nothing;
  select * into current_row from public.storyline_review_workspaces w
    where w.analysis_snapshot_id = snapshot_id for update;
  if not found or current_row.workspace_key <> selected_key
    or current_row.transaction_id <> transaction_id
    or current_row.state -> 'analysis_snapshot' is distinct from p_initial_state -> 'analysis_snapshot' then
    raise exception 'SELECTED_REVIEW_WORKSPACE_CONFLICT' using errcode = '22023';
  end if;
  batches := coalesce(current_row.state -> 'selected_review_batches', '[]'::jsonb);
  if jsonb_typeof(batches) is distinct from 'array'
    or jsonb_typeof(current_row.state -> 'review_overlays') is distinct from 'array' then
    raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
  end if;
  if (select count(*) from jsonb_array_elements(batches))
    <> (select count(distinct value ->> 'request_id') from jsonb_array_elements(batches)) then
    raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
  end if;
  for saved in select value from jsonb_array_elements(batches) loop
    if jsonb_typeof(saved) is distinct from 'object'
      or saved - array['schema','selected_review_batch_id','mode','assessment_partition',
        'qualification_effect','request_id','request_fingerprint','ordinary_analysis_job_id',
        'result_package_receipt_id','source_bundle_id','analysis_run_id','analysis_snapshot_id',
        'candidate_source_audit_id','reviewer_id','created_at','items','role_source_selection','candidate_proof_processing'] <> '{}'::jsonb
      or public.storyline_selected_review_role_binding_valid(p_initial_state->'analysis_snapshot',saved) is not true
      or saved ->> 'qualification_effect' is distinct from 'NONE'
      or coalesce(saved ->> 'mode', '') not in ('CALIBRATION','EXCEPTION')
      or coalesce(saved ->> 'assessment_partition', '') not in ('DEVELOPMENT','EVALUATION')
      or saved ->> 'analysis_run_id' is distinct from p_initial_state #>> '{analysis_snapshot,analysis_run_id}'
      or saved ->> 'analysis_snapshot_id' is distinct from snapshot_id
      or jsonb_typeof(saved -> 'items') is distinct from 'array' then
      raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
    end if;
    for name, pattern in select * from (values
      ('selected_review_batch_id','^ordinary-selected-review-batch:[a-f0-9]{64}$'),
      ('request_id','^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'),
      ('request_fingerprint','^ordinary-selected-review-request:[a-f0-9]{64}$'),
      ('ordinary_analysis_job_id','^ordinary-analysis-job:[a-f0-9]{64}$'),
      ('result_package_receipt_id','^ordinary-analysis-result-package-receipt:[a-f0-9]{64}$'),
      ('source_bundle_id','^local-source-bundle:[a-f0-9]{64}$'),
      ('analysis_run_id','^analysis-run:[a-f0-9]{64}$'),
      ('analysis_snapshot_id','^analysis-snapshot:[a-f0-9]{64}$'),
      ('candidate_source_audit_id','^candidate-source-audit:[a-f0-9]{64}$'),
      ('reviewer_id','^.{1,200}$'),
      ('created_at','^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$')
    ) as fields(name,pattern) loop
      if jsonb_typeof(saved -> name) is distinct from 'string'
        or not (saved ->> name ~ pattern) then
        raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
      end if;
    end loop;
    if jsonb_array_length(saved -> 'items') not between 1 and 100
      or (select count(distinct prior_item ->> 'candidate_id')
        from jsonb_array_elements(saved -> 'items') prior_item) <> jsonb_array_length(saved -> 'items') then
      raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
    end if;
    for item in select value from jsonb_array_elements(saved -> 'items') loop
      if jsonb_typeof(item) is distinct from 'object'
        or item - array['candidate_id','selected_revision_id','selected_value_id','evidence_span_ids'] <> '{}'::jsonb
        or coalesce(item ->> 'candidate_id', '') !~ '^candidate:[a-f0-9]{64}$'
        or coalesce(item ->> 'selected_revision_id','') !~ '^revision:[a-f0-9]{64}$'
        or coalesce(item ->> 'selected_value_id','') !~ '^ordinary-draft-value:[a-f0-9]{64}$'
        or jsonb_typeof(item -> 'evidence_span_ids') is distinct from 'array' then
        raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
      end if;
      if (select count(*) from jsonb_array_elements(p_initial_state #> '{analysis_snapshot,candidates}') c
          where c ->> 'candidate_id' = item ->> 'candidate_id') <> 1
        or (select count(*) from jsonb_array_elements(p_initial_state #> '{analysis_snapshot,revisions}') r
          where r ->> 'candidate_id' = item ->> 'candidate_id' and r ->> 'prior_revision_id' is null) <> 1 then
        raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
      end if;
      select value into candidate from jsonb_array_elements(p_initial_state #> '{analysis_snapshot,candidates}')
        where value ->> 'candidate_id' = item ->> 'candidate_id';
      select value into base from jsonb_array_elements(p_initial_state #> '{analysis_snapshot,revisions}')
        where value ->> 'candidate_id' = item ->> 'candidate_id' and value ->> 'prior_revision_id' is null;
      if base ->> 'revision_id' is distinct from item ->> 'selected_revision_id'
        or base -> 'proposed_value' is distinct from candidate -> 'value'
        or base ->> 'review_state' is distinct from 'PROPOSED'
        or candidate ->> 'review_state' is distinct from 'PROPOSED' then
        raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
      end if;
      select jsonb_agg(span order by span) into evidence_ids from (
        select distinct span from (
          select base -> 'evidence_span_id' as span
          union all select value from jsonb_array_elements(coalesce(base -> 'evidence_span_ids', '[]'::jsonb))
          union all select candidate #> '{evidence,evidence_span_id}'
          union all select value -> 'evidence_span_id' from jsonb_array_elements(coalesce(candidate -> 'supporting_evidence','[]'::jsonb))
        ) spans where span is not null and span <> 'null'::jsonb
      ) unique_spans;
      if evidence_ids is null or evidence_ids is distinct from item -> 'evidence_span_ids' then
        raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
      end if;
    end loop;
  end loop;
  if (select count(distinct value ->> 'assessment_partition')
      from jsonb_array_elements(batches)) > 1
    or (select count(*) from jsonb_array_elements(batches) b,
      lateral jsonb_array_elements(b -> 'items') i)
      <> (select count(distinct i ->> 'candidate_id') from jsonb_array_elements(batches) b,
        lateral jsonb_array_elements(b -> 'items') i) then
    raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
  end if;
  saved := null;
  select value into saved from jsonb_array_elements(batches)
    where value ->> 'request_id' = p_batch ->> 'request_id';
  if found then
    if saved - 'created_at' - 'selected_review_batch_id'
      is distinct from p_batch - 'created_at' - 'selected_review_batch_id' then
      raise exception 'SELECTED_REVIEW_BATCH_REQUEST_CONFLICT' using errcode = '22023';
    end if;
    return jsonb_build_object('workspace_key', selected_key, 'analysis_snapshot_id', snapshot_id,
      'version', current_row.version, 'batch', saved);
  end if;
  if exists (select 1 from jsonb_array_elements(batches) b
      where b ->> 'assessment_partition' is distinct from p_batch ->> 'assessment_partition') then
    raise exception 'SELECTED_REVIEW_BATCH_PARTITION_CONFLICT' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_batch -> 'items') requested
      where exists (select 1 from jsonb_array_elements(batches) b,
        lateral jsonb_array_elements(b -> 'items') previous
        where previous ->> 'candidate_id' = requested ->> 'candidate_id')
      or exists (select 1 from jsonb_array_elements(current_row.state -> 'review_overlays') previous
        where previous ->> 'candidate_id' = requested ->> 'candidate_id')) then
    raise exception 'SELECTED_REVIEW_BATCH_OVERLAP' using errcode = '22023';
  end if;
  if current_row.version >= 9007199254740991 then
    raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
  end if;
  update public.storyline_review_workspaces w
    set state = jsonb_set(w.state, '{selected_review_batches}', batches || jsonb_build_array(p_batch)),
        version = w.version + 1, updated_at = now()
    where w.analysis_snapshot_id = snapshot_id
    returning * into current_row;
  return jsonb_build_object('workspace_key', selected_key, 'analysis_snapshot_id', snapshot_id,
    'version', current_row.version, 'batch', p_batch);
end;
$$;

revoke all on function public.storyline_append_selected_review_batch(jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.storyline_append_selected_review_batch(jsonb,jsonb) to service_role;

create or replace function public.storyline_analysis_serving_attachment_valid(p_attachment jsonb)
returns boolean language plpgsql immutable security invoker set search_path = '' as $$
declare
  authority jsonb := p_attachment -> 'authority';
  descriptor jsonb := p_attachment -> 'manifest_descriptor';
  package_files jsonb := authority -> 'package_files';
  package_file jsonb;
  file_index integer;
  file_count integer;
  relative_path text;
  total_bytes bigint := 0;
  receipt_schema text;
  package_job_version text;
  receipt_body jsonb;
  expected_receipt_id text;
  expected_attachment_id text;
begin
  if (jsonb_typeof(p_attachment) = 'object'
    and p_attachment ?& array['attachment_id','schema','authority',
      'result_package_receipt_id','manifest_descriptor']
    and p_attachment - array['attachment_id','schema','authority',
      'result_package_receipt_id','manifest_descriptor'] = '{}'::jsonb
    and jsonb_typeof(p_attachment -> 'attachment_id') = 'string'
    and p_attachment ->> 'attachment_id' ~ '^ordinary-analysis-serving-attachment:[a-f0-9]{64}$'
    and p_attachment ->> 'schema' = 'storylines-ordinary-analysis-serving-attachment/1.0.0'
    and jsonb_typeof(p_attachment -> 'result_package_receipt_id') = 'string'
    and p_attachment ->> 'result_package_receipt_id'
      ~ '^ordinary-analysis-result-package-receipt:[a-f0-9]{64}$'
    and jsonb_typeof(authority) = 'object'
    and authority ?& array['schema','ordinary_analysis_job_id','job_version','request_binding',
      'ready_outcome','derivation_version','derivation_digest','package_files']
    and authority - array['schema','ordinary_analysis_job_id','job_version','request_binding',
      'ready_outcome','derivation_version','derivation_digest','package_files'] = '{}'::jsonb
    and authority ->> 'schema' = 'storylines-ordinary-analysis-serving-authority/1.0.0'
    and authority ->> 'ordinary_analysis_job_id' ~ '^ordinary-analysis-job:[a-f0-9]{64}$'
    and jsonb_typeof(authority -> 'job_version') = 'number'
    and authority ->> 'job_version' ~ '^[1-9][0-9]*$'
    and (authority ->> 'job_version')::numeric <= 9007199254740991
    and jsonb_typeof(authority -> 'request_binding') = 'object'
    and jsonb_typeof(authority -> 'ready_outcome') = 'object'
    and ((authority ->> 'derivation_version'
        = 'storylines-ordinary-analysis-serving-derivation/1.0.0'
      and authority ->> 'derivation_digest'
        = 'bdd90f48c37239e10299871fae33b376a44da55a0732a7f628645084185bbbfb')
      or (authority ->> 'derivation_version'
        = 'storylines-ordinary-analysis-serving-derivation/1.1.0'
      and authority ->> 'derivation_digest'
        = '3838bebde07aec8b66ab032bbab25d600e1f006964061f6151c8f74ebf969498')
      or (authority ->> 'derivation_version'
        = 'storylines-ordinary-analysis-serving-derivation/1.2.0'
      and authority ->> 'derivation_digest'
        = 'c20272ae3a0832b7383ff38578819b4f6c8a9bf7b193f5c73ee2c3fa1077a69e'))
    and jsonb_typeof(package_files) = 'array'
    and jsonb_typeof(descriptor) = 'object'
    and descriptor ?& array['serving_manifest_id','byte_length','sha256']
    and descriptor - array['serving_manifest_id','byte_length','sha256'] = '{}'::jsonb
    and descriptor ->> 'serving_manifest_id' ~ '^ordinary-analysis-serving-manifest:[a-f0-9]{64}$'
    and jsonb_typeof(descriptor -> 'byte_length') = 'number'
    and descriptor ->> 'byte_length' ~ '^[1-9][0-9]*$'
    and (descriptor ->> 'byte_length')::numeric <= 524288
    and descriptor ->> 'sha256' ~ '^[a-f0-9]{64}$'
    and octet_length(p_attachment::text) <= 65536) is not true then
    return false;
  end if;
  file_count := jsonb_array_length(package_files);
  if file_count = 3
    and package_files #>> '{0,relative_path}' = 'local-source-bundle.json'
    and package_files #>> '{1,relative_path}' = 'analysis/phase1a-analysis.json'
    and package_files #>> '{2,relative_path}' = 'analysis/candidate-source-audit.json' then
    receipt_schema := 'storylines-ordinary-analysis-result-package/1.0.0';
  elsif file_count = 5
    and package_files #>> '{0,relative_path}' = 'local-source-bundle.json'
    and package_files #>> '{1,relative_path}' = 'analysis/phase1a-analysis.json'
    and package_files #>> '{2,relative_path}' = 'analysis/candidate-source-audit.json'
    and package_files #>> '{3,relative_path}' = 'analysis/registered-full-run.json'
    and package_files #>> '{4,relative_path}' = 'analysis/registered-snapshot.json' then
    package_job_version := case when authority->'request_binding' ? 'candidate_proof_processing'
      then '1.7.0' else '1.6.0' end;
    if public.storyline_analysis_job_request_valid(
      'storylines-ordinary-analysis-job/' || package_job_version, 'private-package-check',
      '11111111-1111-4111-8111-111111111111', authority#>>'{request_binding,host_id}',
      jsonb_build_object('schema', 'storylines-ordinary-analysis-job-request/' || package_job_version,
        'public', jsonb_build_object('selection_key', 'private-package-check',
          'request_nonce', '11111111-1111-4111-8111-111111111111'),
        'binding', authority->'request_binding')) is not true then return false; end if;
    receipt_schema := case when package_job_version = '1.7.0'
      then 'storylines-ordinary-analysis-result-package/1.3.0'
      else 'storylines-ordinary-analysis-result-package/1.2.0' end;
  elsif file_count between 5 and 12
    and package_files #>> '{0,relative_path}' = 'local-source-bundle.json'
    and package_files #>> '{1,relative_path}' = 'combined-source-bundle.json'
    and package_files #>> array[(file_count - 2)::text,'relative_path']
      = 'analysis/phase1a-analysis.json'
    and package_files #>> array[(file_count - 1)::text,'relative_path']
      = 'analysis/candidate-source-audit.json' then
    for file_index in 2..file_count - 3 loop
      relative_path := package_files #>> array[file_index::text,'relative_path'];
      if relative_path is null or relative_path !~ '^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*/local-source-bundle\.json$'
        or relative_path ~ '(^|/)(\.|\.\.)($|/)' then
        return false;
      end if;
    end loop;
    if (select count(distinct value ->> 'relative_path')
      from jsonb_array_elements(package_files)) <> file_count then
      return false;
    end if;
    receipt_schema := 'storylines-ordinary-analysis-result-package/1.1.0';
  else
    return false;
  end if;
  if receipt_schema not in ('storylines-ordinary-analysis-result-package/1.2.0','storylines-ordinary-analysis-result-package/1.3.0')
    and (authority #>> '{request_binding,extraction_profile_identity,contract_version}'
      = 'storylines-process-extraction/2.10.0'
      or authority #>> '{request_binding,extraction_prompt_version}' = '1.4.0') then
    return false;
  end if;
  if (receipt_schema = 'storylines-ordinary-analysis-result-package/1.0.0'
      and authority->'request_binding' ? 'combined_source_bundle_id')
    or (receipt_schema = 'storylines-ordinary-analysis-result-package/1.1.0'
      and (jsonb_typeof(authority#>'{request_binding,combined_source_bundle_id}') = 'string'
        and authority#>>'{request_binding,combined_source_bundle_id}'
          ~ '^combined-local-source-bundle:[a-f0-9]{64}$') is not true) then
    return false;
  end if;
  for file_index in 0..file_count - 1 loop
    package_file := package_files -> file_index;
    if (jsonb_typeof(package_file) = 'object'
      and package_file ?& array['relative_path','byte_length','sha256']
      and package_file - array['relative_path','byte_length','sha256'] = '{}'::jsonb
      and jsonb_typeof(package_file -> 'relative_path') = 'string'
      and jsonb_typeof(package_file -> 'byte_length') = 'number'
      and package_file ->> 'byte_length' ~ '^[1-9][0-9]*$'
      and (package_file ->> 'byte_length')::numeric <= 52428800
      and package_file ->> 'sha256' ~ '^[a-f0-9]{64}$') is not true then
      return false;
    end if;
    total_bytes := total_bytes + (package_file ->> 'byte_length')::bigint;
  end loop;
  receipt_body := jsonb_build_object('schema', receipt_schema,
    'ordinary_analysis_job_id', authority -> 'ordinary_analysis_job_id',
    'job_version', authority -> 'job_version',
    'request_binding', authority -> 'request_binding',
    'ready_outcome', authority -> 'ready_outcome', 'files', package_files);
  expected_receipt_id := 'ordinary-analysis-result-package-receipt:' || encode(sha256(
    convert_to(public.storyline_canonical_jsonb_text(receipt_body), 'UTF8')), 'hex');
  expected_attachment_id := 'ordinary-analysis-serving-attachment:' || encode(sha256(
    convert_to(public.storyline_canonical_jsonb_text(p_attachment - 'attachment_id'), 'UTF8')),
    'hex');
  return total_bytes <= 134217728
    and p_attachment ->> 'result_package_receipt_id' = expected_receipt_id
    and p_attachment ->> 'attachment_id' = expected_attachment_id;
exception when others then return false;
end;
$$;

create or replace function public.storyline_registered_result_package_guard()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  job_schema text;
  registered_package boolean;
begin
  select schema_version into job_schema from public.storyline_analysis_jobs
    where ordinary_analysis_job_id = new.ordinary_analysis_job_id;
  registered_package := new.attachment #>> '{authority,package_files,3,relative_path}'
    = 'analysis/registered-full-run.json';
  if ((job_schema in ('storylines-ordinary-analysis-job/1.6.0','storylines-ordinary-analysis-job/1.7.0'))
    is distinct from coalesce(registered_package, false)) then
    raise exception 'REGISTERED_RESULT_PACKAGE_JOB_MISMATCH' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.storyline_registered_result_package_guard() from public, anon, authenticated;
grant execute on function public.storyline_registered_result_package_guard() to service_role;
drop trigger if exists storyline_registered_result_package_guard on public.storyline_analysis_serving_attachments;
create trigger storyline_registered_result_package_guard before insert
  on public.storyline_analysis_serving_attachments for each row
  execute function public.storyline_registered_result_package_guard();
