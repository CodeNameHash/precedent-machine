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
  elsif file_count = 5
    and package_files #>> '{0,relative_path}' = 'local-source-bundle.json'
    and package_files #>> '{1,relative_path}' = 'analysis/phase1a-analysis.json'
    and package_files #>> '{2,relative_path}' = 'analysis/candidate-source-audit.json'
    and package_files #>> '{3,relative_path}' = 'analysis/registered-full-run.json'
    and package_files #>> '{4,relative_path}' = 'analysis/registered-snapshot.json' then
    if public.storyline_analysis_job_request_valid(
      'storylines-ordinary-analysis-job/1.6.0', 'private-package-check',
      '11111111-1111-4111-8111-111111111111', authority#>>'{request_binding,host_id}',
      jsonb_build_object('schema', 'storylines-ordinary-analysis-job-request/1.6.0',
        'public', jsonb_build_object('selection_key', 'private-package-check',
          'request_nonce', '11111111-1111-4111-8111-111111111111'),
        'binding', authority->'request_binding')) is not true then return false; end if;
    receipt_schema := 'storylines-ordinary-analysis-result-package/1.2.0';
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
  if receipt_schema <> 'storylines-ordinary-analysis-result-package/1.2.0'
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
  if ((job_schema = 'storylines-ordinary-analysis-job/1.6.0')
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
