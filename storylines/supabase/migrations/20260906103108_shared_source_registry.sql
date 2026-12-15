create table if not exists public.shared_source_transactions (
  transaction_id text primary key check (transaction_id ~ '^[a-f0-9]{64}$'),
  record jsonb not null,
  constraint shared_source_transaction_record check ((
    jsonb_typeof(record) = 'object'
    and record - array['schema_version','transaction_id','target_identity','transaction_anchor',
      'announced_transaction_ordinal','identity_payload','component_version','component_digest'] = '{}'::jsonb
    and jsonb_typeof(record->'transaction_anchor') = 'object'
    and (record->'transaction_anchor') - array['issuer_cik','accession_number','document_role'] = '{}'::jsonb
    and record->>'schema_version' = 'SHARED_SOURCE_TRANSACTION/V1'
    and jsonb_typeof(record->'transaction_id') = 'string'
    and record->>'transaction_id' = transaction_id
    and jsonb_typeof(record->'target_identity') = 'string'
    and record->>'target_identity' ~ '^[0-9]{10}$'
    and jsonb_typeof(record#>'{transaction_anchor,issuer_cik}') = 'string'
    and record#>>'{transaction_anchor,issuer_cik}' ~ '^[0-9]{10}$'
    and jsonb_typeof(record#>'{transaction_anchor,accession_number}') = 'string'
    and record#>>'{transaction_anchor,accession_number}' ~ '^[0-9]{10}-[0-9]{2}-[0-9]{6}$'
    and jsonb_typeof(record#>'{transaction_anchor,document_role}') = 'string'
    and record#>>'{transaction_anchor,document_role}' ~ '^[A-Z][A-Z0-9_]{0,127}$'
    and jsonb_typeof(record->'announced_transaction_ordinal') = 'number'
    and record->>'announced_transaction_ordinal' ~ '^(0|[1-9][0-9]{0,15})$'
    and (record->>'announced_transaction_ordinal')::numeric <= 9007199254740991
    and record->'identity_payload' = jsonb_build_object('schema', 'PUBLIC_MA_DEAL/V1',
      'payload', jsonb_build_object('target_cik', record->'target_identity',
        'transaction_anchor', record->'transaction_anchor',
        'announced_transaction_ordinal', record->'announced_transaction_ordinal'))
    and record->>'component_version' = 'SHARED_SEC_INGEST/V1.0.3'
    and record->>'component_digest' = '232c75328b0c9301eededb83dfe3534358666cc2c5f619029cc1c7b24f12f3b4'
  ) is true)
);

create unique index if not exists shared_source_transaction_anchor_owner
  on public.shared_source_transactions ((record#>>'{transaction_anchor,issuer_cik}'),
    (record#>>'{transaction_anchor,accession_number}'), (record#>>'{transaction_anchor,document_role}'),
    (record->'announced_transaction_ordinal'));

create table if not exists public.shared_source_locators (
  issuer_cik text not null check (issuer_cik ~ '^[0-9]{10}$'),
  accession_number text not null check (accession_number ~ '^[0-9]{10}-[0-9]{2}-[0-9]{6}$'),
  document_name text not null check (length(document_name) between 1 and 256),
  transaction_id text not null references public.shared_source_transactions(transaction_id),
  source_role text not null check (source_role ~ '^[A-Z][A-Z0-9_]{0,127}$'),
  primary key (issuer_cik, accession_number, document_name),
  unique (issuer_cik, accession_number, document_name, transaction_id, source_role)
);

create table if not exists public.shared_source_documents (
  document_id text primary key check (document_id ~ '^[a-f0-9]{64}$'),
  transaction_id text not null references public.shared_source_transactions(transaction_id),
  source_role text not null check (source_role ~ '^[A-Z][A-Z0-9_]{0,127}$'),
  version_ordinal integer not null check (version_ordinal >= 1),
  predecessor_document_id text references public.shared_source_documents(document_id),
  metadata jsonb not null,
  object_sha256 text not null check (object_sha256 ~ '^[a-f0-9]{64}$'),
  object_byte_length integer not null check (object_byte_length between 1 and 52428800),
  immutable_sha256 text not null check (immutable_sha256 ~ '^[a-f0-9]{64}$'),
  issuer_cik text generated always as (metadata#>>'{sec_locator,issuer_cik}') stored,
  accession_number text generated always as (metadata#>>'{sec_locator,accession_number}') stored,
  document_name text generated always as (metadata#>>'{sec_locator,document_name}') stored,
  unique (transaction_id, source_role, version_ordinal),
  foreign key (issuer_cik, accession_number, document_name, transaction_id, source_role)
    references public.shared_source_locators
      (issuer_cik, accession_number, document_name, transaction_id, source_role),
  constraint shared_source_document_metadata check ((
    jsonb_typeof(metadata) = 'object'
    and metadata->>'schema_version' = 'SHARED_SEC_DOCUMENT/V1'
    and jsonb_typeof(metadata->'document_id') = 'string'
    and metadata->>'document_id' = document_id
    and jsonb_typeof(metadata->'transaction_id') = 'string'
    and metadata->>'transaction_id' = transaction_id
    and jsonb_typeof(metadata->'sec_identity') = 'object'
    and jsonb_typeof(metadata->'sec_locator') = 'object'
    and (metadata->'sec_locator') - array['issuer_cik','accession_number','document_name'] = '{}'::jsonb
    and jsonb_typeof(metadata#>'{sec_identity,source_role}') = 'string'
    and metadata#>>'{sec_identity,source_role}' = source_role
    and (metadata->'sec_identity') - 'source_role' = metadata->'sec_locator'
    and jsonb_typeof(metadata#>'{sec_locator,issuer_cik}') = 'string'
    and metadata#>>'{sec_locator,issuer_cik}' ~ '^[0-9]{10}$'
    and jsonb_typeof(metadata#>'{sec_locator,accession_number}') = 'string'
    and metadata#>>'{sec_locator,accession_number}' ~ '^[0-9]{10}-[0-9]{2}-[0-9]{6}$'
    and jsonb_typeof(metadata#>'{sec_locator,document_name}') = 'string'
    and length(metadata#>>'{sec_locator,document_name}') between 1 and 256
    and metadata->'version_ordinal' = to_jsonb(version_ordinal)
    and metadata->'predecessor_document_id' = coalesce(to_jsonb(predecessor_document_id), 'null'::jsonb)
    and metadata->>'component_version' = 'SHARED_SEC_INGEST/V1.0.3'
    and metadata->>'component_digest' = '232c75328b0c9301eededb83dfe3534358666cc2c5f619029cc1c7b24f12f3b4'
    and not metadata ?| array['exact_response_bytes_base64', 'canonical_utf8_base64',
      'canonical_to_raw_source_map_base64']
  ) is true)
);

create index if not exists shared_source_document_locator_versions
  on public.shared_source_documents (issuer_cik, accession_number, document_name, version_ordinal desc);
create index if not exists shared_source_document_predecessors
  on public.shared_source_documents (predecessor_document_id);

create table if not exists public.shared_source_admissions (
  admission_set_id text primary key check (admission_set_id ~ '^[a-f0-9]{64}$'),
  transaction_id text not null references public.shared_source_transactions(transaction_id),
  record jsonb not null,
  constraint shared_source_admission_record check ((
    jsonb_typeof(record) = 'object'
    and record - array['schema_version','admission_set_id','transaction_id','document_ids',
      'component_version','component_digest'] = '{}'::jsonb
    and record->>'schema_version' = 'SHARED_SOURCE_ADMISSION_SET/V1'
    and jsonb_typeof(record->'admission_set_id') = 'string'
    and record->>'admission_set_id' = admission_set_id
    and jsonb_typeof(record->'transaction_id') = 'string'
    and record->>'transaction_id' = transaction_id
    and jsonb_typeof(record->'document_ids') = 'array'
    and jsonb_array_length(record->'document_ids') between 1 and 100
    and record->>'component_version' = 'SHARED_SEC_INGEST/V1.0.3'
    and record->>'component_digest' = '232c75328b0c9301eededb83dfe3534358666cc2c5f619029cc1c7b24f12f3b4'
  ) is true)
);
create index if not exists shared_source_admission_transactions
  on public.shared_source_admissions (transaction_id);
create index if not exists shared_source_locator_transactions
  on public.shared_source_locators (transaction_id);

create or replace function public.shared_source_refuse_change()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  raise exception 'SHARED_SOURCE_IMMUTABLE';
end;
$$;

create or replace function public.shared_source_guard_document()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  prior public.shared_source_documents%rowtype;
  existing public.shared_source_documents%rowtype;
  target public.shared_source_transactions%rowtype;
begin
  select * into target from public.shared_source_transactions
    where transaction_id = new.transaction_id for update;
  if not found then raise exception 'SHARED_SOURCE_TRANSACTION_MISSING'; end if;
  if new.metadata#>>'{sec_locator,issuer_cik}' is distinct from
    target.record#>>'{transaction_anchor,issuer_cik}' then
    raise exception 'SHARED_SOURCE_LOCATOR_OWNER_CONFLICT';
  end if;
  select * into existing from public.shared_source_documents where document_id = new.document_id;
  if found then
    if existing.transaction_id is distinct from new.transaction_id
      or existing.source_role is distinct from new.source_role
      or existing.version_ordinal is distinct from new.version_ordinal
      or existing.predecessor_document_id is distinct from new.predecessor_document_id
      or existing.metadata is distinct from new.metadata
      or existing.object_sha256 is distinct from new.object_sha256
      or existing.object_byte_length is distinct from new.object_byte_length
      or existing.immutable_sha256 is distinct from new.immutable_sha256 then
      raise exception 'SHARED_SOURCE_DOCUMENT_CONFLICT';
    end if;
    return new;
  end if;
  select * into prior from public.shared_source_documents
    where transaction_id = new.transaction_id and source_role = new.source_role
    order by version_ordinal desc limit 1;
  if found then
    if new.predecessor_document_id is distinct from prior.document_id
      or new.version_ordinal <> prior.version_ordinal + 1 then
      raise exception 'SHARED_SOURCE_VERSION_CONFLICT';
    end if;
  elsif new.predecessor_document_id is not null or new.version_ordinal <> 1 then
    raise exception 'SHARED_SOURCE_VERSION_CONFLICT';
  end if;
  return new;
end;
$$;

create or replace function public.shared_source_guard_locator()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.shared_source_transactions
    where transaction_id = new.transaction_id
      and record#>>'{transaction_anchor,issuer_cik}' = new.issuer_cik) then
    raise exception 'SHARED_SOURCE_LOCATOR_OWNER_CONFLICT';
  end if;
  return new;
end;
$$;

create or replace function public.shared_source_guard_admission()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  member jsonb;
  seen text[] := array[]::text[];
begin
  perform 1 from public.shared_source_transactions where transaction_id = new.transaction_id for update;
  if not found then raise exception 'SHARED_SOURCE_TRANSACTION_MISSING'; end if;
  if jsonb_typeof(new.record->'document_ids') is distinct from 'array' then
    raise exception 'SHARED_SOURCE_ADMISSION_INVALID';
  end if;
  for member in select value from jsonb_array_elements(new.record->'document_ids') loop
    if jsonb_typeof(member) is distinct from 'string' or member#>>'{}' = any(seen)
      or not exists (select 1 from public.shared_source_documents
        where document_id = member#>>'{}' and transaction_id = new.transaction_id) then
      raise exception 'SHARED_SOURCE_ADMISSION_MEMBERSHIP_INVALID';
    end if;
    seen := array_append(seen, member#>>'{}');
  end loop;
  return new;
end;
$$;

do $$
declare name text;
begin
  foreach name in array array['shared_source_transactions', 'shared_source_locators',
    'shared_source_documents', 'shared_source_admissions'] loop
    execute format('alter table public.%I enable row level security', name);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', name);
    execute format('grant select, insert on table public.%I to service_role', name);
    execute format('drop trigger if exists shared_source_immutable on public.%I', name);
    execute format('create trigger shared_source_immutable before update or delete on public.%I '
      || 'for each row execute function public.shared_source_refuse_change()', name);
  end loop;
end;
$$;

grant update on public.shared_source_transactions to service_role;
drop trigger if exists shared_source_locator_ownership on public.shared_source_locators;
create trigger shared_source_locator_ownership before insert on public.shared_source_locators
  for each row execute function public.shared_source_guard_locator();
drop trigger if exists shared_source_document_lineage on public.shared_source_documents;
create trigger shared_source_document_lineage before insert on public.shared_source_documents
  for each row execute function public.shared_source_guard_document();
drop trigger if exists shared_source_admission_membership on public.shared_source_admissions;
create trigger shared_source_admission_membership before insert on public.shared_source_admissions
  for each row execute function public.shared_source_guard_admission();

revoke all on function public.shared_source_refuse_change() from public, anon, authenticated, service_role;
revoke all on function public.shared_source_guard_document() from public, anon, authenticated, service_role;
revoke all on function public.shared_source_guard_admission() from public, anon, authenticated, service_role;
revoke all on function public.shared_source_guard_locator() from public, anon, authenticated, service_role;

create or replace function public.shared_source_write_batch(batch jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  keys text[];
  row jsonb;
  body jsonb;
  admission jsonb;
  transaction_key text;
  admission_key text;
  existing_record jsonb;
  existing_document public.shared_source_documents%rowtype;
  existing_locator public.shared_source_locators%rowtype;
  referenced text[];
  supplied text[];
begin
  if jsonb_typeof(batch) is distinct from 'object' then
    raise exception 'SHARED_SOURCE_BATCH_INVALID';
  end if;
  select array_agg(key order by key) into keys from jsonb_object_keys(batch) as fields(key);
  if keys = array['transactions']::text[] then
    if jsonb_typeof(batch->'transactions') is distinct from 'array'
      or jsonb_array_length(batch->'transactions') <> 1 then
      raise exception 'SHARED_SOURCE_BATCH_INVALID';
    end if;
    body := batch#>'{transactions,0}';
    transaction_key := body->>'transaction_id';
    insert into public.shared_source_transactions(transaction_id, record)
      values(transaction_key, body) on conflict (transaction_id) do nothing;
    select record into existing_record from public.shared_source_transactions
      where transaction_id = transaction_key;
    if existing_record is distinct from body then
      raise exception 'SHARED_SOURCE_TRANSACTION_CONFLICT';
    end if;
    return jsonb_build_object('state', 'COMMITTED', 'transaction_id', transaction_key);
  end if;
  if keys is distinct from array['admissions','documents']::text[]
    or jsonb_typeof(batch->'documents') is distinct from 'array'
    or jsonb_typeof(batch->'admissions') is distinct from 'array'
    or jsonb_array_length(batch->'documents') not between 1 and 100
    or jsonb_array_length(batch->'admissions') <> 1 then
    raise exception 'SHARED_SOURCE_BATCH_INVALID';
  end if;
  admission := batch#>'{admissions,0}';
  transaction_key := admission->>'transaction_id';
  admission_key := admission->>'admission_set_id';
  if jsonb_typeof(admission->'document_ids') is distinct from 'array' then
    raise exception 'SHARED_SOURCE_BATCH_INVALID';
  end if;
  perform 1 from public.shared_source_transactions
    where transaction_id = transaction_key for update;
  if not found then raise exception 'SHARED_SOURCE_TRANSACTION_MISSING'; end if;
  select array_agg(value order by value) into referenced
    from jsonb_array_elements_text(admission->'document_ids');
  select array_agg(value#>>'{metadata,document_id}' order by value#>>'{metadata,document_id}')
    into supplied from jsonb_array_elements(batch->'documents');
  if supplied is distinct from referenced
    or cardinality(supplied) <> (select count(distinct value)
      from unnest(supplied) as ids(value)) then
    raise exception 'SHARED_SOURCE_BATCH_MEMBERSHIP_INVALID';
  end if;
  for row in select value from jsonb_array_elements(batch->'documents') loop
    select array_agg(key order by key) into keys from jsonb_object_keys(row) as fields(key);
    body := row->'metadata';
    if keys is distinct from array['immutable_sha256','metadata','object_byte_length','object_sha256']::text[]
      or jsonb_typeof(body) is distinct from 'object'
      or body->>'transaction_id' is distinct from transaction_key
      or jsonb_typeof(body->'version_ordinal') is distinct from 'number'
      or not coalesce(body->>'version_ordinal' ~ '^[1-9][0-9]{0,9}$', false)
      or (body->>'version_ordinal')::bigint > 2147483647
      or not coalesce(body->'predecessor_document_id' = 'null'::jsonb
        or (jsonb_typeof(body->'predecessor_document_id') = 'string'
          and body->>'predecessor_document_id' ~ '^[a-f0-9]{64}$'), false)
      or jsonb_typeof(row->'object_sha256') is distinct from 'string'
      or not coalesce(row->>'object_sha256' ~ '^[a-f0-9]{64}$', false)
      or jsonb_typeof(row->'immutable_sha256') is distinct from 'string'
      or not coalesce(row->>'immutable_sha256' ~ '^[a-f0-9]{64}$', false)
      or jsonb_typeof(row->'object_byte_length') is distinct from 'number'
      or not coalesce(row->>'object_byte_length' ~ '^[1-9][0-9]{0,7}$', false)
      or (row->>'object_byte_length')::bigint > 52428800 then
      raise exception 'SHARED_SOURCE_BATCH_DOCUMENT_INVALID';
    end if;
  end loop;
  select record into existing_record from public.shared_source_admissions
    where admission_set_id = admission_key;
  if found then
    if existing_record is distinct from admission then
      raise exception 'SHARED_SOURCE_ADMISSION_CONFLICT';
    end if;
    for row in select value from jsonb_array_elements(batch->'documents') loop
      body := row->'metadata';
      select * into existing_document from public.shared_source_documents
        where document_id = body->>'document_id';
      if not found or existing_document.transaction_id is distinct from transaction_key
        or existing_document.immutable_sha256 is distinct from row->>'immutable_sha256'
        or (existing_document.metadata - array['predecessor_document_id','version_ordinal'])
          is distinct from (body - array['predecessor_document_id','version_ordinal']) then
        raise exception 'SHARED_SOURCE_REPLAY_CONFLICT';
      end if;
    end loop;
    return jsonb_build_object('state', 'COMMITTED', 'admission_set_id', admission_key);
  end if;
  for row in select value from jsonb_array_elements(batch->'documents')
    order by value#>>'{metadata,sec_locator,issuer_cik}',
      value#>>'{metadata,sec_locator,accession_number}', value#>>'{metadata,sec_locator,document_name}' loop
    body := row->'metadata';
    insert into public.shared_source_locators
      (issuer_cik, accession_number, document_name, transaction_id, source_role)
    values(body#>>'{sec_locator,issuer_cik}', body#>>'{sec_locator,accession_number}',
      body#>>'{sec_locator,document_name}', transaction_key, body#>>'{sec_identity,source_role}')
    on conflict (issuer_cik, accession_number, document_name) do nothing;
    select * into existing_locator from public.shared_source_locators
      where issuer_cik = body#>>'{sec_locator,issuer_cik}'
        and accession_number = body#>>'{sec_locator,accession_number}'
        and document_name = body#>>'{sec_locator,document_name}';
    if existing_locator.transaction_id is distinct from transaction_key
      or existing_locator.source_role is distinct from body#>>'{sec_identity,source_role}' then
      raise exception 'SHARED_SOURCE_LOCATOR_OWNER_CONFLICT';
    end if;
  end loop;
  for row in select value from jsonb_array_elements(batch->'documents')
    order by value#>>'{metadata,sec_identity,source_role}', (value#>>'{metadata,version_ordinal}')::integer loop
    body := row->'metadata';
    insert into public.shared_source_documents
      (document_id, transaction_id, source_role, version_ordinal, predecessor_document_id,
        metadata, object_sha256, object_byte_length, immutable_sha256)
    values(body->>'document_id', transaction_key, body#>>'{sec_identity,source_role}',
      (body->>'version_ordinal')::integer, body->>'predecessor_document_id', body,
      row->>'object_sha256', (row->>'object_byte_length')::integer, row->>'immutable_sha256')
    on conflict (document_id) do nothing;
  end loop;
  insert into public.shared_source_admissions(admission_set_id, transaction_id, record)
    values(admission_key, transaction_key, admission) on conflict(admission_set_id) do nothing;
  select record into existing_record from public.shared_source_admissions
    where admission_set_id = admission_key;
  if existing_record is distinct from admission then
    raise exception 'SHARED_SOURCE_ADMISSION_CONFLICT';
  end if;
  return jsonb_build_object('state', 'COMMITTED', 'admission_set_id', admission_key);
end;
$$;

revoke all on function public.shared_source_write_batch(jsonb) from public, anon, authenticated;
grant execute on function public.shared_source_write_batch(jsonb) to service_role;
