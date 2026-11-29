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


alter table public.storyline_analysis_serving_attachments
  drop constraint storyline_analysis_serving_attachm_ordinary_analysis_job_id_key,
  add column attachment_generation bigint not null default 1,
  add constraint storyline_analysis_serving_attachment_generation_check
    check (attachment_generation between 1 and 9007199254740991),
  add constraint storyline_analysis_serving_attachment_job_generation_key
    unique (ordinary_analysis_job_id, attachment_generation);

alter table public.storyline_analysis_serving_attachments
  alter column attachment_generation drop default;

create index storyline_analysis_serving_attachment_current_idx
  on public.storyline_analysis_serving_attachments
  (ordinary_analysis_job_id, attachment_generation desc);

create or replace function public.storyline_analysis_serving_attachment_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  job public.storyline_analysis_jobs%rowtype;
  current_attachment jsonb;
  current_generation bigint;
  current_rank integer;
  proposed_rank integer;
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
  select attachment, attachment_generation into current_attachment, current_generation
    from public.storyline_analysis_serving_attachments
    where ordinary_analysis_job_id = new.ordinary_analysis_job_id
    order by attachment_generation desc limit 1;
  if not found then
    if new.attachment_generation <> 1 then
      raise exception 'SERVING_ATTACHMENT_GENERATION_INVALID' using errcode = '22023';
    end if;
    return new;
  end if;
  current_rank := case current_attachment #>> '{authority,derivation_version}'
    when 'storylines-ordinary-analysis-serving-derivation/1.0.0' then 1
    when 'storylines-ordinary-analysis-serving-derivation/1.1.0' then 2
    when 'storylines-ordinary-analysis-serving-derivation/1.2.0' then 3
    else null end;
  proposed_rank := case new.attachment #>> '{authority,derivation_version}'
    when 'storylines-ordinary-analysis-serving-derivation/1.0.0' then 1
    when 'storylines-ordinary-analysis-serving-derivation/1.1.0' then 2
    when 'storylines-ordinary-analysis-serving-derivation/1.2.0' then 3
    else null end;
  if new.attachment_generation <> current_generation + 1
    or current_rank is null or proposed_rank is null or proposed_rank <= current_rank then
    raise exception 'SERVING_ATTACHMENT_CONFLICT' using errcode = '23505';
  end if;
  return new;
end;
$$;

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
  saved_generation bigint;
  saved_rank integer;
  proposed_rank integer;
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
  select attachment, attachment_generation into saved, saved_generation
    from public.storyline_analysis_serving_attachments
    where ordinary_analysis_job_id = job.ordinary_analysis_job_id
    order by attachment_generation desc limit 1;
  if found then
    if saved is not distinct from p_attachment then return saved; end if;
    saved_rank := case saved #>> '{authority,derivation_version}'
      when 'storylines-ordinary-analysis-serving-derivation/1.0.0' then 1
      when 'storylines-ordinary-analysis-serving-derivation/1.1.0' then 2
      when 'storylines-ordinary-analysis-serving-derivation/1.2.0' then 3
      else null end;
    proposed_rank := case p_attachment #>> '{authority,derivation_version}'
      when 'storylines-ordinary-analysis-serving-derivation/1.0.0' then 1
      when 'storylines-ordinary-analysis-serving-derivation/1.1.0' then 2
      when 'storylines-ordinary-analysis-serving-derivation/1.2.0' then 3
      else null end;
    if saved_rank is null or proposed_rank is null or proposed_rank <= saved_rank then
      raise exception 'SERVING_ATTACHMENT_CONFLICT' using errcode = '23505';
    end if;
  else
    saved_generation := 0;
  end if;
  insert into public.storyline_analysis_serving_attachments (
    attachment_id, ordinary_analysis_job_id, job_version, result_package_receipt_id,
    serving_manifest_id, manifest_byte_length, manifest_sha256, attachment,
    attachment_generation
  ) values (
    p_attachment ->> 'attachment_id', job.ordinary_analysis_job_id, job.version,
    p_attachment ->> 'result_package_receipt_id',
    p_attachment #>> '{manifest_descriptor,serving_manifest_id}',
    (p_attachment #>> '{manifest_descriptor,byte_length}')::bigint,
    p_attachment #>> '{manifest_descriptor,sha256}', p_attachment,
    saved_generation + 1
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
    where ordinary_analysis_job_id = p_ordinary_analysis_job_id
    order by attachment_generation desc limit 1;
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
revoke all on function public.storyline_analysis_serving_attachment_guard()
  from public, anon, authenticated, service_role;
revoke all on function public.storyline_install_analysis_serving_attachment(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.storyline_install_analysis_serving_attachment(jsonb) to service_role;
revoke all on function public.storyline_read_analysis_serving_attachment(text,bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.storyline_read_analysis_serving_attachment(text,bigint)
  to service_role;
