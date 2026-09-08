do $$
declare definition text;
declare installed text;
declare anchor text := '''ORDINARY_ANALYSIS_RUN_FAILED''::text]';
declare replacement text := '''ORDINARY_ANALYSIS_RUN_FAILED''::text, ''ORDINARY_ANALYSIS_AUDIT_RECOVERY_EXHAUSTED''::text]';
begin
  select pg_get_constraintdef(oid) into definition from pg_constraint
    where conrelid = 'public.storyline_analysis_jobs'::regclass
      and conname = 'storyline_analysis_jobs_state_check';
  if definition is null
    or encode(sha256(convert_to(definition,'UTF8')),'hex') <>
      '096d3a8f64872f198d82c5a5155404050a1c7fe35bb34aff21082e2cc6507897'
    or position('ORDINARY_ANALYSIS_AUDIT_RECOVERY_EXHAUSTED' in definition) > 0
    or (length(definition)-length(replace(definition,anchor,'')))/length(anchor) <> 1 then
    raise exception 'ORDINARY_ANALYSIS_AUDIT_RECOVERY_CONSTRAINT_INVALID';
  end if;
  execute 'alter table public.storyline_analysis_jobs drop constraint storyline_analysis_jobs_state_check';
  definition := replace(definition,anchor,replacement);
  execute 'alter table public.storyline_analysis_jobs add constraint storyline_analysis_jobs_state_check ' || definition;
  select pg_get_constraintdef(oid) into installed from pg_constraint
    where conrelid='public.storyline_analysis_jobs'::regclass
      and conname='storyline_analysis_jobs_state_check';
  if installed is distinct from definition then
    raise exception 'ORDINARY_ANALYSIS_AUDIT_RECOVERY_CONSTRAINT_INVALID';
  end if;
  if encode(sha256(convert_to(installed,'UTF8')),'hex') <>
    '9bf9d3b66f1a21e06f60e4cd1bad4bdcfd3f0e6644123452a7b489b3c0abf18e' then
    raise exception 'ORDINARY_ANALYSIS_AUDIT_RECOVERY_CONSTRAINT_INVALID';
  end if;
end;
$$;

create table public.storyline_analysis_audit_recovery_terminalisations (
  terminalisation_proof_id text primary key
    check (terminalisation_proof_id ~ '^ordinary-analysis-audit-recovery-terminalisation-proof:[a-f0-9]{64}$'),
  ordinary_analysis_job_id text unique not null
    references public.storyline_analysis_jobs(ordinary_analysis_job_id),
  terminalisation jsonb not null,
  terminalised_at timestamptz not null,
  constraint storyline_analysis_audit_recovery_terminalisations_shape_check check ((
    jsonb_typeof(terminalisation) = 'object'
    and terminalisation ?& array['terminalisation_id','schema','proof',
      'ordinary_analysis_job_id','prior_job_version','resulting_job_version','terminalised_at',
      'resulting_status','resulting_outcome']
    and terminalisation - array['terminalisation_id','schema','proof',
      'ordinary_analysis_job_id','prior_job_version','resulting_job_version','terminalised_at',
      'resulting_status','resulting_outcome'] = '{}'::jsonb
    and terminalisation->>'schema' =
      'storylines-ordinary-analysis-audit-recovery-terminalisation/1.0.0'
    and terminalisation#>>'{proof,terminalisation_proof_id}' = terminalisation_proof_id
    and terminalisation_proof_id =
      'ordinary-analysis-audit-recovery-terminalisation-proof:' || encode(sha256(convert_to(
        public.storyline_canonical_jsonb_text(
          (terminalisation->'proof') - 'terminalisation_proof_id'),'UTF8')),'hex')
    and terminalisation->>'ordinary_analysis_job_id' = ordinary_analysis_job_id
    and terminalisation->>'terminalisation_id' =
      'ordinary-analysis-audit-recovery-terminalisation:' || encode(sha256(convert_to(
        public.storyline_canonical_jsonb_text(terminalisation - 'terminalisation_id'),'UTF8')),'hex')
    and jsonb_typeof(terminalisation->'prior_job_version') = 'number'
    and jsonb_typeof(terminalisation->'resulting_job_version') = 'number'
    and (terminalisation->>'resulting_job_version')::numeric =
      (terminalisation->>'prior_job_version')::numeric + 1
    and terminalisation#>>'{proof,expected_job_version}' =
      terminalisation->>'prior_job_version'
    and terminalisation->>'resulting_status' = 'FAILED'
    and terminalisation#>>'{resulting_outcome,code}' =
      'ORDINARY_ANALYSIS_AUDIT_RECOVERY_EXHAUSTED'
    and terminalisation->>'terminalised_at' =
      to_char(terminalised_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  ) is true)
);

alter table public.storyline_analysis_audit_recovery_terminalisations enable row level security;
revoke all on table public.storyline_analysis_audit_recovery_terminalisations
  from public, anon, authenticated, service_role;
grant select, insert on table public.storyline_analysis_audit_recovery_terminalisations
  to service_role;

create or replace function public.storyline_fail_exhausted_analysis_audit_recovery(p_proof jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  saved public.storyline_analysis_jobs%rowtype;
  existing public.storyline_analysis_audit_recovery_terminalisations%rowtype;
  proof_body jsonb;
  expected_proof_id text;
  terminalised timestamptz;
  terminalisation_body jsonb;
  terminalisation jsonb;
begin
  if (jsonb_typeof(p_proof) = 'object'
    and p_proof ?& array['terminalisation_proof_id','schema','resolution',
      'ordinary_analysis_job_id','expected_job_version','expected_job_request','expected_host_id',
      'expected_status','expected_claim','expected_outcome','original_worker_state_record_sha256',
      'original_worker_state_file_sha256','audit_run_id','audit_batch_id','failed_model_run_id',
      'model_request_digest','provider_request_digest','provider_invocation_digest',
      'original_attempt','retry_attempt','exhausted_durable_reserved_calls']
    and p_proof - array['terminalisation_proof_id','schema','resolution',
      'ordinary_analysis_job_id','expected_job_version','expected_job_request','expected_host_id',
      'expected_status','expected_claim','expected_outcome','original_worker_state_record_sha256',
      'original_worker_state_file_sha256','audit_run_id','audit_batch_id','failed_model_run_id',
      'model_request_digest','provider_request_digest','provider_invocation_digest',
      'original_attempt','retry_attempt','exhausted_durable_reserved_calls'] = '{}'::jsonb
    and p_proof->>'schema' =
      'storylines-ordinary-analysis-audit-recovery-terminalisation-proof/1.0.0'
    and p_proof->>'resolution' = 'AUDIT_RECOVERY_EXHAUSTED'
    and p_proof->>'ordinary_analysis_job_id' ~ '^ordinary-analysis-job:[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'expected_job_version') = 'number'
    and p_proof->>'expected_job_version' ~ '^[1-9][0-9]*$'
    and (p_proof->>'expected_job_version')::numeric <= 9007199254740991
    and jsonb_typeof(p_proof->'expected_job_request') = 'object'
    and p_proof->>'expected_host_id' ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    and p_proof#>>'{expected_job_request,binding,host_id}' = p_proof->>'expected_host_id'
    and p_proof->>'expected_status' = 'RECOVERY_REQUIRED'
    and p_proof->'expected_claim' = 'null'::jsonb
    and p_proof->'expected_outcome' =
      '{"code":"ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN"}'::jsonb
    and p_proof->>'original_worker_state_record_sha256' ~ '^[a-f0-9]{64}$'
    and p_proof->>'original_worker_state_file_sha256' ~ '^[a-f0-9]{64}$'
    and p_proof->>'audit_run_id' ~ '^candidate-source-audit-run:[a-f0-9]{64}$'
    and p_proof->>'audit_batch_id' ~ '^candidate-source-audit-batch:[a-f0-9]{64}$'
    and p_proof->>'failed_model_run_id' ~ '^candidate-source-audit-model-run:[a-f0-9]{64}$'
    and p_proof->>'model_request_digest' ~ '^model-request:[a-f0-9]{64}$'
    and p_proof->>'provider_request_digest' ~ '^[a-f0-9]{64}$'
    and p_proof->>'provider_invocation_digest' ~ '^[a-f0-9]{64}$'
    and jsonb_typeof(p_proof->'exhausted_durable_reserved_calls') = 'number'
    and p_proof->>'exhausted_durable_reserved_calls' ~ '^[1-9][0-9]*$'
    and (p_proof->>'exhausted_durable_reserved_calls')::numeric <= 9007199254740991
    and jsonb_typeof(p_proof->'original_attempt') = 'object'
    and p_proof->'original_attempt' ?& array['attempt_id','journal_record_sha256',
      'journal_file_sha256','state','failure_code','exit_signal','final_response_state']
    and (p_proof->'original_attempt') - array['attempt_id','journal_record_sha256',
      'journal_file_sha256','state','failure_code','exit_signal','final_response_state'] = '{}'::jsonb
    and jsonb_typeof(p_proof->'retry_attempt') = 'object'
    and p_proof->'retry_attempt' ?& array['attempt_id','retry_of_attempt_id',
      'journal_record_sha256','journal_file_sha256','state','failure_code','exit_signal',
      'final_response_state']
    and (p_proof->'retry_attempt') - array['attempt_id','retry_of_attempt_id',
      'journal_record_sha256','journal_file_sha256','state','failure_code','exit_signal',
      'final_response_state'] = '{}'::jsonb
    and p_proof#>>'{original_attempt,attempt_id}' ~ '^codex-cli-attempt:[a-f0-9]{64}$'
    and p_proof#>>'{retry_attempt,attempt_id}' ~ '^codex-cli-attempt:[a-f0-9]{64}$'
    and p_proof#>>'{retry_attempt,retry_of_attempt_id}' = p_proof#>>'{original_attempt,attempt_id}'
    and p_proof#>>'{retry_attempt,attempt_id}' <> p_proof#>>'{original_attempt,attempt_id}'
    and p_proof#>>'{original_attempt,journal_record_sha256}' ~ '^[a-f0-9]{64}$'
    and p_proof#>>'{original_attempt,journal_file_sha256}' ~ '^[a-f0-9]{64}$'
    and p_proof#>>'{retry_attempt,journal_record_sha256}' ~ '^[a-f0-9]{64}$'
    and p_proof#>>'{retry_attempt,journal_file_sha256}' ~ '^[a-f0-9]{64}$'
    and p_proof#>>'{original_attempt,state}' = 'TRANSPORT_FAILED'
    and p_proof#>>'{retry_attempt,state}' = 'TRANSPORT_FAILED'
    and p_proof#>>'{original_attempt,failure_code}' = 'CODEX_CLI_TIMEOUT'
    and p_proof#>>'{retry_attempt,failure_code}' = 'CODEX_CLI_TIMEOUT'
    and p_proof#>>'{original_attempt,exit_signal}' = 'SIGTERM'
    and p_proof#>>'{retry_attempt,exit_signal}' = 'SIGTERM'
    and p_proof#>>'{original_attempt,final_response_state}' = 'MISSING'
    and p_proof#>>'{retry_attempt,final_response_state}' = 'MISSING') is not true then
    raise exception 'ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_PROOF_INVALID'
      using errcode = '22023';
  end if;

  proof_body := p_proof - 'terminalisation_proof_id';
  expected_proof_id := 'ordinary-analysis-audit-recovery-terminalisation-proof:' || encode(sha256(
    convert_to(public.storyline_canonical_jsonb_text(proof_body),'UTF8')),'hex');
  if p_proof->>'terminalisation_proof_id' <> expected_proof_id then
    raise exception 'ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_PROOF_INVALID'
      using errcode = '22023';
  end if;

  select * into saved from public.storyline_analysis_jobs
    where ordinary_analysis_job_id = p_proof->>'ordinary_analysis_job_id' for update;
  select * into existing from public.storyline_analysis_audit_recovery_terminalisations
    where terminalisation_proof_id = expected_proof_id;

  if found and existing.terminalisation_proof_id is not null then
    if saved.status <> 'FAILED' or saved.version <> (p_proof->>'expected_job_version')::bigint + 1
      or saved.request is distinct from p_proof->'expected_job_request'
      or saved.host_id <> p_proof->>'expected_host_id' or saved.claim is not null
      or saved.outcome is distinct from
        '{"code":"ORDINARY_ANALYSIS_AUDIT_RECOVERY_EXHAUSTED"}'::jsonb
      or existing.ordinary_analysis_job_id <> saved.ordinary_analysis_job_id
      or existing.terminalisation->'proof' is distinct from p_proof
      or existing.terminalisation->>'terminalised_at' <>
        to_char(saved.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') then
      raise exception 'ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_CONFLICT'
        using errcode = '40001';
    end if;
    return jsonb_build_object('job',jsonb_build_object('schema',saved.schema_version,
      'ordinary_analysis_job_id',saved.ordinary_analysis_job_id,'request',saved.request,
      'status',saved.status,'version',saved.version,
      'created_at',to_char(saved.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'updated_at',to_char(saved.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'claim',saved.claim,'outcome',saved.outcome),
      'terminalisation',existing.terminalisation);
  end if;

  if saved.ordinary_analysis_job_id is null or saved.status <> 'RECOVERY_REQUIRED'
    or saved.version <> (p_proof->>'expected_job_version')::bigint
    or saved.request is distinct from p_proof->'expected_job_request'
    or saved.host_id <> p_proof->>'expected_host_id' or saved.claim is not null
    or saved.outcome is distinct from p_proof->'expected_outcome'
    or exists (select 1 from public.storyline_analysis_audit_recovery_terminalisations
      where ordinary_analysis_job_id = saved.ordinary_analysis_job_id) then
    raise exception 'ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_STATE_INVALID'
      using errcode = '40001';
  end if;

  terminalised := date_trunc('milliseconds',clock_timestamp());
  update public.storyline_analysis_jobs set status='FAILED',version=version+1,
    updated_at=terminalised,claim=null,
    outcome='{"code":"ORDINARY_ANALYSIS_AUDIT_RECOVERY_EXHAUSTED"}'::jsonb
    where ordinary_analysis_job_id=saved.ordinary_analysis_job_id returning * into saved;
  terminalisation_body := jsonb_build_object(
    'schema','storylines-ordinary-analysis-audit-recovery-terminalisation/1.0.0',
    'proof',p_proof,'ordinary_analysis_job_id',saved.ordinary_analysis_job_id,
    'prior_job_version',(p_proof->>'expected_job_version')::bigint,
    'resulting_job_version',saved.version,
    'terminalised_at',to_char(terminalised at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'resulting_status','FAILED','resulting_outcome',saved.outcome);
  terminalisation := jsonb_build_object('terminalisation_id',
    'ordinary-analysis-audit-recovery-terminalisation:' || encode(sha256(convert_to(
      public.storyline_canonical_jsonb_text(terminalisation_body),'UTF8')),'hex')) || terminalisation_body;
  insert into public.storyline_analysis_audit_recovery_terminalisations(
    terminalisation_proof_id,ordinary_analysis_job_id,terminalisation,terminalised_at)
    values(expected_proof_id,saved.ordinary_analysis_job_id,terminalisation,terminalised);
  return jsonb_build_object('job',jsonb_build_object('schema',saved.schema_version,
    'ordinary_analysis_job_id',saved.ordinary_analysis_job_id,'request',saved.request,
    'status',saved.status,'version',saved.version,
    'created_at',to_char(saved.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updated_at',to_char(saved.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'claim',saved.claim,'outcome',saved.outcome),'terminalisation',terminalisation);
end;
$$;

revoke all on function public.storyline_fail_exhausted_analysis_audit_recovery(jsonb)
  from public, anon, authenticated;
grant execute on function public.storyline_fail_exhausted_analysis_audit_recovery(jsonb)
  to service_role;
