create table public.storyline_analysis_completed_audit_retry_reconciliations (
  reconciliation_proof_id text primary key
    check (reconciliation_proof_id ~ '^ordinary-analysis-completed-audit-retry-reconciliation-proof:[a-f0-9]{64}$'),
  ordinary_analysis_job_id text not null
    references public.storyline_analysis_jobs(ordinary_analysis_job_id),
  prior_job_version bigint not null check (prior_job_version > 0),
  unique (ordinary_analysis_job_id, prior_job_version),
  reconciliation jsonb not null,
  reconciled_at timestamptz not null,
  constraint storyline_completed_audit_retry_reconciliation_shape check ((
    jsonb_typeof(reconciliation) = 'object'
    and reconciliation ?& array['reconciliation_id','schema','proof','ordinary_analysis_job_id',
      'prior_job_version','resulting_job_version','reconciled_at','resulting_status','resulting_outcome']
    and reconciliation - array['reconciliation_id','schema','proof','ordinary_analysis_job_id',
      'prior_job_version','resulting_job_version','reconciled_at','resulting_status','resulting_outcome'] = '{}'::jsonb
    and reconciliation->>'schema' = 'storylines-ordinary-analysis-completed-audit-retry-reconciliation/1.0.0'
    and reconciliation#>>'{proof,reconciliation_proof_id}' = reconciliation_proof_id
    and reconciliation_proof_id = 'ordinary-analysis-completed-audit-retry-reconciliation-proof:' ||
      encode(sha256(convert_to(public.storyline_canonical_jsonb_text(
        (reconciliation->'proof') - 'reconciliation_proof_id'),'UTF8')),'hex')
    and reconciliation->>'reconciliation_id' = 'ordinary-analysis-completed-audit-retry-reconciliation:' ||
      encode(sha256(convert_to(public.storyline_canonical_jsonb_text(
        reconciliation - 'reconciliation_id'),'UTF8')),'hex')
    and reconciliation->>'ordinary_analysis_job_id' = ordinary_analysis_job_id
    and reconciliation#>>'{proof,ordinary_analysis_job_id}' = ordinary_analysis_job_id
    and jsonb_typeof(reconciliation->'prior_job_version') = 'number'
    and (reconciliation->>'prior_job_version')::numeric = prior_job_version
    and jsonb_typeof(reconciliation->'resulting_job_version') = 'number'
    and (reconciliation->>'resulting_job_version')::numeric =
      (reconciliation->>'prior_job_version')::numeric + 1
    and reconciliation#>>'{proof,expected_job_version}' = reconciliation->>'prior_job_version'
    and reconciliation->>'resulting_status' = 'PAUSED'
    and reconciliation->'resulting_outcome' = reconciliation#>'{proof,resulting_outcome}'
    and reconciliation#>>'{resulting_outcome,code}' = 'ORDINARY_ANALYSIS_CLEAN_PAUSE'
    and reconciliation->>'reconciled_at' =
      to_char(reconciled_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  ) is true)
);
alter table public.storyline_analysis_completed_audit_retry_reconciliations enable row level security;
revoke all on table public.storyline_analysis_completed_audit_retry_reconciliations
  from public, anon, authenticated, service_role;
grant select, insert on table public.storyline_analysis_completed_audit_retry_reconciliations to service_role;

create function public.storyline_reconcile_completed_analysis_audit_retry(p_proof jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  saved public.storyline_analysis_jobs%rowtype;
  existing public.storyline_analysis_completed_audit_retry_reconciliations%rowtype;
  expected_proof_id text;
  reconciled timestamptz;
  receipt_body jsonb;
  receipt jsonb;
begin
  if (jsonb_typeof(p_proof) = 'object'
    and p_proof ?& array['reconciliation_proof_id','schema','ordinary_analysis_job_id','expected_job_version','expected_job_request','expected_host_id','expected_prior_status','expected_prior_outcome','original_worker_state_schema','original_worker_record_sha256','original_worker_file_sha256','audit_run_id','base_analysis_snapshot_id','base_analysis_snapshot_digest','audit_profile_identity','audit_batch_id','failed_model_run_id','completed_model_run_id','model_request_digest','provider_request_digest','provider_invocation_digest','original_attempt_id','original_attempt_record_sha256','retry_attempt_id','retry_attempt_record_sha256','accepted_retry_validation_digest','recovery_reservation_event_id','recovery_completion_event_id','completed_batch_ids_digest','completed_batch_count','total_batch_count','completed_source_units','total_source_units','expected_durable_reserved_calls','resulting_outcome']
    and p_proof - array['reconciliation_proof_id','schema','ordinary_analysis_job_id','expected_job_version','expected_job_request','expected_host_id','expected_prior_status','expected_prior_outcome','original_worker_state_schema','original_worker_record_sha256','original_worker_file_sha256','audit_run_id','base_analysis_snapshot_id','base_analysis_snapshot_digest','audit_profile_identity','audit_batch_id','failed_model_run_id','completed_model_run_id','model_request_digest','provider_request_digest','provider_invocation_digest','original_attempt_id','original_attempt_record_sha256','retry_attempt_id','retry_attempt_record_sha256','accepted_retry_validation_digest','recovery_reservation_event_id','recovery_completion_event_id','completed_batch_ids_digest','completed_batch_count','total_batch_count','completed_source_units','total_source_units','expected_durable_reserved_calls','resulting_outcome'] = '{}'::jsonb
    and p_proof->>'schema' = 'storylines-ordinary-analysis-completed-audit-retry-reconciliation-proof/1.0.0'
    and jsonb_typeof(p_proof->'ordinary_analysis_job_id') = 'string' and p_proof->>'ordinary_analysis_job_id' ~ '^ordinary-analysis-job:[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'audit_run_id') = 'string' and p_proof->>'audit_run_id' ~ '^candidate-source-audit-run:[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'base_analysis_snapshot_id') = 'string' and p_proof->>'base_analysis_snapshot_id' ~ '^analysis-snapshot:[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'audit_batch_id') = 'string' and p_proof->>'audit_batch_id' ~ '^candidate-source-audit-batch:[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'failed_model_run_id') = 'string' and p_proof->>'failed_model_run_id' ~ '^candidate-source-audit-model-run:[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'completed_model_run_id') = 'string' and p_proof->>'completed_model_run_id' ~ '^candidate-source-audit-model-run:[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'model_request_digest') = 'string' and p_proof->>'model_request_digest' ~ '^model-request:[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'original_attempt_id') = 'string' and p_proof->>'original_attempt_id' ~ '^codex-cli-attempt:[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'retry_attempt_id') = 'string' and p_proof->>'retry_attempt_id' ~ '^codex-cli-attempt:[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'recovery_reservation_event_id') = 'string' and p_proof->>'recovery_reservation_event_id' ~ '^candidate-source-audit-recovery-event:[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'recovery_completion_event_id') = 'string' and p_proof->>'recovery_completion_event_id' ~ '^candidate-source-audit-recovery-event:[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'original_worker_record_sha256') = 'string' and p_proof->>'original_worker_record_sha256' ~ '^[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'original_worker_file_sha256') = 'string' and p_proof->>'original_worker_file_sha256' ~ '^[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'base_analysis_snapshot_digest') = 'string' and p_proof->>'base_analysis_snapshot_digest' ~ '^[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'provider_request_digest') = 'string' and p_proof->>'provider_request_digest' ~ '^[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'provider_invocation_digest') = 'string' and p_proof->>'provider_invocation_digest' ~ '^[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'original_attempt_record_sha256') = 'string' and p_proof->>'original_attempt_record_sha256' ~ '^[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'retry_attempt_record_sha256') = 'string' and p_proof->>'retry_attempt_record_sha256' ~ '^[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'accepted_retry_validation_digest') = 'string' and p_proof->>'accepted_retry_validation_digest' ~ '^[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'completed_batch_ids_digest') = 'string' and p_proof->>'completed_batch_ids_digest' ~ '^[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'expected_job_version') = 'number' and p_proof->>'expected_job_version' ~ '^[1-9][0-9]*$' and (p_proof->>'expected_job_version')::numeric <= 9007199254740990
    and jsonb_typeof(p_proof->'completed_batch_count') = 'number' and p_proof->>'completed_batch_count' ~ '^[1-9][0-9]*$' and (p_proof->>'completed_batch_count')::numeric <= 9007199254740991
    and jsonb_typeof(p_proof->'total_batch_count') = 'number' and p_proof->>'total_batch_count' ~ '^[1-9][0-9]*$' and (p_proof->>'total_batch_count')::numeric <= 9007199254740991
    and jsonb_typeof(p_proof->'completed_source_units') = 'number' and p_proof->>'completed_source_units' ~ '^[1-9][0-9]*$' and (p_proof->>'completed_source_units')::numeric <= 9007199254740991
    and jsonb_typeof(p_proof->'total_source_units') = 'number' and p_proof->>'total_source_units' ~ '^[1-9][0-9]*$' and (p_proof->>'total_source_units')::numeric <= 9007199254740991
    and jsonb_typeof(p_proof->'expected_durable_reserved_calls') = 'number' and p_proof->>'expected_durable_reserved_calls' ~ '^[1-9][0-9]*$' and (p_proof->>'expected_durable_reserved_calls')::numeric <= 9007199254740991
    and jsonb_typeof(p_proof->'expected_job_request') = 'object'
    and jsonb_typeof(p_proof->'expected_host_id') = 'string'
    and p_proof->>'expected_host_id' ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    and p_proof#>>'{expected_job_request,binding,host_id}' = p_proof->>'expected_host_id'
    and p_proof->>'expected_prior_status' = 'RECOVERY_REQUIRED'
    and p_proof->'expected_prior_outcome' = '{"code":"ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN"}'::jsonb
    and p_proof->>'original_worker_state_schema' = 'storylines-ordinary-analysis-worker-state/1.4.0'
    and jsonb_typeof(p_proof->'audit_profile_identity') = 'object'
    and (p_proof->'audit_profile_identity') ?& array['profile_id','version','contract_version','digest']
    and (p_proof->'audit_profile_identity') - array['profile_id','version','contract_version','digest'] = '{}'::jsonb
    and jsonb_typeof(p_proof#>'{audit_profile_identity,profile_id}') = 'string' and length(p_proof#>>'{audit_profile_identity,profile_id}') > 0
    and jsonb_typeof(p_proof#>'{audit_profile_identity,version}') = 'string' and length(p_proof#>>'{audit_profile_identity,version}') > 0
    and jsonb_typeof(p_proof#>'{audit_profile_identity,contract_version}') = 'string' and length(p_proof#>>'{audit_profile_identity,contract_version}') > 0
    and jsonb_typeof(p_proof#>'{audit_profile_identity,digest}') = 'string'
    and p_proof#>>'{audit_profile_identity,digest}' ~ '^[a-f0-9]{64}$'
    and p_proof->'audit_profile_identity' = p_proof#>'{expected_job_request,binding,source_audit_profile_identity}'
    and p_proof->>'failed_model_run_id' <> p_proof->>'completed_model_run_id'
    and p_proof->>'original_attempt_id' <> p_proof->>'retry_attempt_id'
    and p_proof->>'recovery_reservation_event_id' <> p_proof->>'recovery_completion_event_id'
    and (p_proof->>'completed_batch_count')::numeric < (p_proof->>'total_batch_count')::numeric
    and p_proof->'completed_source_units' = p_proof->'total_source_units'
    and p_proof->'resulting_outcome' = jsonb_build_object('code','ORDINARY_ANALYSIS_CLEAN_PAUSE','completed_source_units',p_proof->'completed_source_units','total_source_units',p_proof->'total_source_units')) is not true then
    raise exception 'ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_PROOF_INVALID'
      using errcode = '22023';
  end if;
  expected_proof_id := 'ordinary-analysis-completed-audit-retry-reconciliation-proof:' ||
    encode(sha256(convert_to(public.storyline_canonical_jsonb_text(
      p_proof - 'reconciliation_proof_id'),'UTF8')),'hex');
  if p_proof->>'reconciliation_proof_id' is distinct from expected_proof_id then
    raise exception 'ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_PROOF_INVALID'
      using errcode = '22023';
  end if;
  select * into saved from public.storyline_analysis_jobs
    where ordinary_analysis_job_id = p_proof->>'ordinary_analysis_job_id' for update;
  select * into existing from public.storyline_analysis_completed_audit_retry_reconciliations
    where reconciliation_proof_id = expected_proof_id;
  if found then
    if saved.ordinary_analysis_job_id is null or saved.status <> 'PAUSED'
      or saved.version <> (p_proof->>'expected_job_version')::bigint + 1
      or saved.request is distinct from p_proof->'expected_job_request'
      or saved.host_id <> p_proof->>'expected_host_id' or saved.claim is not null
      or saved.outcome is distinct from p_proof->'resulting_outcome'
      or existing.ordinary_analysis_job_id <> saved.ordinary_analysis_job_id
      or existing.reconciliation->'proof' is distinct from p_proof
      or existing.reconciliation->>'reconciled_at' <>
        to_char(saved.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') then
      raise exception 'ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_CONFLICT'
        using errcode = '40001';
    end if;
    return jsonb_build_object('job',jsonb_build_object('schema',saved.schema_version,
    'ordinary_analysis_job_id',saved.ordinary_analysis_job_id,'request',saved.request,
    'status',saved.status,'version',saved.version,
    'created_at',to_char(saved.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updated_at',to_char(saved.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'claim',saved.claim,'outcome',saved.outcome),'reconciliation',existing.reconciliation);
  end if;
  if saved.ordinary_analysis_job_id is null or saved.status <> 'RECOVERY_REQUIRED'
    or saved.version <> (p_proof->>'expected_job_version')::bigint
    or saved.request is distinct from p_proof->'expected_job_request'
    or saved.host_id <> p_proof->>'expected_host_id' or saved.claim is not null
    or saved.outcome is distinct from p_proof->'expected_prior_outcome'
    or exists (select 1 from public.storyline_analysis_completed_audit_retry_reconciliations
      where ordinary_analysis_job_id = saved.ordinary_analysis_job_id
        and prior_job_version = (p_proof->>'expected_job_version')::bigint) then
    raise exception 'ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_STATE_INVALID'
      using errcode = '40001';
  end if;
  reconciled := date_trunc('milliseconds',clock_timestamp());
  update public.storyline_analysis_jobs set status='PAUSED',version=version+1,
    updated_at=reconciled,claim=null,outcome=p_proof->'resulting_outcome'
    where ordinary_analysis_job_id=saved.ordinary_analysis_job_id returning * into saved;
  receipt_body := jsonb_build_object('schema','storylines-ordinary-analysis-completed-audit-retry-reconciliation/1.0.0',
    'proof',p_proof,'ordinary_analysis_job_id',saved.ordinary_analysis_job_id,
    'prior_job_version',(p_proof->>'expected_job_version')::bigint,
    'resulting_job_version',saved.version,
    'reconciled_at',to_char(reconciled at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'resulting_status','PAUSED','resulting_outcome',saved.outcome);
  receipt := jsonb_build_object('reconciliation_id','ordinary-analysis-completed-audit-retry-reconciliation:' ||
    encode(sha256(convert_to(public.storyline_canonical_jsonb_text(receipt_body),'UTF8')),'hex')) || receipt_body;
  insert into public.storyline_analysis_completed_audit_retry_reconciliations(
    reconciliation_proof_id,ordinary_analysis_job_id,prior_job_version,reconciliation,reconciled_at)
    values(expected_proof_id,saved.ordinary_analysis_job_id,
      (p_proof->>'expected_job_version')::bigint,receipt,reconciled);
  return jsonb_build_object('job',jsonb_build_object('schema',saved.schema_version,
    'ordinary_analysis_job_id',saved.ordinary_analysis_job_id,'request',saved.request,
    'status',saved.status,'version',saved.version,
    'created_at',to_char(saved.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updated_at',to_char(saved.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'claim',saved.claim,'outcome',saved.outcome),'reconciliation',receipt);
end;
$$;
revoke all on function public.storyline_reconcile_completed_analysis_audit_retry(jsonb)
  from public, anon, authenticated;
grant execute on function public.storyline_reconcile_completed_analysis_audit_retry(jsonb)
  to service_role;
