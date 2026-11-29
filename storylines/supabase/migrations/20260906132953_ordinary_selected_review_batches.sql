create function public.storyline_append_selected_review_batch(p_initial_state jsonb, p_batch jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  snapshot_id text := p_initial_state #>> '{analysis_snapshot,analysis_snapshot_id}';
  transaction_id text := p_initial_state #>> '{analysis_snapshot,transaction_id}';
  selected_key text;
  current_row public.storyline_review_workspaces%rowtype;
  batches jsonb;
  saved jsonb;
  item jsonb;
  candidate jsonb;
  base jsonb;
  evidence_ids jsonb;
  name text;
  pattern text;
begin
  if snapshot_id is null or snapshot_id !~ '^analysis-snapshot:[a-f0-9]{64}$'
    or transaction_id is null or length(transaction_id) = 0
    or p_batch ->> 'analysis_snapshot_id' is distinct from snapshot_id then
    raise exception 'SELECTED_REVIEW_BATCH_INPUT_INVALID' using errcode = '22023';
  end if;
  if p_initial_state is distinct from jsonb_build_object(
    'schema', 'storylines-phase1b-review-store/1.0.0',
    'analysis_snapshot', p_initial_state -> 'analysis_snapshot',
    'overlay_head_id', null, 'review_overlays', '[]'::jsonb, 'review_comments', '[]'::jsonb,
    'coverage_confirmations', '[]'::jsonb, 'trust_envelopes', '{}'::jsonb,
    'reviewed_snapshots', '{}'::jsonb, 'releases', '{}'::jsonb,
    'release_pointer', jsonb_build_object('active_release_id', null, 'former_release_id', null),
    'replay_issues', '[]'::jsonb, 'parent_workspace_ref', null)
    or jsonb_typeof(p_batch) is distinct from 'object'
    or p_batch - array['schema','selected_review_batch_id','mode','assessment_partition',
      'qualification_effect','request_id','request_fingerprint','ordinary_analysis_job_id',
      'result_package_receipt_id','source_bundle_id','analysis_run_id','analysis_snapshot_id',
      'candidate_source_audit_id','reviewer_id','created_at','items'] <> '{}'::jsonb
    or p_batch ->> 'schema' is distinct from 'storylines-ordinary-selected-review-batch/1.0.0'
    or p_batch ->> 'qualification_effect' is distinct from 'NONE'
    or coalesce(p_batch ->> 'mode', '') not in ('CALIBRATION','EXCEPTION')
    or coalesce(p_batch ->> 'assessment_partition', '') not in ('DEVELOPMENT','EVALUATION')
    or p_batch ->> 'analysis_run_id' is distinct from p_initial_state #>> '{analysis_snapshot,analysis_run_id}'
    or jsonb_typeof(p_batch -> 'items') is distinct from 'array' then
    raise exception 'SELECTED_REVIEW_BATCH_INPUT_INVALID' using errcode = '22023';
  end if;
  for name, pattern in select * from (values
    ('selected_review_batch_id','^ordinary-selected-review-batch:[a-f0-9]{64}$'),
    ('request_id','^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'),
    ('request_fingerprint','^ordinary-selected-review-request:[a-f0-9]{64}$'),
    ('ordinary_analysis_job_id','^ordinary-analysis-job:[a-f0-9]{64}$'),
    ('result_package_receipt_id','^ordinary-analysis-result-package-receipt:[a-f0-9]{64}$'),
    ('source_bundle_id','^local-source-bundle:[a-f0-9]{64}$'),
    ('analysis_run_id','^analysis-run:[a-f0-9]{64}$'),
    ('analysis_snapshot_id','^analysis-snapshot:[a-f0-9]{64}$'),
    ('candidate_source_audit_id','^candidate-source-audit:[a-f0-9]{64}$'),
    ('reviewer_id','^.{1,200}$'),
    ('created_at','^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$')
  ) as fields(name,pattern) loop
    if jsonb_typeof(p_batch -> name) is distinct from 'string'
      or not (p_batch ->> name ~ pattern) then
      raise exception 'SELECTED_REVIEW_BATCH_INPUT_INVALID' using errcode = '22023';
    end if;
  end loop;
  if jsonb_array_length(p_batch -> 'items') not between 1 and 100
    or (select count(distinct value ->> 'candidate_id') from jsonb_array_elements(p_batch -> 'items'))
      <> jsonb_array_length(p_batch -> 'items') then
    raise exception 'SELECTED_REVIEW_BATCH_INPUT_INVALID' using errcode = '22023';
  end if;
  for item in select value from jsonb_array_elements(p_batch -> 'items') loop
    if jsonb_typeof(item) is distinct from 'object'
      or item - array['candidate_id','selected_revision_id','selected_value_id','evidence_span_ids'] <> '{}'::jsonb
      or coalesce(item ->> 'candidate_id','') !~ '^candidate:[a-f0-9]{64}$'
      or coalesce(item ->> 'selected_revision_id','') !~ '^revision:[a-f0-9]{64}$'
      or coalesce(item ->> 'selected_value_id','') !~ '^ordinary-draft-value:[a-f0-9]{64}$'
      or jsonb_typeof(item -> 'evidence_span_ids') is distinct from 'array' then
      raise exception 'SELECTED_REVIEW_BATCH_INPUT_INVALID' using errcode = '22023';
    end if;
    if (select count(*) from jsonb_array_elements(p_initial_state #> '{analysis_snapshot,candidates}') c
        where c ->> 'candidate_id' = item ->> 'candidate_id') <> 1
      or (select count(*) from jsonb_array_elements(p_initial_state #> '{analysis_snapshot,revisions}') r
        where r ->> 'candidate_id' = item ->> 'candidate_id' and r ->> 'prior_revision_id' is null) <> 1 then
      raise exception 'SELECTED_REVIEW_BATCH_INPUT_INVALID' using errcode = '22023';
    end if;
    select value into candidate from jsonb_array_elements(p_initial_state #> '{analysis_snapshot,candidates}')
      where value ->> 'candidate_id' = item ->> 'candidate_id';
    select value into base from jsonb_array_elements(p_initial_state #> '{analysis_snapshot,revisions}')
      where value ->> 'candidate_id' = item ->> 'candidate_id' and value ->> 'prior_revision_id' is null;
    if base ->> 'revision_id' is distinct from item ->> 'selected_revision_id'
      or base -> 'proposed_value' is distinct from candidate -> 'value'
      or base ->> 'review_state' is distinct from 'PROPOSED'
      or candidate ->> 'review_state' is distinct from 'PROPOSED' then
      raise exception 'SELECTED_REVIEW_BATCH_INPUT_INVALID' using errcode = '22023';
    end if;
    select jsonb_agg(span order by span) into evidence_ids from (
      select distinct span from (
        select base -> 'evidence_span_id' as span
        union all select value from jsonb_array_elements(coalesce(base -> 'evidence_span_ids', '[]'::jsonb))
        union all select candidate #> '{evidence,evidence_span_id}'
        union all select value -> 'evidence_span_id' from jsonb_array_elements(coalesce(candidate -> 'supporting_evidence','[]'::jsonb))
      ) spans where span is not null and span <> 'null'::jsonb
    ) unique_spans;
    if evidence_ids is null or evidence_ids is distinct from item -> 'evidence_span_ids' then
      raise exception 'SELECTED_REVIEW_BATCH_INPUT_INVALID' using errcode = '22023';
    end if;
  end loop;
  selected_key := 'ordinary-review:' || substring(snapshot_id from 19);
  insert into public.storyline_review_workspaces(workspace_key, analysis_snapshot_id, transaction_id, state)
    values (selected_key, snapshot_id, transaction_id, p_initial_state)
    on conflict do nothing;
  select * into current_row from public.storyline_review_workspaces w
    where w.analysis_snapshot_id = snapshot_id for update;
  if not found or current_row.workspace_key <> selected_key
    or current_row.transaction_id <> transaction_id
    or current_row.state -> 'analysis_snapshot' is distinct from p_initial_state -> 'analysis_snapshot' then
    raise exception 'SELECTED_REVIEW_WORKSPACE_CONFLICT' using errcode = '22023';
  end if;
  batches := coalesce(current_row.state -> 'selected_review_batches', '[]'::jsonb);
  if jsonb_typeof(batches) is distinct from 'array'
    or jsonb_typeof(current_row.state -> 'review_overlays') is distinct from 'array' then
    raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
  end if;
  if (select count(*) from jsonb_array_elements(batches))
    <> (select count(distinct value ->> 'request_id') from jsonb_array_elements(batches)) then
    raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
  end if;
  for saved in select value from jsonb_array_elements(batches) loop
    if jsonb_typeof(saved) is distinct from 'object'
      or saved - array['schema','selected_review_batch_id','mode','assessment_partition',
        'qualification_effect','request_id','request_fingerprint','ordinary_analysis_job_id',
        'result_package_receipt_id','source_bundle_id','analysis_run_id','analysis_snapshot_id',
        'candidate_source_audit_id','reviewer_id','created_at','items'] <> '{}'::jsonb
      or saved ->> 'schema' is distinct from 'storylines-ordinary-selected-review-batch/1.0.0'
      or saved ->> 'qualification_effect' is distinct from 'NONE'
      or coalesce(saved ->> 'mode', '') not in ('CALIBRATION','EXCEPTION')
      or coalesce(saved ->> 'assessment_partition', '') not in ('DEVELOPMENT','EVALUATION')
      or saved ->> 'analysis_run_id' is distinct from p_initial_state #>> '{analysis_snapshot,analysis_run_id}'
      or saved ->> 'analysis_snapshot_id' is distinct from snapshot_id
      or jsonb_typeof(saved -> 'items') is distinct from 'array' then
      raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
    end if;
    for name, pattern in select * from (values
      ('selected_review_batch_id','^ordinary-selected-review-batch:[a-f0-9]{64}$'),
      ('request_id','^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'),
      ('request_fingerprint','^ordinary-selected-review-request:[a-f0-9]{64}$'),
      ('ordinary_analysis_job_id','^ordinary-analysis-job:[a-f0-9]{64}$'),
      ('result_package_receipt_id','^ordinary-analysis-result-package-receipt:[a-f0-9]{64}$'),
      ('source_bundle_id','^local-source-bundle:[a-f0-9]{64}$'),
      ('analysis_run_id','^analysis-run:[a-f0-9]{64}$'),
      ('analysis_snapshot_id','^analysis-snapshot:[a-f0-9]{64}$'),
      ('candidate_source_audit_id','^candidate-source-audit:[a-f0-9]{64}$'),
      ('reviewer_id','^.{1,200}$'),
      ('created_at','^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$')
    ) as fields(name,pattern) loop
      if jsonb_typeof(saved -> name) is distinct from 'string'
        or not (saved ->> name ~ pattern) then
        raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
      end if;
    end loop;
    if jsonb_array_length(saved -> 'items') not between 1 and 100
      or (select count(distinct prior_item ->> 'candidate_id')
        from jsonb_array_elements(saved -> 'items') prior_item) <> jsonb_array_length(saved -> 'items') then
      raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
    end if;
    for item in select value from jsonb_array_elements(saved -> 'items') loop
      if jsonb_typeof(item) is distinct from 'object'
        or item - array['candidate_id','selected_revision_id','selected_value_id','evidence_span_ids'] <> '{}'::jsonb
        or coalesce(item ->> 'candidate_id', '') !~ '^candidate:[a-f0-9]{64}$'
        or coalesce(item ->> 'selected_revision_id','') !~ '^revision:[a-f0-9]{64}$'
        or coalesce(item ->> 'selected_value_id','') !~ '^ordinary-draft-value:[a-f0-9]{64}$'
        or jsonb_typeof(item -> 'evidence_span_ids') is distinct from 'array' then
        raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
      end if;
      if (select count(*) from jsonb_array_elements(p_initial_state #> '{analysis_snapshot,candidates}') c
          where c ->> 'candidate_id' = item ->> 'candidate_id') <> 1
        or (select count(*) from jsonb_array_elements(p_initial_state #> '{analysis_snapshot,revisions}') r
          where r ->> 'candidate_id' = item ->> 'candidate_id' and r ->> 'prior_revision_id' is null) <> 1 then
        raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
      end if;
      select value into candidate from jsonb_array_elements(p_initial_state #> '{analysis_snapshot,candidates}')
        where value ->> 'candidate_id' = item ->> 'candidate_id';
      select value into base from jsonb_array_elements(p_initial_state #> '{analysis_snapshot,revisions}')
        where value ->> 'candidate_id' = item ->> 'candidate_id' and value ->> 'prior_revision_id' is null;
      if base ->> 'revision_id' is distinct from item ->> 'selected_revision_id'
        or base -> 'proposed_value' is distinct from candidate -> 'value'
        or base ->> 'review_state' is distinct from 'PROPOSED'
        or candidate ->> 'review_state' is distinct from 'PROPOSED' then
        raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
      end if;
      select jsonb_agg(span order by span) into evidence_ids from (
        select distinct span from (
          select base -> 'evidence_span_id' as span
          union all select value from jsonb_array_elements(coalesce(base -> 'evidence_span_ids', '[]'::jsonb))
          union all select candidate #> '{evidence,evidence_span_id}'
          union all select value -> 'evidence_span_id' from jsonb_array_elements(coalesce(candidate -> 'supporting_evidence','[]'::jsonb))
        ) spans where span is not null and span <> 'null'::jsonb
      ) unique_spans;
      if evidence_ids is null or evidence_ids is distinct from item -> 'evidence_span_ids' then
        raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
      end if;
    end loop;
  end loop;
  if (select count(distinct value ->> 'assessment_partition')
      from jsonb_array_elements(batches)) > 1
    or (select count(*) from jsonb_array_elements(batches) b,
      lateral jsonb_array_elements(b -> 'items') i)
      <> (select count(distinct i ->> 'candidate_id') from jsonb_array_elements(batches) b,
        lateral jsonb_array_elements(b -> 'items') i) then
    raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
  end if;
  saved := null;
  select value into saved from jsonb_array_elements(batches)
    where value ->> 'request_id' = p_batch ->> 'request_id';
  if found then
    if saved - 'created_at' - 'selected_review_batch_id'
      is distinct from p_batch - 'created_at' - 'selected_review_batch_id' then
      raise exception 'SELECTED_REVIEW_BATCH_REQUEST_CONFLICT' using errcode = '22023';
    end if;
    return jsonb_build_object('workspace_key', selected_key, 'analysis_snapshot_id', snapshot_id,
      'version', current_row.version, 'batch', saved);
  end if;
  if exists (select 1 from jsonb_array_elements(batches) b
      where b ->> 'assessment_partition' is distinct from p_batch ->> 'assessment_partition') then
    raise exception 'SELECTED_REVIEW_BATCH_PARTITION_CONFLICT' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_batch -> 'items') requested
      where exists (select 1 from jsonb_array_elements(batches) b,
        lateral jsonb_array_elements(b -> 'items') previous
        where previous ->> 'candidate_id' = requested ->> 'candidate_id')
      or exists (select 1 from jsonb_array_elements(current_row.state -> 'review_overlays') previous
        where previous ->> 'candidate_id' = requested ->> 'candidate_id')) then
    raise exception 'SELECTED_REVIEW_BATCH_OVERLAP' using errcode = '22023';
  end if;
  if current_row.version >= 9007199254740991 then
    raise exception 'SELECTED_REVIEW_BATCH_STATE_INVALID' using errcode = '22023';
  end if;
  update public.storyline_review_workspaces w
    set state = jsonb_set(w.state, '{selected_review_batches}', batches || jsonb_build_array(p_batch)),
        version = w.version + 1, updated_at = now()
    where w.analysis_snapshot_id = snapshot_id
    returning * into current_row;
  return jsonb_build_object('workspace_key', selected_key, 'analysis_snapshot_id', snapshot_id,
    'version', current_row.version, 'batch', p_batch);
end;
$$;

revoke all on function public.storyline_append_selected_review_batch(jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.storyline_append_selected_review_batch(jsonb,jsonb) to service_role;
