create function public.storyline_negative_disclosure_state_valid(s jsonb)
returns boolean language plpgsql immutable security invoker set search_path = ''
as $$
declare
  r jsonb := s -> 'request';
  c jsonb := s -> 'claim';
  o jsonb := s -> 'outcome';
  p jsonb := r -> 'audit_profile_identity';
  receipt jsonb := o -> 'receipt';
  audit jsonb := receipt -> 'audit';
  examination jsonb := audit -> 'negative_disclosure_examination';
  inventory jsonb := receipt -> 'inventory';
  field text;
begin
  foreach field in array array['ordinary_analysis_job_id','analysis_snapshot_id','source_bundle_id',
    'background_examination_scope_id','ordinary_result_receipt_id','host_id','provider_settings_digest'] loop
    if jsonb_typeof(r -> field) is distinct from 'string' then return false; end if;
  end loop;
  foreach field in array array['profile_id','version','contract_version','digest'] loop
    if jsonb_typeof(p -> field) is distinct from 'string' then return false; end if;
  end loop;
  if not ((jsonb_typeof(s) = 'object'
    and octet_length(s::text) <= 4194304
    and s ?& array['schema','negative_disclosure_job_id','request','status','version',
      'created_at','updated_at','claim','outcome']
    and s - array['schema','negative_disclosure_job_id','request','status','version',
      'created_at','updated_at','claim','outcome'] = '{}'::jsonb
    and s ->> 'schema' = 'storylines-ordinary-negative-disclosure-job/1.0.0'
    and s ->> 'negative_disclosure_job_id' ~ '^ordinary-negative-disclosure-job:[a-f0-9]{64}$'
    and jsonb_typeof(s -> 'version') = 'number'
    and s ->> 'version' ~ '^(0|[1-9][0-9]*)$'
    and (s ->> 'version')::numeric between 0 and 9007199254740991
    and jsonb_typeof(s -> 'created_at') = 'string'
    and jsonb_typeof(s -> 'updated_at') = 'string'
    and s ->> 'created_at' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
    and s ->> 'updated_at' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
    and (s ->> 'updated_at')::timestamptz >= (s ->> 'created_at')::timestamptz
    and jsonb_typeof(r) = 'object'
    and r ?& array['ordinary_analysis_job_id','analysis_snapshot_id','source_bundle_id',
      'background_examination_scope_id','audit_profile_identity','ordinary_result_receipt_id',
      'host_id','provider_settings_digest']
    and r - array['ordinary_analysis_job_id','analysis_snapshot_id','source_bundle_id',
      'background_examination_scope_id','audit_profile_identity','ordinary_result_receipt_id',
      'host_id','provider_settings_digest'] = '{}'::jsonb
    and r ->> 'ordinary_analysis_job_id' ~ '^ordinary-analysis-job:[a-f0-9]{64}$'
    and r ->> 'analysis_snapshot_id' ~ '^analysis-snapshot:[a-f0-9]{64}$'
    and r ->> 'source_bundle_id' ~ '^local-source-bundle:[a-f0-9]{64}$'
    and r ->> 'background_examination_scope_id' ~ '^background-examination-scope:[a-f0-9]{64}$'
    and r ->> 'ordinary_result_receipt_id' ~ '^ordinary-analysis-result-package-receipt:[a-f0-9]{64}$'
    and r ->> 'host_id' ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
    and r ->> 'provider_settings_digest' ~ '^[a-f0-9]{64}$'
    and jsonb_typeof(p) = 'object'
    and p ?& array['profile_id','version','contract_version','digest']
    and p - array['profile_id','version','contract_version','digest'] = '{}'::jsonb
    and p ->> 'profile_id' = 'storylines-candidate-source-audit'
    and p ->> 'version' = '3.0.0'
    and p ->> 'contract_version' = 'storylines-candidate-source-audit/2.4.0'
    and p ->> 'digest' ~ '^[a-f0-9]{64}$') is true) then return false; end if;
  if s ->> 'status' = 'QUEUED' then
    return c = 'null'::jsonb and o = 'null'::jsonb and s ->> 'version' = '0';
  elsif s ->> 'status' = 'RUNNING' then
    foreach field in array array['claim_token','worker_id','host_id','claimed_at','lease_expires_at'] loop
      if jsonb_typeof(c -> field) is distinct from 'string' then return false; end if;
    end loop;
    return (jsonb_typeof(c) = 'object' and o = 'null'::jsonb
      and (s ->> 'version')::bigint > 0
      and c ?& array['claim_token','worker_id','host_id','provider_timeout_ms',
        'claimed_at','lease_expires_at']
      and c - array['claim_token','worker_id','host_id','provider_timeout_ms',
        'claimed_at','lease_expires_at'] = '{}'::jsonb
      and c ->> 'claim_token' ~* '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
      and c ->> 'worker_id' ~ '^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$'
      and c ->> 'host_id' = r ->> 'host_id'
      and jsonb_typeof(c -> 'provider_timeout_ms') = 'number'
      and c ->> 'provider_timeout_ms' ~ '^[1-9][0-9]*$'
      and (c ->> 'provider_timeout_ms')::numeric between 1000 and 600000
      and c ->> 'claimed_at' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
      and c ->> 'lease_expires_at' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$'
      and (c ->> 'lease_expires_at')::timestamptz
        = (c ->> 'claimed_at')::timestamptz
          + (((c ->> 'provider_timeout_ms')::bigint + 60000)::text || ' milliseconds')::interval) is true;
  elsif c <> 'null'::jsonb or jsonb_typeof(o) <> 'object'
    or (s ->> 'version')::bigint < 2 then return false;
  elsif s ->> 'status' = 'PAUSED' then
    return (o ? 'audit_run_id' and o - 'audit_run_id' = '{}'::jsonb
      and o ->> 'audit_run_id' ~ '^candidate-source-audit-run:[a-f0-9]{64}$') is true;
  elsif s ->> 'status' = 'READY' then
    -- Source bytes, complete audit grammar and content hashes are checked by the
    -- application before saving and before publication. SQL binds queue metadata.
    return (o ? 'receipt' and o - 'receipt' = '{}'::jsonb
      and jsonb_typeof(receipt) = 'object'
      and receipt ?& array['schema','receipt_id','negative_disclosure_job_id','request','audit','inventory']
      and receipt - array['schema','receipt_id','negative_disclosure_job_id','request','audit','inventory'] = '{}'::jsonb
      and receipt ->> 'schema' = 'storylines-ordinary-negative-disclosure-receipt/1.0.0'
      and receipt ->> 'receipt_id' ~ '^ordinary-negative-disclosure-receipt:[a-f0-9]{64}$'
      and receipt ->> 'negative_disclosure_job_id' = s ->> 'negative_disclosure_job_id'
      and receipt -> 'request' = r
      and jsonb_typeof(audit) = 'object'
      and audit ->> 'schema' = 'storylines-candidate-source-audit/2.4.0'
      and audit ->> 'candidate_source_audit_id' ~ '^candidate-source-audit:[a-f0-9]{64}$'
      and audit ->> 'base_analysis_snapshot_id' = r ->> 'analysis_snapshot_id'
      and audit #>> '{audit_profile,profile_id}' = p ->> 'profile_id'
      and audit #>> '{audit_profile,version}' = p ->> 'version'
      and audit #>> '{audit_profile,contract_version}' = p ->> 'contract_version'
      and examination ->> 'schema' = 'storylines-negative-disclosure-examination/1.0.0'
      and examination #>> '{source_scope,background_examination_scope_id}' = r ->> 'background_examination_scope_id'
      and examination #>> '{source_scope,source_bundle_id}' = r ->> 'source_bundle_id'
      and examination #>> '{source_scope,analysis_snapshot_id}' = r ->> 'analysis_snapshot_id'
      and examination #>> '{examiner,origin}' = 'MACHINE'
      and examination #>> '{claim,claim_id}' = 'exclusivity.arrangement_disclosed_in_background'
      and examination #>> '{claim,statement}' = 'No exclusivity arrangement is disclosed in the examined Background section.'
      and ((examination ->> 'aggregate_state' in ('DISCLOSED','AMBIGUOUS','FAILED')
          and inventory = 'null'::jsonb)
        or (examination ->> 'aggregate_state' = 'NOT_DISCLOSED_IN_EXAMINED_BACKGROUND_SECTION'
          and jsonb_typeof(inventory) = 'object'
          and inventory ->> 'schema' = 'storylines-ordinary-negative-disclosure-inventory/1.0.0'
          and inventory ->> 'ordinary_negative_disclosure_inventory_id' ~ '^ordinary-negative-disclosure-inventory:[a-f0-9]{64}$'
          and inventory ->> 'candidate_source_audit_id' = audit ->> 'candidate_source_audit_id'
          and inventory ->> 'analysis_snapshot_id' = r ->> 'analysis_snapshot_id'
          and inventory -> 'source_scope' = examination -> 'source_scope'
          and inventory -> 'claim' = examination -> 'claim'
          and inventory ->> 'aggregate_state' = examination ->> 'aggregate_state'
          and inventory ->> 'fact_state' = 'ABSENT'
          and inventory ->> 'eligibility_state' = 'PROPOSED'
          and inventory ->> 'examiner_origin' = 'MACHINE'))) is true;
  elsif s ->> 'status' in ('FAILED','RECOVERY_REQUIRED') then
    return (o ? 'code' and o - 'code' = '{}'::jsonb
      and o ->> 'code' ~ '^[A-Z][A-Z0-9_]{0,127}$') is true;
  end if;
  return false;
exception when others then return false;
end;
$$;

create table public.storyline_negative_disclosure_jobs (
  negative_disclosure_job_id text primary key,
  ordinary_analysis_job_id text not null references public.storyline_analysis_jobs(ordinary_analysis_job_id),
  host_id text not null,
  version bigint not null,
  last_transition_claim_token text,
  state jsonb not null,
  constraint storyline_negative_disclosure_transition_token_check check (
    last_transition_claim_token is null or last_transition_claim_token
      ~* '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'),
  constraint storyline_negative_disclosure_job_state_check check (
    public.storyline_negative_disclosure_state_valid(state) is true),
  constraint storyline_negative_disclosure_job_columns_check check ((
    negative_disclosure_job_id = state ->> 'negative_disclosure_job_id'
    and ordinary_analysis_job_id = state #>> '{request,ordinary_analysis_job_id}'
    and host_id = state #>> '{request,host_id}'
    and version = (state ->> 'version')::bigint) is true)
);
alter table public.storyline_negative_disclosure_jobs enable row level security;
create index storyline_negative_disclosure_claimable_idx
  on public.storyline_negative_disclosure_jobs(host_id, negative_disclosure_job_id)
  where state ->> 'status' in ('QUEUED','PAUSED','RUNNING');

create function public.storyline_negative_disclosure_job_guard()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare parent public.storyline_analysis_jobs%rowtype;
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
create trigger storyline_negative_disclosure_job_guard
before insert or update on public.storyline_negative_disclosure_jobs
for each row execute function public.storyline_negative_disclosure_job_guard();

create function public.storyline_save_negative_disclosure_job(
  p_job_id text, p_expected_version bigint, p_next_state jsonb, p_claim_token text
) returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare saved public.storyline_negative_disclosure_jobs%rowtype;
begin
  if p_job_id is null or not public.storyline_negative_disclosure_state_valid(p_next_state)
    or p_job_id is distinct from p_next_state ->> 'negative_disclosure_job_id'
    or (p_expected_version is not null and p_expected_version not between 0 and 9007199254740990) then
    raise exception 'NEGATIVE_DISCLOSURE_SAVE_INPUT_INVALID' using errcode = '22023';
  end if;
  if p_expected_version is null then
    if p_next_state ->> 'status' <> 'QUEUED' or p_next_state ->> 'version' <> '0'
      or p_claim_token is not null then
      raise exception 'NEGATIVE_DISCLOSURE_SAVE_INPUT_INVALID' using errcode = '22023';
    end if;
    insert into public.storyline_negative_disclosure_jobs
      (negative_disclosure_job_id,ordinary_analysis_job_id,host_id,version,state)
      values(p_job_id,p_next_state #>> '{request,ordinary_analysis_job_id}',
        p_next_state #>> '{request,host_id}',0,p_next_state)
      on conflict (negative_disclosure_job_id) do nothing;
    select * into strict saved from public.storyline_negative_disclosure_jobs
      where negative_disclosure_job_id = p_job_id;
    if saved.state -> 'request' is distinct from p_next_state -> 'request' then
      raise exception 'NEGATIVE_DISCLOSURE_REQUEST_CONFLICT' using errcode = '22023';
    end if;
    return saved.state;
  end if;
  select * into saved from public.storyline_negative_disclosure_jobs
    where negative_disclosure_job_id = p_job_id for update;
  if not found then return null; end if;
  if saved.version = p_expected_version + 1 and saved.state = p_next_state then
    if saved.last_transition_claim_token is distinct from p_claim_token then return null; end if;
    return saved.state;
  end if;
  if saved.version <> p_expected_version then return null; end if;
  if saved.state ->> 'status' = 'RUNNING' then
    if p_claim_token is null or p_claim_token is distinct from saved.state #>> '{claim,claim_token}' then
      return null;
    end if;
    if p_next_state ->> 'status' <> 'RECOVERY_REQUIRED'
      and clock_timestamp() >= (saved.state #>> '{claim,lease_expires_at}')::timestamptz then
      return null;
    end if;
  elsif p_claim_token is not null then return null;
  end if;
  if p_next_state ->> 'status' = 'RUNNING' and (
    abs(extract(epoch from (clock_timestamp() - (p_next_state #>> '{claim,claimed_at}')::timestamptz))) > 60
    or clock_timestamp() >= (p_next_state #>> '{claim,lease_expires_at}')::timestamptz) then
    raise exception 'NEGATIVE_DISCLOSURE_CLAIM_TIME_INVALID' using errcode = '22023';
  end if;
  update public.storyline_negative_disclosure_jobs
    set version = (p_next_state ->> 'version')::bigint, state = p_next_state,
      last_transition_claim_token = p_claim_token
    where negative_disclosure_job_id = p_job_id returning * into saved;
  return saved.state;
end;
$$;

revoke all on public.storyline_negative_disclosure_jobs from public, anon, authenticated;
grant select, insert, update on public.storyline_negative_disclosure_jobs to service_role;
revoke all on function public.storyline_negative_disclosure_state_valid(jsonb) from public, anon, authenticated;
revoke all on function public.storyline_negative_disclosure_job_guard() from public, anon, authenticated;
revoke all on function public.storyline_save_negative_disclosure_job(text,bigint,jsonb,text) from public, anon, authenticated;
grant execute on function public.storyline_negative_disclosure_state_valid(jsonb) to service_role;
grant execute on function public.storyline_negative_disclosure_job_guard() to service_role;
grant execute on function public.storyline_save_negative_disclosure_job(text,bigint,jsonb,text) to service_role;
