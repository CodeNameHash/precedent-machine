create function public.storyline_install_child_workspace(
  p_parent_workspace_key text,
  p_parent_analysis_snapshot_id text,
  p_expected_parent_version bigint,
  p_expected_overlay_head_id text,
  p_expected_active_release_id text,
  p_parent_install_checkpoint jsonb,
  p_child_workspace_key text,
  p_child_analysis_snapshot_id text,
  p_child_transaction_id text,
  p_child_state jsonb
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  parent_row public.storyline_review_workspaces%rowtype;
  child_row public.storyline_review_workspaces%rowtype;
  active_release jsonb;
  reviewed_snapshot jsonb;
  trust_envelope jsonb;
  matching_children integer;
  child_document_ids_json text;
  child_admission_payload text;
  expected_child_admission_id text;
begin
  select * into parent_row
    from public.storyline_review_workspaces
    where workspace_key = p_parent_workspace_key
    for update;

  if not found then
    raise exception 'PARENT_WORKSPACE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if parent_row.analysis_snapshot_id <> p_parent_analysis_snapshot_id then
    raise exception 'PARENT_SNAPSHOT_MISMATCH' using errcode = '22023';
  end if;
  if parent_row.version <> p_expected_parent_version then
    raise exception 'PARENT_WORKSPACE_STALE' using errcode = '40001';
  end if;
  if parent_row.state ->> 'overlay_head_id' is distinct from p_expected_overlay_head_id then
    raise exception 'PARENT_OVERLAY_HEAD_MISMATCH' using errcode = '40001';
  end if;
  if parent_row.state #>> '{release_pointer,active_release_id}' is distinct from p_expected_active_release_id then
    raise exception 'PARENT_RELEASE_MISMATCH' using errcode = '40001';
  end if;

  active_release := parent_row.state #> array['releases', p_expected_active_release_id];
  if active_release is null
    or active_release ->> 'release_state' <> 'REVIEWED'
    or active_release ->> 'analysis_snapshot_id' <> parent_row.analysis_snapshot_id
    or active_release ->> 'transaction_id' <> parent_row.transaction_id then
    raise exception 'PARENT_RELEASE_MISMATCH' using errcode = '22023';
  end if;
  reviewed_snapshot := parent_row.state #> array['reviewed_snapshots', active_release ->> 'reviewed_snapshot_id'];
  if reviewed_snapshot is null
    or reviewed_snapshot ->> 'analysis_snapshot_id' <> parent_row.analysis_snapshot_id
    or reviewed_snapshot ->> 'review_head_id' is distinct from parent_row.state ->> 'overlay_head_id' then
    raise exception 'PARENT_REVIEWED_SNAPSHOT_MISMATCH' using errcode = '22023';
  end if;
  trust_envelope := parent_row.state #> array['trust_envelopes', reviewed_snapshot ->> 'trust_envelope_id'];
  if trust_envelope is null
    or trust_envelope ->> 'analysis_snapshot_id' <> parent_row.analysis_snapshot_id
    or trust_envelope ->> 'admission_set_id' <> parent_row.state #>> '{analysis_snapshot,admission_set_id}' then
    raise exception 'PARENT_TRUST_ENVELOPE_MISMATCH' using errcode = '22023';
  end if;

  if p_parent_install_checkpoint ->> 'schema' <> 'storylines-parent-install-checkpoint/1.0.0'
    or p_parent_install_checkpoint ->> 'parent_workspace_key' <> p_parent_workspace_key
    or p_parent_install_checkpoint ->> 'analysis_snapshot_id' <> p_parent_analysis_snapshot_id
    or (p_parent_install_checkpoint ->> 'version')::bigint <> p_expected_parent_version
    or p_parent_install_checkpoint ->> 'overlay_head_id' is distinct from p_expected_overlay_head_id
    or p_parent_install_checkpoint ->> 'active_release_id' <> p_expected_active_release_id
    or p_child_state -> 'parent_install_checkpoint' is distinct from p_parent_install_checkpoint then
    raise exception 'PARENT_INSTALL_CHECKPOINT_MISMATCH' using errcode = '22023';
  end if;

  if coalesce(p_child_state #>> '{analysis_snapshot,admission_set_id}', '') = ''
    or (p_child_state #> '{analysis_snapshot}' ? 'admission_lineage'
      and p_child_state #> '{analysis_snapshot,admission_lineage}' <> 'null'::jsonb
      and not coalesce(p_child_state #> '{analysis_snapshot,admission_lineage,prior_admission_set_ids}', '[]'::jsonb)
        @> jsonb_build_array(parent_row.state #>> '{analysis_snapshot,admission_set_id}')) then
    raise exception 'CHILD_ADMISSION_LINEAGE_MISMATCH' using errcode = '22023';
  end if;

  if jsonb_typeof(p_child_state #> '{analysis_snapshot,documents}') = 'array'
    and jsonb_array_length(p_child_state #> '{analysis_snapshot,documents}') > 1 then
    raise exception 'CHILD_MULTI_DOCUMENT_INSTALL_UNSUPPORTED' using errcode = '22023';
  end if;

  if jsonb_typeof(p_child_state #> '{analysis_snapshot,documents}') is distinct from 'array'
    or jsonb_array_length(p_child_state #> '{analysis_snapshot,documents}') = 0
    or jsonb_typeof(p_child_state #> '{analysis_snapshot,source_units}') is distinct from 'array'
    or jsonb_array_length(p_child_state #> '{analysis_snapshot,source_units}') = 0
    or jsonb_typeof(p_child_state #> '{analysis_snapshot,candidates}') is distinct from 'array'
    or jsonb_typeof(p_child_state #> '{analysis_snapshot,occurrences}') is distinct from 'array'
    or jsonb_typeof(p_child_state #> '{analysis_snapshot,revisions}') is distinct from 'array'
    or p_child_state #>> '{analysis_snapshot,execution_coverage,status}' <> 'COMPLETE'
    or jsonb_typeof(p_child_state #> '{analysis_snapshot,execution_coverage,processed_source_unit_ids}') is distinct from 'array'
    or jsonb_array_length(p_child_state #> '{analysis_snapshot,execution_coverage,processed_source_unit_ids}')
      <> jsonb_array_length(p_child_state #> '{analysis_snapshot,source_units}')
    or (select count(distinct processed_id)
        from jsonb_array_elements_text(p_child_state #> '{analysis_snapshot,execution_coverage,processed_source_unit_ids}') processed(processed_id))
      <> jsonb_array_length(p_child_state #> '{analysis_snapshot,source_units}')
    or exists (
      select 1 from jsonb_array_elements(p_child_state #> '{analysis_snapshot,source_units}') source_unit
      where not (p_child_state #> '{analysis_snapshot,execution_coverage,processed_source_unit_ids}')
        @> jsonb_build_array(source_unit ->> 'source_unit_id')
    )
    or p_child_state #> '{analysis_snapshot,execution_coverage,failed_source_unit_ids}' <> '[]'::jsonb
    or p_child_state #> '{analysis_snapshot,execution_coverage,source_gaps}' <> '[]'::jsonb
    or exists (
      select 1
      from jsonb_array_elements(p_child_state #> '{analysis_snapshot,documents}') document
      where coalesce(document ->> 'document_id', '') = ''
        or coalesce(document ->> 'requested_sec_url', '') !~ '^https://'
        or coalesce(document ->> 'validated_final_url', '') !~ '^https://'
        or coalesce(document ->> 'raw_sha256', '') !~ '^[a-f0-9]{64}$'
        or coalesce(document ->> 'canonical_sha256', '') !~ '^[a-f0-9]{64}$'
        or coalesce(document ->> 'retrieved_at', '') = ''
        or coalesce(document ->> 'shared_component_version', '') = ''
        or coalesce(document ->> 'component_code_digest', '') !~ '^[a-f0-9]{64}$'
        or coalesce(document ->> 'canonicalisation_profile_version', '') = ''
        or jsonb_typeof(document -> 'retrieval_headers') is distinct from 'object'
        or document -> 'retrieval_headers' = '{}'::jsonb
        or coalesce(jsonb_typeof(document -> 'source_map'), '') not in ('object', 'array')
        or document -> 'source_map' in ('{}'::jsonb, '[]'::jsonb)
        or coalesce(jsonb_typeof(document -> 'canonical_byte_derivation'), '') not in ('object', 'string')
        or (jsonb_typeof(document -> 'canonical_byte_derivation') = 'object'
          and (document #>> '{canonical_byte_derivation,profile_version}'
              is distinct from document ->> 'canonicalisation_profile_version'
            or coalesce(document #>> '{canonical_byte_derivation,profile_digest}', '') !~ '^[a-f0-9]{64}$'
            or coalesce(document #>> '{canonical_byte_derivation,profile_config_digest}', '') !~ '^[a-f0-9]{64}$'))
    )
    or exists (
      select 1
      from jsonb_array_elements(p_child_state #> '{analysis_snapshot,source_units}') source_unit
      where coalesce(source_unit ->> 'source_unit_id', '') = ''
        or coalesce(source_unit ->> 'text_sha256', '') !~ '^[a-f0-9]{64}$'
        or encode(sha256(convert_to(source_unit ->> 'text', 'UTF8')), 'hex')
          <> source_unit ->> 'text_sha256'
        or jsonb_typeof(source_unit -> 'text') is distinct from 'string'
        or jsonb_typeof(source_unit -> 'start_byte') is distinct from 'number'
        or jsonb_typeof(source_unit -> 'end_byte') is distinct from 'number'
        or (source_unit ->> 'start_byte')::bigint < 0
        or (source_unit ->> 'end_byte')::bigint < (source_unit ->> 'start_byte')::bigint
        or octet_length(source_unit ->> 'text')
          <> (source_unit ->> 'end_byte')::bigint - (source_unit ->> 'start_byte')::bigint
        or not exists (
          select 1 from jsonb_array_elements(p_child_state #> '{analysis_snapshot,documents}') document
          where document ->> 'document_id' = source_unit ->> 'document_id'
        )
    )
    or exists (
      select 1 from jsonb_array_elements(p_child_state #> '{analysis_snapshot,documents}') document
      group by document ->> 'document_id' having count(*) > 1
    )
    or exists (
      select 1 from jsonb_array_elements(p_child_state #> '{analysis_snapshot,source_units}') source_unit
      group by source_unit ->> 'source_unit_id' having count(*) > 1
    )
    or exists (
      select 1 from jsonb_array_elements(p_child_state #> '{analysis_snapshot,candidates}') candidate
      group by candidate ->> 'candidate_id' having count(*) > 1
    )
    or exists (
      select 1 from jsonb_array_elements(p_child_state #> '{analysis_snapshot,occurrences}') occurrence
      group by occurrence ->> 'occurrence_id' having count(*) > 1
    )
    or exists (
      select 1 from jsonb_array_elements(p_child_state #> '{analysis_snapshot,revisions}') revision
      group by revision ->> 'revision_id' having count(*) > 1
    )
    or exists (
      select 1
      from jsonb_array_elements(p_child_state #> '{analysis_snapshot,candidates}') candidate
      where candidate ->> 'review_state' is distinct from 'PROPOSED'
        or candidate #>> '{evidence,verification_state}' is distinct from 'EXACT_UNIQUE_MATCH'
        or candidate #>> '{evidence,evidence_span_id}' is null
        or exists (
          select 1 from jsonb_array_elements(reviewed_snapshot -> 'accepted_revisions') accepted
          where accepted ->> 'candidate_id' = candidate ->> 'candidate_id'
        )
        or not exists (
          select 1 from jsonb_array_elements(p_child_state #> '{analysis_snapshot,source_units}') source_unit
          where source_unit ->> 'source_unit_id' = candidate ->> 'source_unit_id'
            and source_unit ->> 'document_id' = candidate ->> 'document_id'
            and source_unit ->> 'source_unit_id' = coalesce(candidate #>> '{evidence,source_unit_id}', candidate ->> 'source_unit_id')
            and source_unit ->> 'document_id' = coalesce(candidate #>> '{evidence,document_id}', candidate ->> 'document_id')
            and jsonb_typeof(candidate #> '{evidence,start_byte}') = 'number'
            and jsonb_typeof(candidate #> '{evidence,end_byte}') = 'number'
            and (candidate #>> '{evidence,start_byte}')::bigint >= (source_unit ->> 'start_byte')::bigint
            and (candidate #>> '{evidence,end_byte}')::bigint <= (source_unit ->> 'end_byte')::bigint
            and convert_from(substring(convert_to(source_unit ->> 'text', 'UTF8')
              from ((candidate #>> '{evidence,start_byte}')::integer - (source_unit ->> 'start_byte')::integer + 1)
              for ((candidate #>> '{evidence,end_byte}')::integer - (candidate #>> '{evidence,start_byte}')::integer)), 'UTF8')
              = candidate #>> '{evidence,quotation}'
        )
    )
    or exists (
      select 1
      from jsonb_array_elements(p_child_state #> '{analysis_snapshot,candidates}') candidate,
        jsonb_array_elements(coalesce(candidate -> 'supporting_evidence', '[]'::jsonb)) evidence
      where evidence ->> 'verification_state' is distinct from 'EXACT_UNIQUE_MATCH'
        or not exists (
          select 1 from jsonb_array_elements(p_child_state #> '{analysis_snapshot,source_units}') source_unit
          where source_unit ->> 'source_unit_id' = evidence ->> 'source_unit_id'
            and source_unit ->> 'document_id' = evidence ->> 'document_id'
            and jsonb_typeof(evidence -> 'start_byte') = 'number'
            and jsonb_typeof(evidence -> 'end_byte') = 'number'
            and (evidence ->> 'start_byte')::bigint >= (source_unit ->> 'start_byte')::bigint
            and (evidence ->> 'end_byte')::bigint <= (source_unit ->> 'end_byte')::bigint
            and convert_from(substring(convert_to(source_unit ->> 'text', 'UTF8')
              from ((evidence ->> 'start_byte')::integer - (source_unit ->> 'start_byte')::integer + 1)
              for ((evidence ->> 'end_byte')::integer - (evidence ->> 'start_byte')::integer)), 'UTF8')
              = evidence ->> 'quotation'
        )
    )
    or exists (
      select 1
      from jsonb_array_elements(p_child_state #> '{analysis_snapshot,occurrences}') occurrence
      where occurrence ->> 'review_state' is distinct from 'PROPOSED'
        or not exists (
          select 1 from jsonb_array_elements(p_child_state #> '{analysis_snapshot,source_units}') source_unit
          where source_unit ->> 'source_unit_id' = occurrence ->> 'source_unit_id'
        )
    )
    or exists (
      select 1
      from jsonb_array_elements(p_child_state #> '{analysis_snapshot,revisions}') revision
      where revision ->> 'review_state' is distinct from 'PROPOSED'
        or not exists (
          select 1 from jsonb_array_elements(p_child_state #> '{analysis_snapshot,candidates}') candidate
          where candidate ->> 'candidate_id' = revision ->> 'candidate_id'
            and candidate #>> '{evidence,evidence_span_id}' = revision ->> 'evidence_span_id'
        )
        or not exists (
          select 1 from jsonb_array_elements(p_child_state #> '{analysis_snapshot,occurrences}') occurrence
          where occurrence ->> 'occurrence_id' = revision ->> 'occurrence_id'
        )
    )
    or exists (
      select 1
      from jsonb_array_elements(p_child_state #> '{analysis_snapshot,revisions}') revision,
        jsonb_each(coalesce(revision -> 'field_evidence', '{}'::jsonb)) field,
        jsonb_array_elements_text(coalesce(field.value -> 'evidence_span_ids', '[]'::jsonb)) field_evidence(evidence_span_id)
      where not coalesce(revision -> 'evidence_span_ids', '[]'::jsonb)
        @> jsonb_build_array(field_evidence.evidence_span_id)
    )
    or exists (
      select 1
      from jsonb_array_elements(p_child_state #> '{analysis_snapshot,revisions}') revision
      where revision ->> 'prior_revision_id' is not null
        and not exists (
          select 1
          from jsonb_array_elements(coalesce(p_child_state #> '{analysis_snapshot,unresolved_references}', '[]'::jsonb)) reference
          where reference ->> 'unresolved_reference_id' = revision ->> 'unresolved_reference_id'
            and reference ->> 'evidence_span_id' = revision ->> 'unresolved_reference_evidence_span_id'
            and coalesce(revision -> 'evidence_span_ids', '[]'::jsonb)
              @> jsonb_build_array(reference ->> 'evidence_span_id')
        )
    ) then
    raise exception 'CHILD_SOURCE_INTEGRITY_MISMATCH' using errcode = '22023';
  end if;

  if p_child_transaction_id <> parent_row.transaction_id
    or p_child_state #>> '{analysis_snapshot,transaction_id}' <> parent_row.transaction_id then
    raise exception 'CHILD_TRANSACTION_MISMATCH' using errcode = '22023';
  end if;

  select '[' || string_agg(to_jsonb(document ->> 'document_id')::text, ',' order by ordinal) || ']'
    into child_document_ids_json
    from jsonb_array_elements(p_child_state #> '{analysis_snapshot,documents}')
      with ordinality as child_documents(document, ordinal);
  child_admission_payload := '{"component_digest":'
    || to_jsonb(p_child_state #>> '{analysis_snapshot,documents,0,component_code_digest}')::text
    || ',"component_version":'
    || to_jsonb(p_child_state #>> '{analysis_snapshot,documents,0,shared_component_version}')::text
    || ',"document_ids":' || child_document_ids_json
    || ',"schema_version":"SHARED_SOURCE_ADMISSION_SET/V1","transaction_id":'
    || to_jsonb(p_child_transaction_id)::text || '}';
  expected_child_admission_id := encode(sha256(
    convert_to('CANONICAL_CONTENT_ID/V1', 'UTF8') || decode('00', 'hex')
    || convert_to(octet_length(convert_to('SHARED_SOURCE_ADMISSION_SET/V1', 'UTF8'))::text
      || ':SHARED_SOURCE_ADMISSION_SET/V1', 'UTF8') || decode('00', 'hex')
    || convert_to(child_admission_payload, 'UTF8')
  ), 'hex');
  if p_child_state #>> '{analysis_snapshot,admission_set_id}' <> expected_child_admission_id then
    raise exception 'CHILD_ADMISSION_ID_MISMATCH' using errcode = '22023';
  end if;

  if p_child_workspace_key = p_parent_workspace_key
    or p_child_analysis_snapshot_id = p_parent_analysis_snapshot_id
    or p_child_state ->> 'schema' <> 'storylines-phase1b-review-store/1.0.0'
    or p_child_state #>> '{analysis_snapshot,analysis_snapshot_id}' <> p_child_analysis_snapshot_id
    or p_child_state -> 'parent_workspace_ref' <> 'null'::jsonb
    or p_child_state #>> '{base_release_ref,parent_workspace_key}' <> p_parent_workspace_key
    or p_child_state #>> '{base_release_ref,analysis_snapshot_id}' <> p_parent_analysis_snapshot_id
    or p_child_state #>> '{base_release_ref,storyline_release_id}' <> p_expected_active_release_id
    or p_child_state #>> '{base_release_ref,reviewed_snapshot_id}' <> active_release ->> 'reviewed_snapshot_id'
    or p_child_state #>> '{base_release_ref,trust_envelope_id}' <> reviewed_snapshot ->> 'trust_envelope_id'
    or jsonb_array_length(p_child_state -> 'review_overlays') <> 0
    or jsonb_array_length(p_child_state -> 'review_comments') <> 0
    or jsonb_array_length(p_child_state -> 'coverage_confirmations') <> 0
    or p_child_state -> 'trust_envelopes' <> '{}'::jsonb
    or p_child_state -> 'reviewed_snapshots' <> '{}'::jsonb
    or p_child_state -> 'releases' <> '{}'::jsonb
    or p_child_state ->> 'overlay_head_id' is not null
    or p_child_state #>> '{release_pointer,active_release_id}' is not null
    or p_child_state #>> '{release_pointer,former_release_id}' is not null then
    raise exception 'CHILD_WORKSPACE_STATE_INVALID' using errcode = '22023';
  end if;

  insert into public.storyline_review_workspaces (
    workspace_key, analysis_snapshot_id, transaction_id, version, state
  ) values (
    p_child_workspace_key, p_child_analysis_snapshot_id, p_child_transaction_id, 0, p_child_state
  ) on conflict do nothing;

  perform 1
    from public.storyline_review_workspaces
    where workspace_key = p_child_workspace_key or analysis_snapshot_id = p_child_analysis_snapshot_id
    order by analysis_snapshot_id
    for update;
  select count(*) into matching_children
    from public.storyline_review_workspaces
    where workspace_key = p_child_workspace_key or analysis_snapshot_id = p_child_analysis_snapshot_id;
  if matching_children <> 1 then
    raise exception 'CHILD_WORKSPACE_CONFLICT' using errcode = '23505';
  end if;
  select * into child_row
    from public.storyline_review_workspaces
    where workspace_key = p_child_workspace_key and analysis_snapshot_id = p_child_analysis_snapshot_id;
  if not found or child_row.transaction_id <> p_child_transaction_id
    or child_row.version <> 0 or child_row.state is distinct from p_child_state then
    raise exception 'CHILD_WORKSPACE_CONFLICT' using errcode = '23505';
  end if;

  return jsonb_build_object(
    'workspace_key', child_row.workspace_key,
    'analysis_snapshot_id', child_row.analysis_snapshot_id,
    'version', child_row.version,
    'state', child_row.state
  );
end;
$$;

revoke all on function public.storyline_install_child_workspace(text, text, bigint, text, text, jsonb, text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.storyline_install_child_workspace(text, text, bigint, text, text, jsonb, text, text, text, jsonb)
  to service_role;
