create or replace function public.storyline_canonical_jsonb_text(p_value jsonb)
returns text
language plpgsql
immutable
strict
security invoker
set search_path = ''
as $$
declare
  kind text := jsonb_typeof(p_value);
  item record;
  result text;
begin
  if kind = 'object' then
    result := '{';
    for item in select key, value from jsonb_each(p_value) order by key collate "C" loop
      if result <> '{' then result := result || ','; end if;
      result := result || to_jsonb(item.key)::text || ':'
        || public.storyline_canonical_jsonb_text(item.value);
    end loop;
    return result || '}';
  elsif kind = 'array' then
    result := '[';
    for item in select value from jsonb_array_elements(p_value) with ordinality
      order by ordinality loop
      if result <> '[' then result := result || ','; end if;
      result := result || public.storyline_canonical_jsonb_text(item.value);
    end loop;
    return result || ']';
  end if;
  return p_value::text;
end;
$$;

create or replace function public.storyline_analysis_serving_attachment_valid(p_attachment jsonb)
returns boolean
language plpgsql
immutable
security invoker
set search_path = ''
as $$
declare
  authority jsonb := p_attachment -> 'authority';
  descriptor jsonb := p_attachment -> 'manifest_descriptor';
  package_file jsonb;
  expected_paths text[] := array['local-source-bundle.json',
    'analysis/phase1a-analysis.json', 'analysis/candidate-source-audit.json'];
  file_index integer;
  total_bytes bigint := 0;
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
    and p_attachment ->> 'attachment_id'
      ~ '^ordinary-analysis-serving-attachment:[a-f0-9]{64}$'
    and jsonb_typeof(p_attachment -> 'schema') = 'string'
    and p_attachment ->> 'schema'
      = 'storylines-ordinary-analysis-serving-attachment/1.0.0'
    and jsonb_typeof(p_attachment -> 'result_package_receipt_id') = 'string'
    and p_attachment ->> 'result_package_receipt_id'
      ~ '^ordinary-analysis-result-package-receipt:[a-f0-9]{64}$'
    and jsonb_typeof(authority) = 'object'
    and authority ?& array['schema','ordinary_analysis_job_id','job_version','request_binding',
      'ready_outcome','derivation_version','derivation_digest','package_files']
    and authority - array['schema','ordinary_analysis_job_id','job_version','request_binding',
      'ready_outcome','derivation_version','derivation_digest','package_files'] = '{}'::jsonb
    and jsonb_typeof(authority -> 'schema') = 'string'
    and authority ->> 'schema' = 'storylines-ordinary-analysis-serving-authority/1.0.0'
    and jsonb_typeof(authority -> 'ordinary_analysis_job_id') = 'string'
    and authority ->> 'ordinary_analysis_job_id' ~ '^ordinary-analysis-job:[a-f0-9]{64}$'
    and jsonb_typeof(authority -> 'job_version') = 'number'
    and authority ->> 'job_version' ~ '^[1-9][0-9]*$'
    and (authority ->> 'job_version')::numeric <= 9007199254740991
    and jsonb_typeof(authority -> 'request_binding') = 'object'
    and jsonb_typeof(authority -> 'ready_outcome') = 'object'
    and jsonb_typeof(authority -> 'derivation_version') = 'string'
    and jsonb_typeof(authority -> 'derivation_digest') = 'string'
    and ((authority ->> 'derivation_version'
        = 'storylines-ordinary-analysis-serving-derivation/1.0.0'
      and authority ->> 'derivation_digest'
        = 'bdd90f48c37239e10299871fae33b376a44da55a0732a7f628645084185bbbfb')
      or (authority ->> 'derivation_version'
        = 'storylines-ordinary-analysis-serving-derivation/1.1.0'
      and authority ->> 'derivation_digest'
        = '3838bebde07aec8b66ab032bbab25d600e1f006964061f6151c8f74ebf969498'))
    and jsonb_typeof(authority -> 'package_files') = 'array'
    and jsonb_array_length(authority -> 'package_files') = 3
    and jsonb_typeof(descriptor) = 'object'
    and descriptor ?& array['serving_manifest_id','byte_length','sha256']
    and descriptor - array['serving_manifest_id','byte_length','sha256'] = '{}'::jsonb
    and jsonb_typeof(descriptor -> 'serving_manifest_id') = 'string'
    and descriptor ->> 'serving_manifest_id'
      ~ '^ordinary-analysis-serving-manifest:[a-f0-9]{64}$'
    and jsonb_typeof(descriptor -> 'byte_length') = 'number'
    and descriptor ->> 'byte_length' ~ '^[1-9][0-9]*$'
    and (descriptor ->> 'byte_length')::numeric <= 524288
    and jsonb_typeof(descriptor -> 'sha256') = 'string'
    and descriptor ->> 'sha256' ~ '^[a-f0-9]{64}$'
    and octet_length(p_attachment::text) <= 65536) is not true then
    return false;
  end if;
  for file_index in 0..2 loop
    package_file := authority #> array['package_files', file_index::text];
    if (jsonb_typeof(package_file) = 'object'
      and package_file ?& array['relative_path','byte_length','sha256']
      and package_file - array['relative_path','byte_length','sha256'] = '{}'::jsonb
      and jsonb_typeof(package_file -> 'relative_path') = 'string'
      and package_file ->> 'relative_path' = expected_paths[file_index + 1]
      and jsonb_typeof(package_file -> 'byte_length') = 'number'
      and package_file ->> 'byte_length' ~ '^[1-9][0-9]*$'
      and (package_file ->> 'byte_length')::numeric <= 52428800
      and jsonb_typeof(package_file -> 'sha256') = 'string'
      and package_file ->> 'sha256' ~ '^[a-f0-9]{64}$') is not true then
      return false;
    end if;
    total_bytes := total_bytes + (package_file ->> 'byte_length')::bigint;
  end loop;
  receipt_body := jsonb_build_object(
    'schema', 'storylines-ordinary-analysis-result-package/1.0.0',
    'ordinary_analysis_job_id', authority -> 'ordinary_analysis_job_id',
    'job_version', authority -> 'job_version',
    'request_binding', authority -> 'request_binding',
    'ready_outcome', authority -> 'ready_outcome',
    'files', authority -> 'package_files'
  );
  expected_receipt_id := 'ordinary-analysis-result-package-receipt:' || encode(sha256(
    convert_to(public.storyline_canonical_jsonb_text(receipt_body), 'UTF8')), 'hex');
  expected_attachment_id := 'ordinary-analysis-serving-attachment:' || encode(sha256(
    convert_to(public.storyline_canonical_jsonb_text(p_attachment - 'attachment_id'), 'UTF8')),
    'hex');
  return total_bytes <= 134217728
    and p_attachment ->> 'result_package_receipt_id' = expected_receipt_id
    and p_attachment ->> 'attachment_id' = expected_attachment_id;
exception when others then
  return false;
end;
$$;

create table if not exists public.storyline_analysis_serving_attachments (
  attachment_id text primary key,
  ordinary_analysis_job_id text not null unique
    references public.storyline_analysis_jobs(ordinary_analysis_job_id),
  job_version bigint not null,
  result_package_receipt_id text not null,
  serving_manifest_id text not null,
  manifest_byte_length bigint not null,
  manifest_sha256 text not null,
  attachment jsonb not null,
  constraint storyline_analysis_serving_attachment_shape check
    (public.storyline_analysis_serving_attachment_valid(attachment) is true),
  constraint storyline_analysis_serving_attachment_columns check ((
    attachment_id = attachment ->> 'attachment_id'
    and ordinary_analysis_job_id = attachment #>> '{authority,ordinary_analysis_job_id}'
    and job_version::text = attachment #>> '{authority,job_version}'
    and result_package_receipt_id = attachment ->> 'result_package_receipt_id'
    and serving_manifest_id = attachment #>> '{manifest_descriptor,serving_manifest_id}'
    and manifest_byte_length::text = attachment #>> '{manifest_descriptor,byte_length}'
    and manifest_sha256 = attachment #>> '{manifest_descriptor,sha256}'
  ) is true)
);

alter table public.storyline_analysis_serving_attachments enable row level security;

create or replace function public.storyline_analysis_serving_attachment_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  job public.storyline_analysis_jobs%rowtype;
begin
  if tg_op <> 'INSERT' then
    raise exception 'SERVING_ATTACHMENT_IMMUTABLE' using errcode = '22023';
  end if;
  if public.storyline_analysis_serving_attachment_valid(new.attachment) is not true then
    raise exception 'SERVING_ATTACHMENT_INVALID' using errcode = '22023';
  end if;
  select * into job from public.storyline_analysis_jobs
    where ordinary_analysis_job_id = new.ordinary_analysis_job_id for update;
  if not found or job.status <> 'READY' or job.claim is not null
    or job.version is distinct from new.job_version
    or job.request -> 'binding'
      is distinct from new.attachment #> '{authority,request_binding}'
    or job.outcome is distinct from new.attachment #> '{authority,ready_outcome}' then
    raise exception 'SERVING_ATTACHMENT_JOB_MISMATCH' using errcode = '22023';
  end if;
  return new;
end;
$$;

drop trigger if exists storyline_analysis_serving_attachment_guard
  on public.storyline_analysis_serving_attachments;
create trigger storyline_analysis_serving_attachment_guard
  before insert or update or delete on public.storyline_analysis_serving_attachments
  for each row execute function public.storyline_analysis_serving_attachment_guard();

create or replace function public.storyline_install_analysis_serving_attachment(
  p_attachment jsonb
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  job public.storyline_analysis_jobs%rowtype;
  saved jsonb;
begin
  if public.storyline_analysis_serving_attachment_valid(p_attachment) is not true then
    raise exception 'SERVING_ATTACHMENT_INVALID' using errcode = '22023';
  end if;
  select * into job from public.storyline_analysis_jobs
    where ordinary_analysis_job_id = p_attachment #>> '{authority,ordinary_analysis_job_id}'
    for update;
  if not found or job.status <> 'READY' or job.claim is not null
    or job.version::text is distinct from p_attachment #>> '{authority,job_version}'
    or job.request -> 'binding'
      is distinct from p_attachment #> '{authority,request_binding}'
    or job.outcome is distinct from p_attachment #> '{authority,ready_outcome}' then
    raise exception 'SERVING_ATTACHMENT_JOB_MISMATCH' using errcode = '22023';
  end if;
  select attachment into saved from public.storyline_analysis_serving_attachments
    where ordinary_analysis_job_id = job.ordinary_analysis_job_id;
  if found then
    if saved is distinct from p_attachment then
      raise exception 'SERVING_ATTACHMENT_CONFLICT' using errcode = '23505';
    end if;
    return saved;
  end if;
  insert into public.storyline_analysis_serving_attachments (
    attachment_id, ordinary_analysis_job_id, job_version, result_package_receipt_id,
    serving_manifest_id, manifest_byte_length, manifest_sha256, attachment
  ) values (
    p_attachment ->> 'attachment_id', job.ordinary_analysis_job_id, job.version,
    p_attachment ->> 'result_package_receipt_id',
    p_attachment #>> '{manifest_descriptor,serving_manifest_id}',
    (p_attachment #>> '{manifest_descriptor,byte_length}')::bigint,
    p_attachment #>> '{manifest_descriptor,sha256}', p_attachment
  );
  return p_attachment;
end;
$$;

create or replace function public.storyline_read_analysis_serving_attachment(
  p_ordinary_analysis_job_id text,
  p_expected_version bigint
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  job public.storyline_analysis_jobs%rowtype;
  saved jsonb;
begin
  if p_ordinary_analysis_job_id is null or p_expected_version is null
    or p_ordinary_analysis_job_id !~ '^ordinary-analysis-job:[a-f0-9]{64}$'
    or p_expected_version < 1 then
    raise exception 'SERVING_ATTACHMENT_READ_INVALID' using errcode = '22023';
  end if;
  select * into job from public.storyline_analysis_jobs
    where ordinary_analysis_job_id = p_ordinary_analysis_job_id for share;
  if not found or job.status <> 'READY' or job.claim is not null
    or job.version is distinct from p_expected_version then
    raise exception 'SERVING_ATTACHMENT_JOB_MISMATCH' using errcode = '22023';
  end if;
  select attachment into saved from public.storyline_analysis_serving_attachments
    where ordinary_analysis_job_id = p_ordinary_analysis_job_id;
  if not found then return null; end if;
  if public.storyline_analysis_serving_attachment_valid(saved) is not true
    or saved #>> '{authority,job_version}' is distinct from job.version::text
    or saved #> '{authority,request_binding}' is distinct from job.request -> 'binding'
    or saved #> '{authority,ready_outcome}' is distinct from job.outcome then
    raise exception 'SERVING_ATTACHMENT_JOB_MISMATCH' using errcode = '22023';
  end if;
  return saved;
end;
$$;

revoke all on table public.storyline_analysis_serving_attachments
  from public, anon, authenticated, service_role;
grant select, insert on table public.storyline_analysis_serving_attachments to service_role;

revoke all on function public.storyline_analysis_serving_attachment_valid(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.storyline_analysis_serving_attachment_valid(jsonb) to service_role;
revoke all on function public.storyline_canonical_jsonb_text(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.storyline_canonical_jsonb_text(jsonb) to service_role;
revoke all on function public.storyline_analysis_serving_attachment_guard()
  from public, anon, authenticated, service_role;
revoke all on function public.storyline_install_analysis_serving_attachment(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.storyline_install_analysis_serving_attachment(jsonb) to service_role;
revoke all on function public.storyline_read_analysis_serving_attachment(text,bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.storyline_read_analysis_serving_attachment(text,bigint)
  to service_role;
