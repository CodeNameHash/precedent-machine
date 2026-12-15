create or replace function public.source_intake_binding_valid(binding jsonb)
returns boolean language plpgsql immutable security invoker set search_path = '' as $$
declare input jsonb; anchor jsonb; policy jsonb; name text; role jsonb; seen text[] := array[]::text[];
begin
  input := binding->'transaction_input';
  anchor := input->'transaction_anchor';
  if (jsonb_typeof(binding) = 'object'
    and binding ?& array['transaction_input','source_role','expected_source_roles','source_policy','execution_policy']
    and ((binding - array['transaction_input','source_role','expected_source_roles','source_policy','execution_policy']
          = '{}'::jsonb)
      or (binding - array['transaction_input','source_role','expected_source_roles','source_policy','execution_policy',
          'assessment_partition'] = '{}'::jsonb
        and jsonb_typeof(binding->'assessment_partition') = 'string'
        and binding->>'assessment_partition' in ('DEVELOPMENT','EVALUATION')))
    and jsonb_typeof(input) = 'object'
    and input - array['target_identity','transaction_anchor','announced_transaction_ordinal'] = '{}'::jsonb
    and jsonb_typeof(input->'target_identity') = 'string' and input->>'target_identity' ~ '^[0-9]{10}$'
    and jsonb_typeof(anchor) = 'object'
    and anchor - array['issuer_cik','accession_number','document_role'] = '{}'::jsonb
    and jsonb_typeof(anchor->'issuer_cik') = 'string' and anchor->>'issuer_cik' ~ '^[0-9]{10}$'
    and jsonb_typeof(anchor->'accession_number') = 'string' and anchor->>'accession_number' ~ '^[0-9]{10}-[0-9]{2}-[0-9]{6}$'
    and jsonb_typeof(anchor->'document_role') = 'string' and anchor->>'document_role' ~ '^[A-Z][A-Z0-9_]{0,127}$'
    and jsonb_typeof(input->'announced_transaction_ordinal') = 'number'
    and input->>'announced_transaction_ordinal' ~ '^(0|[1-9][0-9]{0,15})$'
    and (input->>'announced_transaction_ordinal')::numeric <= 9007199254740991
    and jsonb_typeof(binding->'source_role') = 'string' and binding->>'source_role' ~ '^[A-Z][A-Z0-9_]{0,127}$'
    and jsonb_typeof(binding->'expected_source_roles') = 'array'
    and jsonb_array_length(binding->'expected_source_roles') between 1 and 100) is not true then return false; end if;
  for role in select value from jsonb_array_elements(binding->'expected_source_roles') loop
    if jsonb_typeof(role) <> 'string' or role#>>'{}' !~ '^[A-Z][A-Z0-9_]{0,127}$'
      or role#>>'{}' = any(seen) then return false; end if;
    seen := array_append(seen, role#>>'{}');
  end loop;
  if not (binding->>'source_role' = any(seen)) then return false; end if;
  foreach name in array array['source_policy','execution_policy'] loop
    policy := binding->name;
    if (jsonb_typeof(policy) = 'object' and policy - array['policy_id','version','digest'] = '{}'::jsonb
      and jsonb_typeof(policy->'policy_id') = 'string' and policy->>'policy_id' ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
      and jsonb_typeof(policy->'version') = 'string' and policy->>'version' ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
      and jsonb_typeof(policy->'digest') = 'string' and policy->>'digest' ~ '^[a-f0-9]{64}$') is not true then
      return false;
    end if;
  end loop;
  return true;
exception when others then return false;
end;
$$;

revoke all on function public.source_intake_binding_valid(jsonb) from public, anon, authenticated;
grant execute on function public.source_intake_binding_valid(jsonb) to service_role;

alter table public.storyline_source_intakes
  drop constraint source_intake_request_shape;

alter table public.storyline_source_intakes
  add constraint source_intake_request_shape check ((
    jsonb_typeof(intake_request) = 'object'
    and intake_request ?& array['schema','ordinary_source_intake_id','public','binding','request_digest']
    and intake_request - array['schema','ordinary_source_intake_id','public','binding','request_digest'] = '{}'::jsonb
    and ((intake_request->>'schema' = 'storylines-ordinary-source-intake-request/1.0.0'
        and not (intake_request->'binding' ? 'assessment_partition'))
      or (intake_request->>'schema' = 'storylines-ordinary-source-intake-request/1.1.0'
        and intake_request->'binding' ?& array['transaction_input','source_role','expected_source_roles',
          'source_policy','execution_policy','assessment_partition']
        and (intake_request->'binding') - array['transaction_input','source_role','expected_source_roles',
          'source_policy','execution_policy','assessment_partition'] = '{}'::jsonb
        and jsonb_typeof(intake_request#>'{binding,assessment_partition}') = 'string'
        and intake_request#>>'{binding,assessment_partition}' in ('DEVELOPMENT','EVALUATION')))
    and jsonb_typeof(intake_request->'ordinary_source_intake_id') = 'string'
    and intake_request->>'ordinary_source_intake_id' = ordinary_source_intake_id
    and jsonb_typeof(intake_request->'request_digest') = 'string'
    and intake_request->>'request_digest' ~ '^[a-f0-9]{64}$'
    and jsonb_typeof(intake_request->'public') = 'object'
    and (intake_request->'public') - array['source_selection_key','source_url','request_nonce'] = '{}'::jsonb
    and jsonb_typeof(intake_request#>'{public,source_selection_key}') = 'string'
    and intake_request#>>'{public,source_selection_key}' ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    and jsonb_typeof(intake_request#>'{public,source_url}') = 'string'
    and intake_request#>>'{public,source_url}' ~ '^https://www\.sec\.gov/Archives/edgar/data/[0-9]{1,10}/[0-9]{18}/[A-Za-z0-9][A-Za-z0-9._-]{0,255}$'
    and jsonb_typeof(intake_request#>'{public,request_nonce}') = 'string'
    and intake_request#>>'{public,request_nonce}' ~* '^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
    and jsonb_typeof(intake_request->'binding') = 'object'
    and octet_length(intake_request::text) <= 65536
  ) is true);

alter table public.storyline_analysis_jobs
  drop constraint storyline_analysis_jobs_schema_check,
  drop constraint storyline_analysis_jobs_request_check;

alter table public.storyline_analysis_jobs
  add constraint storyline_analysis_jobs_schema_check check (
    schema_version in ('storylines-ordinary-analysis-job/1.0.0',
      'storylines-ordinary-analysis-job/1.1.0')),
  add constraint storyline_analysis_jobs_request_check check ((
    jsonb_typeof(request) = 'object'
    and request ?& array['schema', 'public', 'binding']
    and request - array['schema', 'public', 'binding'] = '{}'::jsonb
    and jsonb_typeof(request -> 'schema') = 'string'
    and ((schema_version = 'storylines-ordinary-analysis-job/1.0.0'
        and request ->> 'schema' = 'storylines-ordinary-analysis-job-request/1.0.0'
        and request -> 'binding' ?& array['host_id', 'source_bundle_id',
          'extraction_profile_identity', 'source_audit_profile_identity', 'runner_version',
          'provider_settings_digest']
        and (request -> 'binding') - array['host_id', 'source_bundle_id',
          'extraction_profile_identity', 'source_audit_profile_identity', 'runner_version',
          'provider_settings_digest'] = '{}'::jsonb)
      or (schema_version = 'storylines-ordinary-analysis-job/1.1.0'
        and request ->> 'schema' = 'storylines-ordinary-analysis-job-request/1.1.0'
        and request -> 'binding' ?& array['host_id', 'source_bundle_id',
          'extraction_profile_identity', 'source_audit_profile_identity', 'runner_version',
          'provider_settings_digest', 'assessment_partition']
        and (request -> 'binding') - array['host_id', 'source_bundle_id',
          'extraction_profile_identity', 'source_audit_profile_identity', 'runner_version',
          'provider_settings_digest', 'assessment_partition'] = '{}'::jsonb
        and jsonb_typeof(request #> '{binding,assessment_partition}') = 'string'
        and request #>> '{binding,assessment_partition}' in ('DEVELOPMENT','EVALUATION')))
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
  ) is true);

create or replace function public.storyline_ensure_analysis_job(p_job jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved public.storyline_analysis_jobs%rowtype;
  binding_keys text[] := array['host_id', 'source_bundle_id', 'extraction_profile_identity',
    'source_audit_profile_identity', 'runner_version', 'provider_settings_digest'];
begin
  if p_job is null
    or jsonb_typeof(p_job) <> 'object'
    or not (p_job ?& array['schema', 'ordinary_analysis_job_id', 'request', 'status', 'version',
      'created_at', 'updated_at', 'claim', 'outcome'])
    or p_job - array['schema', 'ordinary_analysis_job_id', 'request', 'status', 'version',
      'created_at', 'updated_at', 'claim', 'outcome'] <> '{}'::jsonb
    or not ((p_job ->> 'schema' = 'storylines-ordinary-analysis-job/1.0.0'
        and p_job #>> '{request,schema}' = 'storylines-ordinary-analysis-job-request/1.0.0'
        and p_job #> '{request,binding}' ?& binding_keys
        and (p_job #> '{request,binding}') - binding_keys = '{}'::jsonb)
      or (p_job ->> 'schema' = 'storylines-ordinary-analysis-job/1.1.0'
        and p_job #>> '{request,schema}' = 'storylines-ordinary-analysis-job-request/1.1.0'
        and p_job #> '{request,binding}' ?& array_append(binding_keys, 'assessment_partition')
        and (p_job #> '{request,binding}') - array_append(binding_keys, 'assessment_partition')
          = '{}'::jsonb
        and jsonb_typeof(p_job #> '{request,binding,assessment_partition}') = 'string'
        and p_job #>> '{request,binding,assessment_partition}' in ('DEVELOPMENT','EVALUATION')))
    or (p_job ->> 'ordinary_analysis_job_id') !~ '^ordinary-analysis-job:[a-f0-9]{64}$'
    or jsonb_typeof(p_job -> 'request') <> 'object'
    or not (p_job -> 'request' ?& array['schema', 'public', 'binding'])
    or (p_job -> 'request') - array['schema', 'public', 'binding'] <> '{}'::jsonb
    or jsonb_typeof(p_job #> '{request,public}') <> 'object'
    or not (p_job #> '{request,public}' ?& array['selection_key', 'request_nonce'])
    or (p_job #> '{request,public}') - array['selection_key', 'request_nonce'] <> '{}'::jsonb
    or (p_job #>> '{request,public,selection_key}') !~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    or (p_job #>> '{request,public,request_nonce}') !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
    or jsonb_typeof(p_job #> '{request,binding}') <> 'object'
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

revoke all on function public.storyline_ensure_analysis_job(jsonb)
  from public, anon, authenticated;
grant execute on function public.storyline_ensure_analysis_job(jsonb) to service_role;
