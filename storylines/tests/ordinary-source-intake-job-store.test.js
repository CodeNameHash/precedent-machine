'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { createClient } = require('@supabase/supabase-js');

const { createSupabaseOrdinarySourceIntakeJobStore }
  = require('../lib/server/ordinary-source-intake-job-store');
const { createOrdinarySourceIntakeRequest }
  = require('../lib/storylines/ordinary-source-intake-request');
const { createOrdinarySourceIntakeJob }
  = require('../lib/storylines/ordinary-source-intake-job');
const { PREVIEW_PROJECT_REF } = require('../lib/server/ordinary-analysis-job-store');

const migrations = ['20260906071647_ordinary_analysis_jobs.sql',
  '20260906103108_shared_source_registry.sql', '20260906111207_ordinary_source_intakes.sql'];
const host = 'source-test-host';
const token = '22222222-2222-4222-8222-222222222222';
const env = {
  STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
  STORYLINES_ANALYSIS_JOB_SUPABASE_URL: `https://${PREVIEW_PROJECT_REF}.supabase.co`,
  STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'preview-service-secret'
};
const binding = {
  transaction_input: { target_identity: '1000000000', transaction_anchor: {
    issuer_cik: '1000000000', accession_number: '1000000000-26-000001',
    document_role: 'MERGER_PROXY_DEFINITIVE' }, announced_transaction_ordinal: 0 },
  source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
  source_policy: { policy_id: 'synthetic-source', version: '1.0.0', digest: 'a'.repeat(64) },
  execution_policy: { policy_id: 'synthetic-execution', version: '1.0.0', digest: 'b'.repeat(64) }
};

function request(index = 1) {
  return createOrdinarySourceIntakeRequest({ request: {
    source_selection_key: 'synthetic-proxy',
    source_url: 'https://www.sec.gov/Archives/edgar/data/1000000000/100000000026000001/source.htm',
    request_nonce: `${index.toString(16).padStart(8, '0')}-1111-4111-8111-111111111111`
  }, catalogue: { resolve: () => structuredClone(binding) } });
}

function queued(index = 1, createdAt = '2026-09-06T12:00:00.000Z') {
  return createOrdinarySourceIntakeJob({ intake_request: request(index), host_id: host,
    clock: () => createdAt });
}

function pgliteClient(db, intercept = {}) {
  const fields = `ordinary_source_intake_id,intake_request,host_id,status,version,
    created_at,updated_at,claim,outcome,analysis_job_id`;
  function rows(filters, order, maximum) {
    return db.query(`select ${fields} from public.storyline_source_intakes
      where ($1::text is null or ordinary_source_intake_id=$1)
        and ($2::text is null or host_id=$2) and ($3::text is null or status=$3)
        and ($4::text is null or ordinary_source_intake_id>$4)
      order by ordinary_source_intake_id asc limit $5`, [filters.ordinary_source_intake_id || null,
      filters.host_id || null, filters.status || null, filters.after || null, maximum || 1000]);
  }
  const client = {
    async rpc(name, args) {
      const calls = {
        source_intake_ensure: ['select public.source_intake_ensure($1::jsonb,$2,$3::timestamptz) as value',
          [JSON.stringify(args.p_intake_request), args.p_host_id, args.p_created_at]],
        source_intake_reserve_next: [`select public.source_intake_reserve_next(
          $1,$2,$3::uuid,$4::timestamptz,$5::timestamptz) as value`,
        [args.p_host_id, args.p_worker_id, args.p_claim_token, args.p_claimed_at, args.p_lease_expires_at]],
        source_intake_finish: [`select public.source_intake_finish(
          $1,$2::uuid,$3,$4,$5::jsonb,$6,$7::timestamptz) as value`,
        [args.p_intake_id, args.p_claim_token, args.p_expected_version, args.p_status,
          args.p_outcome === null ? null : JSON.stringify(args.p_outcome),
          args.p_analysis_job_id, args.p_updated_at]]
      };
      try {
        const call = calls[name];
        if (!call) throw new Error('UNKNOWN_RPC');
        const data = (await db.query(call[0], call[1])).rows[0].value;
        if (intercept[name]) return intercept[name]({ data, error: null });
        return { data, error: null };
      } catch (error) { return { data: null, error }; }
    },
    from(table) {
      assert.equal(table, 'storyline_source_intakes');
      const filters = {};
      return {
        select(selected) { assert.equal(selected.replace(/\s/g, ''), fields.replace(/\s/g, '')); return this; },
        eq(key, value) { filters[key] = value; return this; },
        contains(key, value) { assert.equal(key, 'claim'); filters.claim = value; return this; },
        gt(key, value) { assert.equal(key, 'ordinary_source_intake_id'); filters.after = value; return this; },
        order(key, options) { assert.deepEqual([key, options],
          ['ordinary_source_intake_id', { ascending: true }]); return this; },
        async limit(maximum) {
          const result = await rows(filters, null, maximum);
          return { data: result.rows.filter(row => !filters.claim || Object.entries(filters.claim)
            .every(([key, value]) => row.claim?.[key] === value)), error: null };
        },
        async maybeSingle() {
          const result = await rows(filters);
          const matches = result.rows.filter(row => !filters.claim || Object.entries(filters.claim)
            .every(([key, value]) => row.claim?.[key] === value));
          return matches.length > 1 ? { data: null, error: new Error('MULTIPLE_ROWS') }
            : { data: matches[0] || null, error: null };
        }
      };
    }
  };
  return client;
}

async function database(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  for (const name of migrations) await db.exec(fs.readFileSync(path.join(__dirname, '..',
    'supabase', 'migrations', name), 'utf8'));
  await db.exec('set role service_role');
  return db;
}

function storeWith(client, selectedEnv = env) {
  const calls = [];
  const store = createSupabaseOrdinarySourceIntakeJobStore({ env: selectedEnv,
    clientFactory(url, key, options) {
      calls.push({ url, key, options });
      return client;
    } });
  return { store, calls };
}

function tableRow(job) {
  const value = structuredClone(job);
  delete value.schema;
  if (!Object.hasOwn(value, 'analysis_job_id')) value.analysis_job_id = null;
  return value;
}

function offlineListClient(rows) {
  const calls = [];
  return { calls, client: {
    rpc() { assert.fail('listing must not call an RPC'); },
    from(table) {
      calls.push(['from', table]);
      const filters = {};
      return {
        select(fields) { calls.push(['select', fields]); return this; },
        eq(key, value) { calls.push(['eq', key, value]); filters[key] = value; return this; },
        gt(key, value) { calls.push(['gt', key, value]); filters.after = value; return this; },
        order(key, options) { calls.push(['order', key, options]); return this; },
        async limit(limit) {
          calls.push(['limit', limit]);
          const selected = typeof rows === 'function' ? rows() : rows;
          return { data: selected.filter(row => (!filters.host_id || row.host_id === filters.host_id)
            && (!filters.status || row.status === filters.status)
            && (!filters.after || row.ordinary_source_intake_id > filters.after)).slice(0, limit), error: null };
        }
      };
    }
  } };
}

test('store creates one private Preview client and rejects unsafe configuration', () => {
  const { calls } = storeWith({ rpc() {}, from() {} });
  assert.deepEqual(calls, [{ url: env.STORYLINES_ANALYSIS_JOB_SUPABASE_URL,
    key: env.STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY,
    options: { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } } }]);
  assert.throws(() => createSupabaseOrdinarySourceIntakeJobStore({ env: {}, clientFactory() {} }),
    /ORDINARY_ANALYSIS_JOB_STORE_CREDENTIALS_REQUIRED|PREVIEW_REQUIRED/);
  assert.throws(() => createSupabaseOrdinarySourceIntakeJobStore({ env, clientFactory: null }),
    /ORDINARY_SOURCE_INTAKE_JOB_STORE_CONFIG_INVALID/);
});

test('real SQL supports ensure, reserve, read, find, finish and bounded host listing', async t => {
  const db = await database(t);
  const now = new Date((await db.query('select date_trunc(\'milliseconds\',clock_timestamp()) value')).rows[0].value);
  const first = queued(1, new Date(now.getTime() - 1000).toISOString());
  const second = queued(2, now.toISOString());
  const { store } = storeWith(pgliteClient(db));
  assert.deepEqual(await store.ensureJob(first), first);
  assert.deepEqual(await store.ensureJob(second), second);
  const laterRetry = createOrdinarySourceIntakeJob({ intake_request: first.intake_request,
    host_id: host, clock: () => new Date(now.getTime() + 1000).toISOString() });
  assert.deepEqual(await store.ensureJob(laterRetry), first);
  assert.deepEqual(await store.readJob(first.ordinary_source_intake_id), first);
  const claim = { host_id: host, worker_id: 'source-worker', claim_token: token,
    claimed_at: now.toISOString(), lease_expires_at: new Date(now.getTime() + 600_000).toISOString() };
  const reserved = await store.reserveNext(claim);
  assert.equal(reserved.status, 'FETCH_RESERVED');
  assert.deepEqual(await store.findByClaimToken({ host_id: host, worker_id: 'source-worker',
    claim_token: token }), reserved);
  const page = await store.listHostIntakes({ host_id: host, status: 'QUEUED', limit: 1 });
  assert.deepEqual(page, { intakes: [second], next_after_intake_id: null });
  const finished = await store.finish({ ordinary_source_intake_id: first.ordinary_source_intake_id,
    claim_token: token, expected_version: 1, status: 'FAILED',
    outcome: { code: 'ORDINARY_SOURCE_INTAKE_PREPARATION_FAILED' }, analysis_job_id: null,
    updated_at: new Date(now.getTime() + 1000).toISOString() });
  assert.equal(finished.status, 'FAILED');
  assert.equal(finished.version, 2);
  assert.deepEqual(await store.readJob(first.ordinary_source_intake_id), finished);
});

test('ensure and finish recover exact persisted state after a lost reply without a second mutation', async t => {
  const db = await database(t);
  const now = new Date((await db.query('select date_trunc(\'milliseconds\',clock_timestamp()) value')).rows[0].value);
  let ensureCalls = 0;
  let finishCalls = 0;
  const client = pgliteClient(db, {
    source_intake_ensure() { ensureCalls += 1; throw new Error('lost ensure reply'); },
    source_intake_finish() { finishCalls += 1; throw new Error('lost finish reply'); }
  });
  const { store } = storeWith(client);
  const initial = queued(1, new Date(now.getTime() - 1000).toISOString());
  assert.deepEqual(await store.ensureJob(initial), initial);
  const claim = { host_id: host, worker_id: 'source-worker', claim_token: token,
    claimed_at: now.toISOString(), lease_expires_at: new Date(now.getTime() + 600_000).toISOString() };
  const reserved = await store.reserveNext(claim);
  const input = { ordinary_source_intake_id: initial.ordinary_source_intake_id,
    claim_token: token, expected_version: 1, status: 'SOURCE_UNSUPPORTED',
    outcome: { code: 'ORDINARY_SOURCE_INTAKE_SOURCE_UNSUPPORTED' }, analysis_job_id: null,
    updated_at: new Date(now.getTime() + 1000).toISOString() };
  const finished = await store.finish(input);
  assert.equal(finished.status, input.status);
  assert.equal(finished.version, 2);
  assert.equal(ensureCalls, 1);
  assert.equal(finishCalls, 1);
  assert.equal((await db.query('select version from public.storyline_source_intakes')).rows[0].version, 2);
  assert.equal(reserved.version, 1);
});

test('a lost reserve reply is uncertain and never triggers a readback or second RPC', async t => {
  const db = await database(t);
  const now = new Date((await db.query('select date_trunc(\'milliseconds\',clock_timestamp()) value')).rows[0].value);
  let rpcCalls = 0;
  let reads = 0;
  const base = pgliteClient(db, { source_intake_reserve_next() {
    throw new Error('lost reserve reply');
  } });
  const client = { ...base, async rpc(...args) { rpcCalls += 1; return base.rpc(...args); },
    from() { reads += 1; return base.from(...arguments); } };
  const { store } = storeWith(client);
  await store.ensureJob(queued(1, new Date(now.getTime() - 1000).toISOString()));
  rpcCalls = 0;
  reads = 0;
  await assert.rejects(store.reserveNext({ host_id: host, worker_id: 'source-worker', claim_token: token,
    claimed_at: now.toISOString(), lease_expires_at: new Date(now.getTime() + 600_000).toISOString() }),
  /ORDINARY_SOURCE_INTAKE_JOB_STORE_RESERVE_UNCERTAIN/);
  assert.equal(rpcCalls, 1);
  assert.equal(reads, 0);
});

test('closed inputs fail before access and malformed database responses fail closed', async () => {
  let accesses = 0;
  const malformed = { rpc: async () => { accesses += 1; return { data: { status: 'QUEUED' }, error: null }; },
    from() { accesses += 1; return { select() { return this; }, eq() { return this; },
      contains() { return this; }, gt() { return this; }, order() { return this; },
      limit: async () => ({ data: [], error: null }), maybeSingle: async () => ({ data: null, error: null }) }; } };
  const { store } = storeWith(malformed);
  await assert.rejects(store.ensureJob({}), /ORDINARY_SOURCE_INTAKE_JOB_/);
  await assert.rejects(store.readJob('bad'), /ORDINARY_SOURCE_INTAKE_JOB_STORE_READ_INPUT_INVALID/);
  await assert.rejects(store.reserveNext({}), /ORDINARY_SOURCE_INTAKE_JOB_STORE_RESERVE_INPUT_INVALID/);
  await assert.rejects(store.finish({}), /ORDINARY_SOURCE_INTAKE_JOB_STORE_FINISH_INPUT_INVALID/);
  await assert.rejects(store.findByClaimToken({}), /ORDINARY_SOURCE_INTAKE_JOB_STORE_FIND_CLAIM_INPUT_INVALID/);
  await assert.rejects(store.listHostIntakes({}), /ORDINARY_SOURCE_INTAKE_JOB_STORE_LIST_HOST_INPUT_INVALID/);
  assert.equal(accesses, 0);
  await assert.rejects(store.ensureJob(queued()), /ORDINARY_SOURCE_INTAKE_JOB_STORE_ENSURE_RESULT_INVALID/);
});

test('host listing uses a fixed lookahead query and does not skip the boundary row', async () => {
  const jobs = Array.from({ length: 51 }, (_, index) => queued(index + 1))
    .sort((left, right) => left.ordinary_source_intake_id.localeCompare(right.ordinary_source_intake_id));
  const { client, calls } = offlineListClient(jobs.map(tableRow));
  const { store } = storeWith(client);
  const first = await store.listHostIntakes({ host_id: host, status: 'QUEUED', limit: 50 });
  assert.deepEqual(first, { intakes: jobs.slice(0, 50),
    next_after_intake_id: jobs[49].ordinary_source_intake_id });
  const second = await store.listHostIntakes({ host_id: host, status: 'QUEUED', limit: 50,
    after_intake_id: first.next_after_intake_id });
  assert.deepEqual(second, { intakes: jobs.slice(50), next_after_intake_id: null });
  assert.deepEqual(calls.slice(-7).map(call => call[0]),
    ['from', 'select', 'eq', 'eq', 'gt', 'order', 'limit']);
  assert.deepEqual(calls.filter(call => call[0] === 'limit').map(call => call[1]), [51, 51]);
});

test('host listing rejects foreign, malformed, unordered and hidden lookahead rows', async () => {
  const jobs = [queued(1), queued(2)].sort((left, right) =>
    left.ordinary_source_intake_id.localeCompare(right.ordinary_source_intake_id));
  const rows = jobs.map(tableRow);
  const cases = [null, {}, [null], [{ ...rows[0], extra: true }],
    [{ ...rows[0], host_id: 'other-host' }], [{ ...rows[0], status: 'FETCH_RESERVED' }],
    [rows[0], rows[0]], [rows[1], rows[0]], [rows[0], rows[1], rows[0]],
    [{ ...rows[0], intake_request: { ...rows[0].intake_request,
      public: { ...rows[0].intake_request.public,
        request_nonce: '99999999-9999-4999-8999-999999999999' } } }]];
  for (const value of cases) {
    const selected = Array.isArray(value) ? value : value;
    const client = { rpc() {}, from() { return { select() { return this; }, eq() { return this; },
      order() { return this; }, async limit() { return { data: selected, error: null }; } }; } };
    const { store } = storeWith(client);
    await assert.rejects(store.listHostIntakes({ host_id: host, status: 'QUEUED', limit: 1 }),
      /ORDINARY_SOURCE_INTAKE_JOB_STORE_LIST_HOST_RESULT_INVALID/);
  }
});

test('read and claim lookup reject rows outside the exact requested binding', async () => {
  const foreign = tableRow(queued(2));
  const client = { rpc() {}, from() { return { select() { return this; }, eq() { return this; },
    contains() { return this; }, maybeSingle: async () => ({ data: foreign, error: null }) }; } };
  const { store } = storeWith(client);
  await assert.rejects(store.readJob(queued(1).ordinary_source_intake_id),
    /ORDINARY_SOURCE_INTAKE_JOB_STORE_READ_RESULT_INVALID/);
  await assert.rejects(store.findByClaimToken({ host_id: host, worker_id: 'source-worker',
    claim_token: token }), /ORDINARY_SOURCE_INTAKE_JOB_STORE_FIND_CLAIM_RESULT_INVALID/);
});

test('finish readback cannot convert another claim owner result into success', async () => {
  const initial = queued();
  const other = '33333333-3333-4333-8333-333333333333';
  const saved = { ...structuredClone(initial), status: 'FAILED', version: 2,
    updated_at: '2026-09-06T12:00:02.000Z', claim: { claim_token: other,
      worker_id: 'other-worker', host_id: host, claimed_at: '2026-09-06T12:00:01.000Z',
      lease_expires_at: '2026-09-06T12:10:01.000Z' },
    outcome: { code: 'ORDINARY_SOURCE_INTAKE_PREPARATION_FAILED' } };
  const client = { rpc: async () => ({ data: null, error: new Error('claim rejected') }),
    from() { return { select() { return this; }, eq() { return this; },
      maybeSingle: async () => ({ data: tableRow(saved), error: null }) }; } };
  const { store } = storeWith(client);
  await assert.rejects(store.finish({ ordinary_source_intake_id: initial.ordinary_source_intake_id,
    claim_token: token, expected_version: 1, status: 'FAILED', outcome: saved.outcome,
    analysis_job_id: null, updated_at: saved.updated_at }),
  /ORDINARY_SOURCE_INTAKE_JOB_STORE_FINISH/);
});

test('normal installed Supabase response envelopes are accepted without weakening row checks', async () => {
  const initial = queued();
  const row = tableRow(initial);
  const requests = [];
  const actual = createSupabaseOrdinarySourceIntakeJobStore({ env,
    clientFactory(url, key, options) {
      return createClient(url, key, { ...options, global: { fetch: async requestValue => {
        requests.push(String(requestValue));
        return new Response(JSON.stringify(row), { status: 200,
          headers: { 'content-type': 'application/json' } });
      } } });
    } });
  assert.deepEqual(await actual.ensureJob(initial), initial);
  assert.equal(requests.length, 1);
  assert.match(requests[0], /\/rest\/v1\/rpc\/source_intake_ensure$/);
});

test('successful ensure and finish replies reject a different valid intake', async () => {
  const initial = queued(1);
  const foreignInitial = queued(2);
  const noRead = () => ({ select() { return this; }, eq() { return this; },
    maybeSingle: async () => ({ data: null, error: null }) });
  let response = tableRow(foreignInitial);
  const client = { rpc: async () => ({ data: response, error: null }), from: noRead };
  const { store } = storeWith(client);
  await assert.rejects(store.ensureJob(initial),
    /ORDINARY_SOURCE_INTAKE_JOB_STORE_ENSURE_RESULT_INVALID/);

  const claim = { claim_token: token, worker_id: 'source-worker', host_id: host,
    claimed_at: '2026-09-06T12:00:01.000Z', lease_expires_at: '2026-09-06T12:10:01.000Z' };
  response = tableRow({ ...structuredClone(foreignInitial), status: 'FAILED', version: 2,
    updated_at: '2026-09-06T12:00:02.000Z', claim,
    outcome: { code: 'ORDINARY_SOURCE_INTAKE_PREPARATION_FAILED' } });
  await assert.rejects(store.finish({ ordinary_source_intake_id: initial.ordinary_source_intake_id,
    claim_token: token, expected_version: 1, status: 'FAILED',
    outcome: { code: 'ORDINARY_SOURCE_INTAKE_PREPARATION_FAILED' }, analysis_job_id: null,
    updated_at: '2026-09-06T12:00:02.000Z' }),
  /ORDINARY_SOURCE_INTAKE_JOB_STORE_FINISH_RESULT_INVALID/);
});

test('ensure accepts the immutable original creation time on an exact later retry', async () => {
  const original = queued(1, '2026-09-06T12:00:00.000Z');
  const retry = createOrdinarySourceIntakeJob({ intake_request: original.intake_request,
    host_id: host, clock: () => '2026-09-06T12:00:05.000Z' });
  for (const response of [
    { data: tableRow(original), error: null },
    { data: null, error: new Error('lost reply') }
  ]) {
    const client = { rpc: async () => response,
      from() { return { select() { return this; }, eq() { return this; },
        maybeSingle: async () => ({ data: tableRow(original), error: null }) }; } };
    assert.deepEqual(await storeWith(client).store.ensureJob(retry), original);
  }
});
