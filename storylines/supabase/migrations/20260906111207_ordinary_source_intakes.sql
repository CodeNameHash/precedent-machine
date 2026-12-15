create table if not exists public.storyline_source_intakes (
  ordinary_source_intake_id text primary key
    check (ordinary_source_intake_id ~ '^ordinary-source-intake:[a-f0-9]{64}$'),
  intake_request jsonb not null,
  request_nonce uuid generated always as ((intake_request#>>'{public,request_nonce}')::uuid) stored unique,
  host_id text not null check (host_id ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'),
  status text not null check (status in ('QUEUED','FETCH_RESERVED','SOURCE_UNSUPPORTED',
    'FAILED','RECOVERY_REQUIRED','ANALYSIS_ENQUEUED')),
  version bigint not null check (version between 0 and 9007199254740991),
  created_at timestamptz not null,
  updated_at timestamptz not null check (updated_at >= created_at),
  claim jsonb,
  outcome jsonb,
  analysis_job_id text references public.storyline_analysis_jobs(ordinary_analysis_job_id),
  claim_token uuid generated always as ((claim->>'claim_token')::uuid) stored unique,
  constraint source_intake_request_shape check ((
    jsonb_typeof(intake_request) = 'object'
    and intake_request ?& array['schema','ordinary_source_intake_id','public','binding','request_digest']
    and intake_request - array['schema','ordinary_source_intake_id','public','binding','request_digest'] = '{}'::jsonb
    and intake_request->>'schema' = 'storylines-ordinary-source-intake-request/1.0.0'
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
  ) is true),
  constraint source_intake_state check ((
    (status = 'QUEUED' and version = 0 and claim is null and outcome is null
      and analysis_job_id is null and created_at = updated_at)
    or (status <> 'QUEUED' and version >= case when status = 'FETCH_RESERVED' then 1 else 2 end
      and jsonb_typeof(claim) = 'object'
      and claim ?& array['claim_token','worker_id','host_id','claimed_at','lease_expires_at']
      and claim - array['claim_token','worker_id','host_id','claimed_at','lease_expires_at'] = '{}'::jsonb
      and jsonb_typeof(claim->'claim_token') = 'string'
      and claim->>'claim_token' ~* '^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
      and jsonb_typeof(claim->'worker_id') = 'string'
      and claim->>'worker_id' ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
      and jsonb_typeof(claim->'host_id') = 'string' and claim->>'host_id' = host_id
      and jsonb_typeof(claim->'claimed_at') = 'string'
      and jsonb_typeof(claim->'lease_expires_at') = 'string'
      and claim->>'claimed_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$'
      and claim->>'lease_expires_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$'
      and (claim->>'claimed_at')::timestamptz between created_at and updated_at
      and (claim->>'lease_expires_at')::timestamptz > (claim->>'claimed_at')::timestamptz
      and ((status = 'FETCH_RESERVED' and outcome is null and analysis_job_id is null)
        or (status = 'ANALYSIS_ENQUEUED' and outcome is null
          and analysis_job_id ~ '^ordinary-analysis-job:[a-f0-9]{64}$')
        or (status in ('SOURCE_UNSUPPORTED','FAILED','RECOVERY_REQUIRED') and analysis_job_id is null
          and jsonb_typeof(outcome) = 'object' and outcome ? 'code'
          and outcome - 'code' = '{}'::jsonb and jsonb_typeof(outcome->'code') = 'string'
          and case status
            when 'SOURCE_UNSUPPORTED' then outcome->>'code' = 'ORDINARY_SOURCE_INTAKE_SOURCE_UNSUPPORTED'
            when 'FAILED' then outcome->>'code' in ('ORDINARY_SOURCE_INTAKE_SOURCE_REFUSED',
              'ORDINARY_SOURCE_INTAKE_BINDING_DRIFT','ORDINARY_SOURCE_INTAKE_PREPARATION_FAILED')
            when 'RECOVERY_REQUIRED' then outcome->>'code' in ('ORDINARY_SOURCE_INTAKE_FETCH_UNCERTAIN',
              'ORDINARY_SOURCE_INTAKE_LEASE_EXPIRED','ORDINARY_SOURCE_INTAKE_SAVED_STATE_UNCERTAIN')
            else false end)))
  ) is true)
);

create index if not exists source_intake_host_queue
  on public.storyline_source_intakes(host_id, status, created_at, ordinary_source_intake_id);

create or replace function public.source_intake_guard_change()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  database_at timestamptz := clock_timestamp();
  analysis public.storyline_analysis_jobs%rowtype;
begin
  if tg_op = 'DELETE' then raise exception 'SOURCE_INTAKE_IMMUTABLE'; end if;
  if tg_op = 'INSERT' then
    if new.status <> 'QUEUED' then raise exception 'SOURCE_INTAKE_INITIAL_STATE_INVALID'; end if;
    return new;
  end if;
  if new.ordinary_source_intake_id is distinct from old.ordinary_source_intake_id
    or new.intake_request is distinct from old.intake_request
    or new.host_id is distinct from old.host_id or new.created_at is distinct from old.created_at
    or new.version <> old.version + 1 or new.updated_at < old.updated_at then
    raise exception 'SOURCE_INTAKE_IMMUTABLE';
  end if;
  if old.status = 'QUEUED' then
    if new.status <> 'FETCH_RESERVED' then raise exception 'SOURCE_INTAKE_TRANSITION_INVALID'; end if;
    if new.updated_at is distinct from (new.claim->>'claimed_at')::timestamptz
      or new.updated_at not between database_at - interval '30 seconds' and database_at + interval '30 seconds'
      or (new.claim->>'lease_expires_at')::timestamptz <= greatest(new.updated_at,database_at) + interval '5 minutes'
      or (new.claim->>'lease_expires_at')::timestamptz > least(new.updated_at,database_at) + interval '1 hour' then
      raise exception 'SOURCE_INTAKE_CLAIM_INVALID';
    end if;
  elsif old.status = 'FETCH_RESERVED' then
    if new.status not in ('SOURCE_UNSUPPORTED','FAILED','RECOVERY_REQUIRED','ANALYSIS_ENQUEUED')
      or new.claim is distinct from old.claim then
      raise exception 'SOURCE_INTAKE_TRANSITION_INVALID';
    end if;
  elsif old.status = 'RECOVERY_REQUIRED' then
    if new.status not in ('SOURCE_UNSUPPORTED','FAILED','ANALYSIS_ENQUEUED')
      or new.claim is distinct from old.claim then raise exception 'SOURCE_INTAKE_TRANSITION_INVALID'; end if;
  else raise exception 'SOURCE_INTAKE_TRANSITION_INVALID';
  end if;
  if old.status <> 'QUEUED' then
    if new.updated_at not between database_at - interval '30 seconds' and database_at + interval '30 seconds' then
      raise exception 'SOURCE_INTAKE_FINISH_INVALID';
    end if;
    if old.status = 'FETCH_RESERVED' and new.status <> 'RECOVERY_REQUIRED'
      and greatest(new.updated_at,database_at) > (old.claim->>'lease_expires_at')::timestamptz then
      raise exception 'SOURCE_INTAKE_LEASE_EXPIRED';
    end if;
    if new.status = 'RECOVERY_REQUIRED' and new.outcome->>'code' = 'ORDINARY_SOURCE_INTAKE_LEASE_EXPIRED'
      and least(new.updated_at,database_at) < (old.claim->>'lease_expires_at')::timestamptz then
      raise exception 'SOURCE_INTAKE_NOT_EXPIRED';
    end if;
    if new.status = 'ANALYSIS_ENQUEUED' then
      if not exists (select 1 from public.storyline_source_intake_packages
        where ordinary_source_intake_id = new.ordinary_source_intake_id
          and record->>'state' = 'ADMISSION_CONFIRMED') then
        raise exception 'SOURCE_INTAKE_ADMISSION_NOT_CONFIRMED';
      end if;
      select * into analysis from public.storyline_analysis_jobs
        where ordinary_analysis_job_id = new.analysis_job_id;
      if not found or analysis.request#>>'{public,request_nonce}' is distinct from
          new.intake_request#>>'{public,request_nonce}'
        or analysis.request#>>'{public,selection_key}' is distinct from 'intake/' || right(new.ordinary_source_intake_id,64)
        or analysis.request#>>'{binding,host_id}' is distinct from new.host_id then
        raise exception 'SOURCE_INTAKE_ANALYSIS_BINDING_INVALID';
      end if;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists source_intake_changes on public.storyline_source_intakes;
create trigger source_intake_changes before insert or update or delete on public.storyline_source_intakes
  for each row execute function public.source_intake_guard_change();

alter table public.storyline_source_intakes enable row level security;
revoke all on public.storyline_source_intakes from public, anon, authenticated, service_role;
grant select, insert, update on public.storyline_source_intakes to service_role;
revoke all on function public.source_intake_guard_change() from public, anon, authenticated, service_role;

create or replace function public.source_intake_ensure(p_intake_request jsonb, p_host_id text, p_created_at timestamptz)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare saved public.storyline_source_intakes%rowtype;
begin
  select * into saved from public.storyline_source_intakes
    where ordinary_source_intake_id = p_intake_request->>'ordinary_source_intake_id';
  if found then
    if saved.intake_request is distinct from p_intake_request or saved.host_id is distinct from p_host_id then
      raise exception 'SOURCE_INTAKE_REQUEST_CONFLICT';
    end if;
    return to_jsonb(saved) - array['request_nonce','claim_token'];
  end if;
  if p_created_at is null or p_created_at not between clock_timestamp() - interval '30 seconds'
    and clock_timestamp() + interval '30 seconds' then raise exception 'SOURCE_INTAKE_CREATED_AT_INVALID'; end if;
  insert into public.storyline_source_intakes
    (ordinary_source_intake_id,intake_request,host_id,status,version,created_at,updated_at)
  values(p_intake_request->>'ordinary_source_intake_id',p_intake_request,p_host_id,'QUEUED',0,p_created_at,p_created_at)
  on conflict (ordinary_source_intake_id) do nothing;
  select * into saved from public.storyline_source_intakes
    where ordinary_source_intake_id = p_intake_request->>'ordinary_source_intake_id';
  if not found or saved.intake_request is distinct from p_intake_request or saved.host_id is distinct from p_host_id then
    raise exception 'SOURCE_INTAKE_REQUEST_CONFLICT';
  end if;
  return to_jsonb(saved) - array['request_nonce','claim_token'];
end;
$$;

create or replace function public.source_intake_reserve_next(p_host_id text, p_worker_id text,
  p_claim_token uuid, p_claimed_at timestamptz, p_lease_expires_at timestamptz)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare saved public.storyline_source_intakes%rowtype; database_at timestamptz := clock_timestamp();
begin
  if p_host_id is null or p_host_id !~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    or p_worker_id is null or p_worker_id !~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    or p_claim_token is null or p_claimed_at is null or p_lease_expires_at is null
    or p_claimed_at not between database_at - interval '30 seconds' and database_at + interval '30 seconds'
    or p_lease_expires_at <= greatest(p_claimed_at,database_at) + interval '5 minutes'
    or p_lease_expires_at > least(p_claimed_at,database_at) + interval '1 hour' then
    raise exception 'SOURCE_INTAKE_CLAIM_INVALID';
  end if;
  if exists (select 1 from public.storyline_source_intakes where claim_token = p_claim_token) then
    raise exception 'SOURCE_INTAKE_CLAIM_ALREADY_USED';
  end if;
  select * into saved from public.storyline_source_intakes
    where host_id = p_host_id and status = 'QUEUED' and created_at <= p_claimed_at
    order by created_at, ordinary_source_intake_id for update skip locked limit 1;
  if not found then return null; end if;
  update public.storyline_source_intakes set status = 'FETCH_RESERVED', version = version + 1,
    updated_at = p_claimed_at, claim = jsonb_build_object('claim_token',p_claim_token::text,
      'host_id',p_host_id,'worker_id',p_worker_id,
      'claimed_at',to_char(p_claimed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'lease_expires_at',to_char(p_lease_expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    where ordinary_source_intake_id = saved.ordinary_source_intake_id returning * into saved;
  return to_jsonb(saved) - array['request_nonce','claim_token'];
exception when unique_violation then raise exception 'SOURCE_INTAKE_CLAIM_ALREADY_USED';
end;
$$;

revoke all on function public.source_intake_ensure(jsonb,text,timestamptz) from public, anon, authenticated;
revoke all on function public.source_intake_reserve_next(text,text,uuid,timestamptz,timestamptz) from public, anon, authenticated;
grant execute on function public.source_intake_ensure(jsonb,text,timestamptz) to service_role;
grant execute on function public.source_intake_reserve_next(text,text,uuid,timestamptz,timestamptz) to service_role;

create table if not exists public.storyline_source_intake_packages (
  ordinary_source_package_journal_id text primary key
    check (ordinary_source_package_journal_id ~ '^ordinary-source-package-journal:[a-f0-9]{64}$'),
  ordinary_source_intake_id text not null unique
    references public.storyline_source_intakes(ordinary_source_intake_id),
  record jsonb not null,
  constraint source_intake_package_shape check ((
    jsonb_typeof(record) = 'object' and octet_length(record::text) <= 1048576
    and record ?& array['schema','ordinary_source_package_journal_id','version','state',
      'intake_request','requested_at','producer','core_release','transaction_id','admission_set_id',
      'registry_admission_basis','document_ids','objects','registry_batch','package_digest','confirmation','record_sha256']
    and record - array['schema','ordinary_source_package_journal_id','version','state',
      'intake_request','requested_at','producer','core_release','transaction_id','admission_set_id',
      'registry_admission_basis','document_ids','objects','registry_batch','package_digest','confirmation','record_sha256'] = '{}'::jsonb
    and record->>'schema' = 'storylines-ordinary-source-package-journal/1.0.0'
    and jsonb_typeof(record->'ordinary_source_package_journal_id') = 'string'
    and record->>'ordinary_source_package_journal_id' = ordinary_source_package_journal_id
    and record#>>'{intake_request,ordinary_source_intake_id}' = ordinary_source_intake_id
    and jsonb_typeof(record->'transaction_id') = 'string'
    and record->>'transaction_id' ~ '^[a-f0-9]{64}$'
    and jsonb_typeof(record->'admission_set_id') = 'string'
    and record->>'admission_set_id' ~ '^[a-f0-9]{64}$'
    and jsonb_typeof(record->'registry_admission_basis') = 'string'
    and record->>'registry_admission_basis' in ('NEW_ADMISSION','WHOLE_EXISTING_ADMISSION')
    and record->'producer' = '{"producer_id":"storylines-ordinary-source-package-journal","version":"1.0.0"}'::jsonb
    and record->'core_release' = '{"component_version":"SHARED_SEC_INGEST/V1.0.3","component_digest":"232c75328b0c9301eededb83dfe3534358666cc2c5f619029cc1c7b24f12f3b4"}'::jsonb
    and jsonb_typeof(record->'document_ids') = 'array' and jsonb_array_length(record->'document_ids') = 1
    and jsonb_typeof(record->'objects') = 'array' and jsonb_array_length(record->'objects') = 1
    and jsonb_typeof(record->'registry_batch') = 'object'
    and (record->'registry_batch') - array['documents','admissions'] = '{}'::jsonb
    and jsonb_typeof(record#>'{registry_batch,documents}') = 'array'
    and jsonb_array_length(record#>'{registry_batch,documents}') = 1
    and jsonb_typeof(record#>'{registry_batch,admissions}') = 'array'
    and jsonb_array_length(record#>'{registry_batch,admissions}') = 1
    and jsonb_typeof(record->'package_digest') = 'string' and record->>'package_digest' ~ '^[a-f0-9]{64}$'
    and jsonb_typeof(record->'record_sha256') = 'string' and record->>'record_sha256' ~ '^[a-f0-9]{64}$'
    and ((record->'version' = '0'::jsonb and record->>'state' = 'PACKAGE_SAVED'
        and record->'confirmation' = 'null'::jsonb)
      or (record->'version' = '1'::jsonb and record->>'state' = 'ADMISSION_CONFIRMED'
        and jsonb_typeof(record->'confirmation') = 'object'
        and (record->'confirmation') - array['basis','admission_set_id'] = '{}'::jsonb
        and record#>>'{confirmation,basis}' in ('CORE_RETURN_AND_REGISTRY','SAVED_PACKAGE_REGISTRY_REPLAY')
        and record#>>'{confirmation,admission_set_id}' = record->>'admission_set_id'))
  ) is true)
);

create or replace function public.source_intake_package_guard()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  intake public.storyline_source_intakes%rowtype;
  saved_transaction public.shared_source_transactions%rowtype;
  saved_admission public.shared_source_admissions%rowtype;
  saved_document public.shared_source_documents%rowtype;
  descriptor jsonb;
begin
  if tg_op = 'DELETE' then raise exception 'SOURCE_INTAKE_PACKAGE_IMMUTABLE'; end if;
  select * into intake from public.storyline_source_intakes
    where ordinary_source_intake_id = new.ordinary_source_intake_id for update;
  if not found or new.record->'intake_request' is distinct from intake.intake_request
    or (new.record->>'requested_at')::timestamptz is distinct from intake.created_at then
    raise exception 'SOURCE_INTAKE_PACKAGE_BINDING_INVALID';
  end if;
  select * into saved_transaction from public.shared_source_transactions
    where transaction_id = new.record->>'transaction_id' for update;
  if not found or jsonb_build_object(
      'target_identity', saved_transaction.record->'target_identity',
      'transaction_anchor', saved_transaction.record->'transaction_anchor',
      'announced_transaction_ordinal', saved_transaction.record->'announced_transaction_ordinal')
      is distinct from intake.intake_request#>'{binding,transaction_input}' then
    raise exception 'SOURCE_INTAKE_PACKAGE_BINDING_INVALID';
  end if;
  if tg_op = 'INSERT' then
    if new.record->>'state' <> 'PACKAGE_SAVED' or new.record->'version' <> '0'::jsonb
      or intake.status <> 'FETCH_RESERVED'
      or (intake.claim->>'lease_expires_at')::timestamptz <= clock_timestamp() then
      raise exception 'SOURCE_INTAKE_PACKAGE_RESERVATION_INVALID';
    end if;
    if new.record->>'registry_admission_basis' = 'NEW_ADMISSION'
      and exists (select 1 from public.shared_source_admissions
        where admission_set_id = new.record->>'admission_set_id') then
      raise exception 'SOURCE_INTAKE_PACKAGE_REGISTRY_MISMATCH';
    end if;
  else
    if new.ordinary_source_package_journal_id is distinct from old.ordinary_source_package_journal_id
      or new.ordinary_source_intake_id is distinct from old.ordinary_source_intake_id
      or (new.record - array['version','state','confirmation','record_sha256']) is distinct from
        (old.record - array['version','state','confirmation','record_sha256'])
      or old.record->>'state' <> 'PACKAGE_SAVED' or new.record->>'state' <> 'ADMISSION_CONFIRMED'
      or intake.status not in ('FETCH_RESERVED','RECOVERY_REQUIRED') then
      raise exception 'SOURCE_INTAKE_PACKAGE_IMMUTABLE';
    end if;
  end if;
  if tg_op = 'UPDATE' or new.record->>'registry_admission_basis' = 'WHOLE_EXISTING_ADMISSION' then
    select * into saved_admission from public.shared_source_admissions
      where admission_set_id = new.record->>'admission_set_id';
    descriptor := new.record#>'{registry_batch,documents,0}';
    select * into saved_document from public.shared_source_documents
      where document_id = new.record#>>'{document_ids,0}';
    if saved_admission.record is distinct from new.record#>'{registry_batch,admissions,0}'
      or saved_admission.transaction_id is distinct from new.record->>'transaction_id'
      or saved_admission.record->'document_ids' is distinct from new.record->'document_ids'
      or saved_document.document_id is null
      or saved_document.transaction_id is distinct from saved_admission.transaction_id
      or saved_document.immutable_sha256 is distinct from descriptor->>'immutable_sha256'
      or (case when new.record->>'registry_admission_basis' = 'WHOLE_EXISTING_ADMISSION'
        then (saved_document.metadata - array['version_ordinal','predecessor_document_id']) is distinct from
          ((descriptor->'metadata') - array['version_ordinal','predecessor_document_id'])
        else saved_document.metadata is distinct from descriptor->'metadata' end) then
      raise exception 'SOURCE_INTAKE_PACKAGE_REGISTRY_MISMATCH';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists source_intake_package_changes on public.storyline_source_intake_packages;
create trigger source_intake_package_changes before insert or update or delete
  on public.storyline_source_intake_packages for each row execute function public.source_intake_package_guard();
alter table public.storyline_source_intake_packages enable row level security;
revoke all on public.storyline_source_intake_packages from public, anon, authenticated, service_role;
grant select, insert, update on public.storyline_source_intake_packages to service_role;
revoke all on function public.source_intake_package_guard() from public, anon, authenticated, service_role;

create or replace function public.source_intake_package_save(p_journal_id text, p_claim_token uuid, p_record jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare intake public.storyline_source_intakes%rowtype; saved jsonb;
begin
  select * into intake from public.storyline_source_intakes
    where ordinary_source_intake_id = p_record#>>'{intake_request,ordinary_source_intake_id}' for update;
  if not found or intake.claim_token is distinct from p_claim_token or p_claim_token is null then
    raise exception 'SOURCE_INTAKE_CLAIM_INVALID';
  end if;
  select record into saved from public.storyline_source_intake_packages
    where ordinary_source_package_journal_id = p_journal_id;
  if found then
    if saved is distinct from p_record then raise exception 'SOURCE_INTAKE_PACKAGE_CONFLICT'; end if;
    return saved;
  end if;
  insert into public.storyline_source_intake_packages
    (ordinary_source_package_journal_id,ordinary_source_intake_id,record)
  values(p_journal_id,intake.ordinary_source_intake_id,p_record);
  return p_record;
end;
$$;

create or replace function public.source_intake_package_confirm(p_journal_id text, p_claim_token uuid,
  p_expected_version integer, p_record jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare intake public.storyline_source_intakes%rowtype; saved jsonb;
begin
  if p_expected_version is distinct from 0 then
    raise exception 'SOURCE_INTAKE_PACKAGE_VERSION_CONFLICT';
  end if;
  select * into intake from public.storyline_source_intakes
    where ordinary_source_intake_id = p_record#>>'{intake_request,ordinary_source_intake_id}' for update;
  if not found or intake.claim_token is distinct from p_claim_token or p_claim_token is null then
    raise exception 'SOURCE_INTAKE_CLAIM_INVALID';
  end if;
  select record into saved from public.storyline_source_intake_packages
    where ordinary_source_package_journal_id = p_journal_id for update;
  if not found then raise exception 'SOURCE_INTAKE_PACKAGE_MISSING'; end if;
  if saved = p_record then return saved; end if;
  if saved->'version' <> '0'::jsonb then
    raise exception 'SOURCE_INTAKE_PACKAGE_VERSION_CONFLICT';
  end if;
  update public.storyline_source_intake_packages set record = p_record
    where ordinary_source_package_journal_id = p_journal_id;
  return p_record;
end;
$$;

revoke all on function public.source_intake_package_save(text,uuid,jsonb) from public, anon, authenticated;
revoke all on function public.source_intake_package_confirm(text,uuid,integer,jsonb) from public, anon, authenticated;
grant execute on function public.source_intake_package_save(text,uuid,jsonb) to service_role;
grant execute on function public.source_intake_package_confirm(text,uuid,integer,jsonb) to service_role;

create or replace function public.source_intake_finish(p_intake_id text, p_claim_token uuid,
  p_expected_version bigint, p_status text, p_outcome jsonb, p_analysis_job_id text, p_updated_at timestamptz)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  intake public.storyline_source_intakes%rowtype;
  analysis public.storyline_analysis_jobs%rowtype;
  database_at timestamptz := clock_timestamp();
begin
  if p_updated_at is null or p_claim_token is null
    or p_status is null or p_status not in ('SOURCE_UNSUPPORTED','FAILED','RECOVERY_REQUIRED','ANALYSIS_ENQUEUED') then
    raise exception 'SOURCE_INTAKE_FINISH_INVALID';
  end if;
  select * into intake from public.storyline_source_intakes
    where ordinary_source_intake_id = p_intake_id for update;
  if not found or intake.claim_token is distinct from p_claim_token then
    raise exception 'SOURCE_INTAKE_CLAIM_INVALID';
  end if;
  if intake.status = p_status and intake.version = p_expected_version + 1
    and intake.outcome is not distinct from p_outcome
    and intake.analysis_job_id is not distinct from p_analysis_job_id
    and intake.updated_at = p_updated_at then
    return to_jsonb(intake) - array['request_nonce','claim_token'];
  end if;
  if p_updated_at not between database_at - interval '30 seconds' and database_at + interval '30 seconds' then
    raise exception 'SOURCE_INTAKE_FINISH_INVALID';
  end if;
  if intake.version is distinct from p_expected_version or intake.status not in ('FETCH_RESERVED','RECOVERY_REQUIRED') then
    raise exception 'SOURCE_INTAKE_VERSION_CONFLICT';
  end if;
  if intake.status = 'FETCH_RESERVED' and p_status <> 'RECOVERY_REQUIRED'
    and greatest(p_updated_at,database_at) > (intake.claim->>'lease_expires_at')::timestamptz then
    raise exception 'SOURCE_INTAKE_LEASE_EXPIRED';
  end if;
  if p_status = 'RECOVERY_REQUIRED' and p_outcome->>'code' = 'ORDINARY_SOURCE_INTAKE_LEASE_EXPIRED'
    and least(p_updated_at,database_at) < (intake.claim->>'lease_expires_at')::timestamptz then
    raise exception 'SOURCE_INTAKE_NOT_EXPIRED';
  end if;
  if p_status = 'ANALYSIS_ENQUEUED' then
    if not exists (select 1 from public.storyline_source_intake_packages
      where ordinary_source_intake_id = p_intake_id and record->>'state' = 'ADMISSION_CONFIRMED') then
      raise exception 'SOURCE_INTAKE_ADMISSION_NOT_CONFIRMED';
    end if;
    select * into analysis from public.storyline_analysis_jobs where ordinary_analysis_job_id = p_analysis_job_id;
    if not found or analysis.request#>>'{public,request_nonce}' is distinct from
        intake.intake_request#>>'{public,request_nonce}'
      or analysis.request#>>'{public,selection_key}' is distinct from 'intake/' || right(p_intake_id,64)
      or analysis.request#>>'{binding,host_id}' is distinct from intake.host_id then
      raise exception 'SOURCE_INTAKE_ANALYSIS_BINDING_INVALID';
    end if;
  end if;
  update public.storyline_source_intakes set status = p_status, version = version + 1,
    updated_at = p_updated_at, outcome = p_outcome, analysis_job_id = p_analysis_job_id
    where ordinary_source_intake_id = p_intake_id returning * into intake;
  return to_jsonb(intake) - array['request_nonce','claim_token'];
end;
$$;

revoke all on function public.source_intake_finish(text,uuid,bigint,text,jsonb,text,timestamptz)
  from public, anon, authenticated;
grant execute on function public.source_intake_finish(text,uuid,bigint,text,jsonb,text,timestamptz) to service_role;

create or replace function public.source_intake_binding_valid(binding jsonb)
returns boolean language plpgsql immutable security invoker set search_path = '' as $$
declare input jsonb; anchor jsonb; policy jsonb; name text; role jsonb; seen text[] := array[]::text[];
begin
  input := binding->'transaction_input';
  anchor := input->'transaction_anchor';
  if (jsonb_typeof(binding) = 'object'
    and binding ?& array['transaction_input','source_role','expected_source_roles','source_policy','execution_policy']
    and binding - array['transaction_input','source_role','expected_source_roles','source_policy','execution_policy'] = '{}'::jsonb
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

create or replace function public.source_intake_package_graph_valid(record jsonb)
returns boolean language plpgsql immutable security invoker set search_path = '' as $$
declare descriptor jsonb := record#>'{registry_batch,documents,0}';
  metadata jsonb := descriptor->'metadata'; object jsonb := record#>'{objects,0}';
  admission jsonb := record#>'{registry_batch,admissions,0}';
begin
  return (
    jsonb_typeof(record#>'{document_ids,0}') = 'string'
    and record#>>'{document_ids,0}' ~ '^[a-f0-9]{64}$'
    and jsonb_typeof(object) = 'object' and object - array['document_id','key','sha256','byte_length'] = '{}'::jsonb
    and jsonb_typeof(object->'document_id') = 'string' and object->'document_id' = record#>'{document_ids,0}'
    and jsonb_typeof(object->'sha256') = 'string' and object->>'sha256' ~ '^[a-f0-9]{64}$'
    and jsonb_typeof(object->'key') = 'string' and object->>'key' = 'objects/' || (object->>'sha256') || '.json'
    and jsonb_typeof(object->'byte_length') = 'number'
    and object->>'byte_length' ~ '^[1-9][0-9]{0,7}$' and (object->>'byte_length')::bigint <= 52428800
    and jsonb_typeof(descriptor) = 'object'
    and descriptor - array['metadata','object_sha256','object_byte_length','immutable_sha256'] = '{}'::jsonb
    and descriptor->'object_sha256' = object->'sha256' and descriptor->'object_byte_length' = object->'byte_length'
    and jsonb_typeof(descriptor->'immutable_sha256') = 'string' and descriptor->>'immutable_sha256' ~ '^[a-f0-9]{64}$'
    and jsonb_typeof(metadata) = 'object' and metadata->>'schema_version' = 'SHARED_SEC_DOCUMENT/V1'
    and metadata->'document_id' = record#>'{document_ids,0}' and metadata->'transaction_id' = record->'transaction_id'
    and metadata->'requested_url' = record#>'{intake_request,public,source_url}'
    and metadata#>'{sec_identity,source_role}' = record#>'{intake_request,binding,source_role}'
    and metadata#>'{sec_identity,issuer_cik}' = record#>'{intake_request,binding,transaction_input,transaction_anchor,issuer_cik}'
    and jsonb_typeof(metadata->'sec_identity') = 'object' and jsonb_typeof(metadata->'sec_locator') = 'object'
    and (metadata->'sec_locator') - array['issuer_cik','accession_number','document_name'] = '{}'::jsonb
    and jsonb_typeof(metadata#>'{sec_locator,issuer_cik}') = 'string'
    and metadata#>>'{sec_locator,issuer_cik}' ~ '^[0-9]{10}$'
    and jsonb_typeof(metadata#>'{sec_locator,accession_number}') = 'string'
    and metadata#>>'{sec_locator,accession_number}' ~ '^[0-9]{10}-[0-9]{2}-[0-9]{6}$'
    and jsonb_typeof(metadata#>'{sec_locator,document_name}') = 'string'
    and length(metadata#>>'{sec_locator,document_name}') between 1 and 256
    and (metadata->'sec_identity') - 'source_role' = metadata->'sec_locator'
    and metadata->>'component_version' = 'SHARED_SEC_INGEST/V1.0.3'
    and metadata->>'component_digest' = '232c75328b0c9301eededb83dfe3534358666cc2c5f619029cc1c7b24f12f3b4'
    and not metadata ?| array['exact_response_bytes_base64','canonical_utf8_base64','canonical_to_raw_source_map_base64']
    and jsonb_typeof(metadata->'version_ordinal') = 'number' and metadata->>'version_ordinal' ~ '^[1-9][0-9]{0,9}$'
    and (metadata->>'version_ordinal')::bigint <= 2147483647
    and (metadata->'predecessor_document_id' = 'null'::jsonb
      or (jsonb_typeof(metadata->'predecessor_document_id') = 'string' and metadata->>'predecessor_document_id' ~ '^[a-f0-9]{64}$'))
    and jsonb_typeof(admission) = 'object'
    and admission - array['schema_version','transaction_id','document_ids','component_version','component_digest','admission_set_id'] = '{}'::jsonb
    and admission->>'schema_version' = 'SHARED_SOURCE_ADMISSION_SET/V1'
    and admission->'admission_set_id' = record->'admission_set_id' and admission->'transaction_id' = record->'transaction_id'
    and admission->'document_ids' = record->'document_ids'
    and admission->>'component_version' = 'SHARED_SEC_INGEST/V1.0.3'
    and admission->>'component_digest' = '232c75328b0c9301eededb83dfe3534358666cc2c5f619029cc1c7b24f12f3b4'
  ) is true;
exception when others then return false;
end;
$$;

alter table public.storyline_source_intakes drop constraint if exists source_intake_full_binding;
alter table public.storyline_source_intakes add constraint source_intake_full_binding
  check (public.source_intake_binding_valid(intake_request->'binding'));
alter table public.storyline_source_intake_packages drop constraint if exists source_intake_full_package_graph;
alter table public.storyline_source_intake_packages add constraint source_intake_full_package_graph
  check (public.source_intake_package_graph_valid(record));
revoke all on function public.source_intake_binding_valid(jsonb) from public, anon, authenticated;
revoke all on function public.source_intake_package_graph_valid(jsonb) from public, anon, authenticated;
grant execute on function public.source_intake_binding_valid(jsonb) to service_role;
grant execute on function public.source_intake_package_graph_valid(jsonb) to service_role;
