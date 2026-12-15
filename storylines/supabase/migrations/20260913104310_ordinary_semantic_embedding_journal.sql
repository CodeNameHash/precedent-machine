create table public.storyline_semantic_embedding_authorities (
  authority_id text primary key check (authority_id ~ '^semantic-embedding-authority:[a-f0-9]{64}$'),
  authority jsonb not null check (jsonb_typeof(authority) = 'object'),
  request_count bigint not null default 0 check (request_count >= 0),
  input_count bigint not null default 0 check (input_count >= 0),
  input_bytes bigint not null default 0 check (input_bytes >= 0)
);
create table public.storyline_semantic_embedding_reservations (
  reservation_id text primary key check (reservation_id ~ '^semantic-embedding-reservation:[a-f0-9]{64}$'),
  authority_id text not null references public.storyline_semantic_embedding_authorities(authority_id),
  request_digest text not null check (request_digest ~ '^[a-f0-9]{64}$'),
  input_count bigint not null check (input_count > 0),
  input_bytes bigint not null check (input_bytes > 0),
  state text not null default 'RESERVED' check (state in ('RESERVED','COMPLETED','FAILED')),
  reserved_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  detail jsonb,
  check ((state = 'RESERVED' and finished_at is null and detail is null)
    or (state <> 'RESERVED' and finished_at is not null and jsonb_typeof(detail) = 'object'))
);
create index storyline_semantic_embedding_reservations_authority
  on public.storyline_semantic_embedding_reservations(authority_id, state);
alter table public.storyline_semantic_embedding_authorities enable row level security;
alter table public.storyline_semantic_embedding_reservations enable row level security;
revoke all on table public.storyline_semantic_embedding_authorities,
  public.storyline_semantic_embedding_reservations from public, anon, authenticated;
grant select, insert, update on table public.storyline_semantic_embedding_authorities,
  public.storyline_semantic_embedding_reservations to service_role;

create function public.storyline_reserve_semantic_embedding(
  p_authority jsonb, p_reservation_id text, p_request_digest text,
  p_input_count bigint, p_input_bytes bigint
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare saved public.storyline_semantic_embedding_authorities%rowtype;
  aid text := p_authority ->> 'authority_id';
  max_requests bigint; max_inputs bigint; max_bytes bigint;
begin
  if (jsonb_typeof(p_authority) = 'object'
    and octet_length(p_authority::text) <= 65536
    and p_authority ->> 'schema' = 'storylines-semantic-embedding-authority/1.0.0'
    and aid ~ '^semantic-embedding-authority:[a-f0-9]{64}$'
    and p_authority ->> 'purpose' in ('INDEX_BUILD','QUERY_ENCODING')
    and p_authority ->> 'max_requests' ~ '^[1-9][0-9]{0,15}$'
    and p_authority ->> 'max_inputs' ~ '^[1-9][0-9]{0,15}$'
    and p_authority ->> 'max_input_bytes' ~ '^[1-9][0-9]{0,15}$'
    and p_reservation_id ~ '^semantic-embedding-reservation:[a-f0-9]{64}$'
    and p_request_digest ~ '^[a-f0-9]{64}$'
    and p_input_count between 1 and 9007199254740991
    and p_input_bytes between 1 and 9007199254740991) is not true then
    raise exception 'SEMANTIC_JOURNAL_INPUT_INVALID';
  end if;
  max_requests := (p_authority ->> 'max_requests')::bigint;
  max_inputs := (p_authority ->> 'max_inputs')::bigint;
  max_bytes := (p_authority ->> 'max_input_bytes')::bigint;
  if greatest(max_requests,max_inputs,max_bytes) > 9007199254740991
    or (p_authority ->> 'expires_at') is null then
    raise exception 'SEMANTIC_JOURNAL_INPUT_INVALID';
  end if;
  insert into public.storyline_semantic_embedding_authorities(authority_id,authority)
    values(aid,p_authority) on conflict (authority_id) do nothing;
  select * into strict saved from public.storyline_semantic_embedding_authorities
    where authority_id = aid for update;
  if saved.authority is distinct from p_authority then
    raise exception 'SEMANTIC_JOURNAL_AUTHORITY_INVALID';
  end if;
  if (p_authority ->> 'expires_at')::timestamptz <= clock_timestamp() then
    raise exception 'SEMANTIC_JOURNAL_AUTHORITY_REQUIRED';
  end if;
  if saved.request_count + 1 > max_requests
    or saved.input_count + p_input_count > max_inputs
    or saved.input_bytes + p_input_bytes > max_bytes then
    raise exception 'SEMANTIC_JOURNAL_BUDGET_EXHAUSTED';
  end if;
  insert into public.storyline_semantic_embedding_reservations
    (reservation_id,authority_id,request_digest,input_count,input_bytes)
    values(p_reservation_id,aid,p_request_digest,p_input_count,p_input_bytes);
  update public.storyline_semantic_embedding_authorities
    set request_count = request_count + 1,
      input_count = input_count + p_input_count, input_bytes = input_bytes + p_input_bytes
    where authority_id = aid;
  return jsonb_build_object('reservation_id',p_reservation_id);
end $$;

create function public.storyline_finish_semantic_embedding(
  p_authority_id text, p_reservation_id text, p_state text, p_detail jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare saved public.storyline_semantic_embedding_reservations%rowtype;
begin
  if (p_state in ('COMPLETED','FAILED') and jsonb_typeof(p_detail) = 'object'
    and octet_length(p_detail::text) <= 65536) is not true then
    raise exception 'SEMANTIC_JOURNAL_INPUT_INVALID';
  end if;
  select * into saved from public.storyline_semantic_embedding_reservations
    where reservation_id = p_reservation_id and authority_id = p_authority_id for update;
  if not found then raise exception 'SEMANTIC_JOURNAL_RESERVATION_INVALID'; end if;
  if saved.state <> 'RESERVED' then
    if saved.state = p_state and saved.detail = p_detail then return '{}'::jsonb; end if;
    raise exception 'SEMANTIC_JOURNAL_RESERVATION_INVALID';
  end if;
  update public.storyline_semantic_embedding_reservations
    set state = p_state, detail = p_detail, finished_at = clock_timestamp()
    where reservation_id = p_reservation_id;
  return '{}'::jsonb;
end $$;

create function public.storyline_inspect_semantic_embedding(p_authority_id text)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'request_count',coalesce(a.request_count,0),
    'input_count',coalesce(a.input_count,0),
    'input_bytes',coalesce(a.input_bytes,0),
    'unresolved_reservation_ids',coalesce((select jsonb_agg(r.reservation_id order by r.reservation_id)
      from public.storyline_semantic_embedding_reservations r
      where r.authority_id = p_authority_id and r.state = 'RESERVED'),'[]'::jsonb))
  from (values (p_authority_id)) requested(id)
    left join public.storyline_semantic_embedding_authorities a on a.authority_id = requested.id;
$$;
revoke execute on function public.storyline_reserve_semantic_embedding(jsonb,text,text,bigint,bigint),
  public.storyline_finish_semantic_embedding(text,text,text,jsonb),
  public.storyline_inspect_semantic_embedding(text) from public, anon, authenticated;
grant execute on function public.storyline_reserve_semantic_embedding(jsonb,text,text,bigint,bigint),
  public.storyline_finish_semantic_embedding(text,text,text,jsonb),
  public.storyline_inspect_semantic_embedding(text) to service_role;
