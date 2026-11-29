do $$
begin
  if exists (select 1 from public.storyline_source_intake_packages limit 1) then
    raise exception 'SOURCE_INTAKE_PACKAGE_LINEAGE_MIGRATION_REQUIRES_EMPTY_TABLE';
  end if;
end;
$$;

alter table public.storyline_source_intake_packages
  drop constraint source_intake_package_shape;

alter table public.storyline_source_intake_packages
  add constraint source_intake_package_shape check ((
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
  ) is true);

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
