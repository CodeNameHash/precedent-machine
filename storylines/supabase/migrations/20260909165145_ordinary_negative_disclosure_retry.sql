alter function public.storyline_negative_disclosure_state_valid(jsonb)
  rename to storyline_negative_disclosure_state_v1_valid;

create function public.storyline_negative_disclosure_state_valid(s jsonb)
returns boolean language plpgsql immutable security invoker set search_path = ''
as $$
declare translated jsonb;
begin
  if s ->> 'schema' = 'storylines-ordinary-negative-disclosure-job/1.0.0' then
    return public.storyline_negative_disclosure_state_v1_valid(s);
  end if;
  if s ->> 'schema' is distinct from 'storylines-ordinary-negative-disclosure-job/1.1.0'
    or jsonb_typeof(s -> 'request') is distinct from 'object'
    or not (s -> 'request' ? 'retry_of_negative_disclosure_job_id')
    or jsonb_typeof(s #> '{request,retry_of_negative_disclosure_job_id}')
      is distinct from 'string'
    or (s -> 'request') - array['ordinary_analysis_job_id','analysis_snapshot_id',
      'source_bundle_id','background_examination_scope_id','audit_profile_identity',
      'ordinary_result_receipt_id','host_id','provider_settings_digest',
      'retry_of_negative_disclosure_job_id'] <> '{}'::jsonb
    or s #>> '{request,retry_of_negative_disclosure_job_id}'
      !~ '^ordinary-negative-disclosure-job:[a-f0-9]{64}$' then
    return false;
  end if;
  translated := jsonb_set(s, '{schema}',
    to_jsonb('storylines-ordinary-negative-disclosure-job/1.0.0'::text));
  translated := jsonb_set(translated, '{request}',
    (s -> 'request') - 'retry_of_negative_disclosure_job_id');
  if jsonb_typeof(translated #> '{outcome,receipt,request}') = 'object' then
    if translated #> '{outcome,receipt,request}' is distinct from s -> 'request' then
      return false;
    end if;
    translated := jsonb_set(translated, '{outcome,receipt,request}',
      (translated #> '{outcome,receipt,request}') - 'retry_of_negative_disclosure_job_id');
  end if;
  return public.storyline_negative_disclosure_state_v1_valid(translated);
exception when others then return false;
end;
$$;

alter table public.storyline_negative_disclosure_jobs
  drop constraint storyline_negative_disclosure_job_state_check;
alter table public.storyline_negative_disclosure_jobs
  add constraint storyline_negative_disclosure_job_state_check check (
    public.storyline_negative_disclosure_state_valid(state) is true);

create unique index storyline_negative_disclosure_retry_predecessor_idx
  on public.storyline_negative_disclosure_jobs
    ((state #>> '{request,retry_of_negative_disclosure_job_id}'))
  where state ->> 'schema' = 'storylines-ordinary-negative-disclosure-job/1.1.0';

create or replace function public.storyline_negative_disclosure_job_guard()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare
  parent public.storyline_analysis_jobs%rowtype;
  predecessor public.storyline_negative_disclosure_jobs%rowtype;
  predecessor_id text;
begin
  if tg_op = 'INSERT' then
    if new.version <> 0 or new.state ->> 'status' <> 'QUEUED'
      or new.last_transition_claim_token is not null then
      raise exception 'NEGATIVE_DISCLOSURE_INITIAL_STATE_INVALID' using errcode = '22023';
    end if;
    select * into parent from public.storyline_analysis_jobs
      where ordinary_analysis_job_id = new.ordinary_analysis_job_id for key share;
    if not found or parent.status <> 'READY'
      or parent.request #>> '{binding,assessment_partition}' is distinct from 'DEVELOPMENT'
      or parent.outcome ->> 'analysis_snapshot_id' is distinct from new.state #>> '{request,analysis_snapshot_id}'
      or parent.request #>> '{binding,source_bundle_id}' is distinct from new.state #>> '{request,source_bundle_id}'
      or parent.host_id is distinct from new.host_id
      or parent.request #>> '{binding,provider_settings_digest}' is distinct from new.state #>> '{request,provider_settings_digest}' then
      raise exception 'NEGATIVE_DISCLOSURE_PARENT_BINDING_INVALID' using errcode = '22023';
    end if;
    if new.state ->> 'schema' = 'storylines-ordinary-negative-disclosure-job/1.1.0' then
      predecessor_id := new.state #>> '{request,retry_of_negative_disclosure_job_id}';
      select * into predecessor from public.storyline_negative_disclosure_jobs
        where negative_disclosure_job_id = predecessor_id for key share;
      if not found or predecessor.state ->> 'status' <> 'FAILED'
        or predecessor.ordinary_analysis_job_id is distinct from new.ordinary_analysis_job_id
        or predecessor.negative_disclosure_job_id = new.negative_disclosure_job_id
        or (predecessor.state -> 'request') - 'retry_of_negative_disclosure_job_id'
          is distinct from (new.state -> 'request') - 'retry_of_negative_disclosure_job_id'
        or (new.state ->> 'created_at')::timestamptz
          < (predecessor.state ->> 'updated_at')::timestamptz then
        raise exception 'NEGATIVE_DISCLOSURE_RETRY_PREDECESSOR_INVALID' using errcode = '22023';
      end if;
    end if;
  else
    if new.negative_disclosure_job_id is distinct from old.negative_disclosure_job_id
      or new.ordinary_analysis_job_id is distinct from old.ordinary_analysis_job_id
      or new.host_id is distinct from old.host_id
      or new.state -> 'request' is distinct from old.state -> 'request'
      or new.state -> 'created_at' is distinct from old.state -> 'created_at'
      or new.version <> old.version + 1
      or new.last_transition_claim_token is distinct from
        (case when old.state ->> 'status' = 'RUNNING'
          then old.state #>> '{claim,claim_token}' else null end)
      or (new.state ->> 'updated_at')::timestamptz < (old.state ->> 'updated_at')::timestamptz
      or not ((old.state ->> 'status' in ('QUEUED','PAUSED') and new.state ->> 'status' = 'RUNNING')
        or (old.state ->> 'status' = 'RUNNING'
          and new.state ->> 'status' in ('PAUSED','READY','FAILED','RECOVERY_REQUIRED'))) then
      raise exception 'NEGATIVE_DISCLOSURE_TRANSITION_INVALID' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.storyline_negative_disclosure_state_v1_valid(jsonb)
  from public, anon, authenticated;
revoke all on function public.storyline_negative_disclosure_state_valid(jsonb)
  from public, anon, authenticated;
grant execute on function public.storyline_negative_disclosure_state_v1_valid(jsonb) to service_role;
grant execute on function public.storyline_negative_disclosure_state_valid(jsonb) to service_role;
