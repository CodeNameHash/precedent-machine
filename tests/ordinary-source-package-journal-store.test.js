'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { createClient } = require('@supabase/supabase-js');
const { createSharedSourceCore, MemoryStore }
  = require('@precedent-machine/shared-source-core');
const { createOrdinarySourceIntakeRequest }
  = require('../lib/storylines/ordinary-source-intake-request');
const { createOrdinarySourcePackageJournal }
  = require('../lib/storylines/ordinary-source-package-journal');
const { createSharedSourceRecordCodec }
  = require('../lib/storylines/shared-source-record-codec');
const { createSupabaseOrdinarySourcePackageJournalStore }
  = require('../lib/server/ordinary-source-package-journal-store');

const URL = 'https://www.sec.gov/Archives/edgar/data/2040807/000119312525254790/metsera-20251029.htm';
const REQUESTED_AT = '2026-09-06T10:00:00.000Z';
const CLAIM_TOKEN = '22222222-2222-4222-8222-222222222222';
const ENV = {
  STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
  STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
  STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'private-test-key'
};
const BINDING = {
  transaction_input: { target_identity: '0002040807', transaction_anchor: {
    issuer_cik: '0002040807', accession_number: '0001193125-25-210030',
    document_role: 'MERGER_AGREEMENT' }, announced_transaction_ordinal: 0 },
  source_role: 'MERGER_PROXY_DEFINITIVE',
  expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
  source_policy: { policy_id: 'metsera-source', version: '1.0.0', digest: 'a'.repeat(64) },
  execution_policy: { policy_id: 'disclosure-2.1', version: '2.1.0', digest: 'b'.repeat(64) }
};

function intakeRequest() {
  return createOrdinarySourceIntakeRequest({ request: {
    source_selection_key: 'metsera-proxy', source_url: URL,
    request_nonce: '11111111-1111-4111-8111-111111111111'
  }, catalogue: { resolve: () => structuredClone(BINDING) } });
}

function emptyClient() {
  return { rpc() {}, from() {} };
}

function response(data, error = null, status = error ? 400 : 200) {
  return { success: error === null, error, data, count: null, status,
    statusText: error ? 'Bad Request' : 'OK' };
}

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

class RegistryStore extends MemoryStore {
  constructor() {
    super();
    this.documentsById = new Map();
  }
  async writeBatch(batch) {
    await super.writeBatch(batch);
    for (const document of batch.documents || []) {
      if (!this.documentsById.has(document.document_id)) {
        this.documentsById.set(document.document_id, structuredClone(document));
      }
    }
  }
  async getDocument(id) { return this.documentsById.get(id) || null; }
  async getAdmission(id) { return this.admissions.get(id) || null; }
}

async function packageFixture(requestedAt = REQUESTED_AT) {
  const request = intakeRequest();
  const rows = new Map();
  const bodies = new Map();
  const registry = new RegistryStore();
  const journal = createOrdinarySourcePackageJournal({ core_store: registry,
    journal_store: {
      async get(id) { return rows.has(id) ? structuredClone(rows.get(id)) : null; },
      async putIfAbsent(id, record) { if (!rows.has(id)) rows.set(id, structuredClone(record)); },
      async compareAndSwap(id, version, record) {
        if (rows.get(id)?.version !== version) throw new Error('stale');
        rows.set(id, structuredClone(record));
      }
    },
    body_storage: {
      async put({ key, bytes }) {
        bodies.set(key, Buffer.from(bytes));
        return { key, sha256: sha256(bytes), byte_length: bytes.length };
      },
      async read({ key }) { return Buffer.from(bodies.get(key)); }
    },
    intake_request: request, requested_at: requestedAt });
  const core = createSharedSourceCore({ store: journal.store,
    lookup: async () => [{ address: '8.8.8.8', family: 4 }],
    transport: async () => new Response('<html><body>Saved source</body></html>', {
      status: 200, headers: { 'content-type': 'text/html' }
    }),
    clock: () => new Date('2026-09-06T10:01:00.000Z') });
  const transactionId = await core.registerTransaction(BINDING.transaction_input);
  const admissionSetId = await core.admitDealSources({ transaction_id: transactionId,
    sources: [{ sec_url: URL, source_role: BINDING.source_role }] });
  const saved = structuredClone([...rows.values()][0]);
  await journal.confirmCoreResult({ admission_set_id: admissionSetId });
  return { request, record: saved, confirmed: structuredClone([...rows.values()][0]),
    transaction: await registry.getTransaction(transactionId) };
}

function boundaryClient({ row = null, readResult, rpcResult } = {}) {
  const calls = [];
  let savedRow = structuredClone(row);
  return { calls,
    from(table) {
      const call = { kind: 'read', table, select: null, filters: [] };
      calls.push(call);
      const query = {
        select(fields) { call.select = fields; return query; },
        eq(field, value) { call.filters.push([field, value]); return query; },
        async maybeSingle() {
          if (readResult) return typeof readResult === 'function'
            ? readResult({ row: structuredClone(savedRow), call }) : readResult;
          return response(structuredClone(savedRow));
        }
      };
      return query;
    },
    async rpc(name, args) {
      calls.push({ kind: 'rpc', name, args: structuredClone(args) });
      if (rpcResult) return typeof rpcResult === 'function'
        ? rpcResult({ name, args, setRow(value) { savedRow = structuredClone(value); } })
        : rpcResult;
      savedRow = { ordinary_source_package_journal_id: args.p_journal_id,
        ordinary_source_intake_id: args.p_record.intake_request.ordinary_source_intake_id,
        record: structuredClone(args.p_record) };
      return response(structuredClone(args.p_record));
    }
  };
}

function resignedRecord(value) {
  const codec = createSharedSourceRecordCodec();
  const record = structuredClone(value);
  const digest = item => sha256(Buffer.from(codec.canonicalJson(item), 'utf8'));
  record.package_digest = digest({ transaction_id: record.transaction_id,
    admission_set_id: record.admission_set_id, document_ids: record.document_ids,
    objects: record.objects, registry_batch: record.registry_batch });
  const { record_sha256: omitted, ...body } = record;
  record.record_sha256 = digest(body);
  return record;
}

function storeWith(client, request, requestedAt = REQUESTED_AT) {
  return createSupabaseOrdinarySourcePackageJournalStore({ env: ENV,
    intake_request: request, requested_at: requestedAt, claim_token: CLAIM_TOKEN,
    clientFactory: () => client });
}

async function database(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  for (const name of [
    '20260906071647_ordinary_analysis_jobs.sql',
    '20260906103108_shared_source_registry.sql',
    '20260906111207_ordinary_source_intakes.sql'
  ]) {
    await db.exec(fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', name), 'utf8'));
  }
  await db.exec('set role service_role');
  return db;
}

function pgliteClient(db) {
  const client = { errors: [],
    from(table) {
      if (table !== 'storyline_source_intake_packages') throw new Error('unexpected table');
      const state = { fields: null, filters: [] };
      const query = {
        select(fields) { state.fields = fields; return query; },
        eq(field, value) { state.filters.push([field, value]); return query; },
        async maybeSingle() {
          try {
            assert.equal(state.fields,
              'ordinary_source_package_journal_id,ordinary_source_intake_id,record');
            assert.deepEqual(state.filters.map(([field]) => field),
              ['ordinary_source_package_journal_id']);
            const rows = (await db.query(`select ${state.fields}
              from public.storyline_source_intake_packages
              where ordinary_source_package_journal_id = $1 limit 2`,
            [state.filters[0][1]])).rows;
            if (rows.length > 1) throw new Error('multiple rows');
            return response(rows[0] || null);
          } catch (error) { return response(null, { message: error.message }); }
        }
      };
      return query;
    },
    async rpc(name, args) {
      try {
        let sql;
        let values;
        if (name === 'source_intake_package_save') {
          sql = 'select public.source_intake_package_save($1,$2::uuid,$3::jsonb) as value';
          values = [args.p_journal_id, args.p_claim_token, JSON.stringify(args.p_record)];
        } else if (name === 'source_intake_package_confirm') {
          sql = 'select public.source_intake_package_confirm($1,$2::uuid,$3,$4::jsonb) as value';
          values = [args.p_journal_id, args.p_claim_token, args.p_expected_version,
            JSON.stringify(args.p_record)];
        } else throw new Error('unexpected RPC');
        return response((await db.query(sql, values)).rows[0].value);
      } catch (error) {
        client.errors.push(error.message);
        return response(null, { message: error.message });
      }
    }
  };
  return client;
}

test('factory validates the exact preview binding before constructing the three-method store', () => {
  const request = intakeRequest();
  const calls = [];
  const store = createSupabaseOrdinarySourcePackageJournalStore({ env: ENV,
    intake_request: request, requested_at: REQUESTED_AT, claim_token: CLAIM_TOKEN,
    clientFactory(url, key, options) {
      calls.push({ url, key, options });
      return emptyClient();
    } });
  assert.deepEqual(Reflect.ownKeys(store), ['get', 'putIfAbsent', 'compareAndSwap']);
  assert.deepEqual(calls, [{ url: ENV.STORYLINES_ANALYSIS_JOB_SUPABASE_URL,
    key: ENV.STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY,
    options: { auth: { persistSession: false, autoRefreshToken: false,
      detectSessionInUrl: false } } }]);
  for (const options of [
    { requested_at: 'not-a-time' },
    { claim_token: 'not-a-token' },
    { intake_request: { ...request, extra: true } }
  ]) {
    let clientCalls = 0;
    assert.throws(() => createSupabaseOrdinarySourcePackageJournalStore({ env: ENV,
      intake_request: request, requested_at: REQUESTED_AT, claim_token: CLAIM_TOKEN,
      clientFactory() { clientCalls += 1; return emptyClient(); }, ...options }),
    /ORDINARY_SOURCE_PACKAGE_JOURNAL_STORE_CONFIG_INVALID/);
    assert.equal(clientCalls, 0);
  }
});

test('get reads only the bound journal row and returns a fully checked record', async () => {
  const fixture = await packageFixture();
  const id = fixture.record.ordinary_source_package_journal_id;
  const client = boundaryClient({ row: {
    ordinary_source_package_journal_id: id,
    ordinary_source_intake_id: fixture.request.ordinary_source_intake_id,
    record: fixture.record
  } });
  const store = storeWith(client, fixture.request);
  assert.deepEqual(await store.get(id), fixture.record);
  assert.deepEqual(client.calls, [{ kind: 'read', table: 'storyline_source_intake_packages',
    select: 'ordinary_source_package_journal_id,ordinary_source_intake_id,record',
    filters: [['ordinary_source_package_journal_id', id]] }]);
  await assert.rejects(store.get(`ordinary-source-package-journal:${'f'.repeat(64)}`),
    /ORDINARY_SOURCE_PACKAGE_JOURNAL_STORE_INPUT_INVALID/);
  assert.equal(client.calls.length, 1);
});

test('installed Supabase success envelopes are accepted for RPC and table readback', async () => {
  const fixture = await packageFixture();
  const id = fixture.record.ordinary_source_package_journal_id;
  let row = null;
  const requests = [];
  const store = createSupabaseOrdinarySourcePackageJournalStore({ env: ENV,
    intake_request: fixture.request, requested_at: REQUESTED_AT, claim_token: CLAIM_TOKEN,
    clientFactory(url, key, options) {
      return createClient(url, key, { ...options, global: { fetch: async (request, init) => {
        requests.push(String(request));
        if (String(request).includes('/rpc/source_intake_package_save')) {
          const args = JSON.parse(init.body);
          row = { ordinary_source_package_journal_id: id,
            ordinary_source_intake_id: fixture.request.ordinary_source_intake_id,
            record: args.p_record };
          return new Response(JSON.stringify(args.p_record), { status: 200,
            headers: { 'content-type': 'application/json' } });
        }
        return new Response(JSON.stringify([row]), { status: 200,
          headers: { 'content-type': 'application/json' } });
      } } });
    } });
  assert.deepEqual(await store.putIfAbsent(id, fixture.record), fixture.record);
  assert.equal(requests.length, 2);
  assert.match(requests[0], /\/rpc\/source_intake_package_save$/);
  assert.match(requests[1],
    /storyline_source_intake_packages\?select=ordinary_source_package_journal_id%2Cordinary_source_intake_id%2Crecord/);
});

test('installed status-zero transport failure uses exact saved readback', async () => {
  const fixture = await packageFixture();
  const id = fixture.record.ordinary_source_package_journal_id;
  let row = null;
  const requests = [];
  const store = createSupabaseOrdinarySourcePackageJournalStore({ env: ENV,
    intake_request: fixture.request, requested_at: REQUESTED_AT, claim_token: CLAIM_TOKEN,
    clientFactory(url, key, options) {
      return createClient(url, key, { ...options, global: { fetch: async (request, init) => {
        requests.push(String(request));
        if (String(request).includes('/rpc/source_intake_package_save')) {
          const args = JSON.parse(init.body);
          row = { ordinary_source_package_journal_id: args.p_journal_id,
            ordinary_source_intake_id: fixture.request.ordinary_source_intake_id,
            record: args.p_record };
          throw new Error('response lost after commit');
        }
        return new Response(JSON.stringify([row]), { status: 200,
          headers: { 'content-type': 'application/json' } });
      } } });
    } });
  assert.deepEqual(await store.putIfAbsent(id, fixture.record), fixture.record);
  assert.equal(requests.length, 2);
  assert.match(requests[0], /\/rpc\/source_intake_package_save$/);
  assert.match(requests[1], /storyline_source_intake_packages\?select=/);
});

test('save and confirm use only the bound claim RPCs and prove exact table readback', async () => {
  const fixture = await packageFixture();
  const id = fixture.record.ordinary_source_package_journal_id;
  const client = boundaryClient();
  const store = storeWith(client, fixture.request);
  assert.deepEqual(await store.putIfAbsent(id, fixture.record), fixture.record);
  assert.deepEqual(client.calls[0], { kind: 'rpc', name: 'source_intake_package_save',
    args: { p_journal_id: id, p_claim_token: CLAIM_TOKEN, p_record: fixture.record } });
  assert.equal(client.calls[1].kind, 'read');
  assert.deepEqual(await store.compareAndSwap(id, 0, fixture.confirmed), fixture.confirmed);
  assert.deepEqual(client.calls[2], { kind: 'rpc', name: 'source_intake_package_confirm',
    args: { p_journal_id: id, p_claim_token: CLAIM_TOKEN, p_expected_version: 0,
      p_record: fixture.confirmed } });
  assert.equal(client.calls[3].kind, 'read');
});

test('lost replies succeed only after exact saved readback, and all failures redact database data', async () => {
  const fixture = await packageFixture();
  const id = fixture.record.ordinary_source_package_journal_id;
  const secret = 'DATABASE_DETAIL_WITH_PRIVATE_TOKEN';
  const lost = boundaryClient({ rpcResult({ args, setRow }) {
    setRow({ ordinary_source_package_journal_id: args.p_journal_id,
      ordinary_source_intake_id: fixture.request.ordinary_source_intake_id,
      record: args.p_record });
    throw new Error(secret);
  } });
  assert.deepEqual(await storeWith(lost, fixture.request).putIfAbsent(id, fixture.record),
    fixture.record);

  const missing = boundaryClient({ rpcResult: response(null, { message: secret }) });
  await assert.rejects(storeWith(missing, fixture.request).putIfAbsent(id, fixture.record), error => {
    assert.equal(error.message, 'ORDINARY_SOURCE_PACKAGE_JOURNAL_STORE_SAVE_FAILED');
    assert.doesNotMatch(error.message, new RegExp(secret));
    return true;
  });
  const malformed = boundaryClient({ readResult: response({
    ordinary_source_package_journal_id: id,
    ordinary_source_intake_id: fixture.request.ordinary_source_intake_id,
    record: { ...fixture.record, extra: secret }
  }) });
  await assert.rejects(storeWith(malformed, fixture.request).get(id), error => {
    assert.equal(error.message, 'ORDINARY_SOURCE_PACKAGE_JOURNAL_STORE_READ_FAILED');
    assert.doesNotMatch(error.message, new RegExp(secret));
    return true;
  });
});

test('definite claim rejection cannot use an exact pre-existing row as success', async () => {
  const fixture = await packageFixture();
  const id = fixture.record.ordinary_source_package_journal_id;
  for (const [record, operation] of [
    [fixture.record, (store, value) => store.putIfAbsent(id, value)],
    [fixture.confirmed, (store, value) => store.compareAndSwap(id, 0, value)]
  ]) {
    const client = boundaryClient({ row: {
      ordinary_source_package_journal_id: id,
      ordinary_source_intake_id: fixture.request.ordinary_source_intake_id,
      record
    }, rpcResult: response(null, { message: 'SOURCE_INTAKE_CLAIM_INVALID' }) });
    await assert.rejects(operation(storeWith(client, fixture.request), record),
      /ORDINARY_SOURCE_PACKAGE_JOURNAL_STORE_(SAVE|CONFIRM)_FAILED/);
    assert.equal(client.calls.length, 1);
    assert.equal(client.calls[0].kind, 'rpc');
  }
});

test('a re-signed malformed document descriptor fails before database access', async () => {
  const fixture = await packageFixture();
  const id = fixture.record.ordinary_source_package_journal_id;
  for (const mutate of [
    record => { record.registry_batch.documents[0].extra = true; },
    record => { delete record.registry_batch.documents[0].metadata.requested_url; },
    record => { record.registry_batch.documents[0].metadata.transaction_id = 'f'.repeat(64); },
    record => { record.registry_batch.documents[0].metadata.sec_identity.source_role = 'OTHER'; },
    record => {
      record.objects[0].byte_length = 50 * 1024 * 1024 + 1;
      record.registry_batch.documents[0].object_byte_length = record.objects[0].byte_length;
    }
  ]) {
    const changed = structuredClone(fixture.record);
    mutate(changed);
    const record = resignedRecord(changed);
    const client = boundaryClient();
    await assert.rejects(storeWith(client, fixture.request).putIfAbsent(id, record),
      /ORDINARY_SOURCE_PACKAGE_JOURNAL_STORE_RECORD_INVALID/);
    assert.equal(client.calls.length, 0);
  }
});

test('record and PostgreSQL JSON text limits fail before any database call', async () => {
  const fixture = await packageFixture();
  const id = fixture.record.ordinary_source_package_journal_id;
  const oversized = structuredClone(fixture.record);
  oversized.registry_batch.documents[0].metadata.response_metadata.headers = Object.fromEntries(
    Array.from({ length: 80000 }, (_, index) => [`x-${String(index).padStart(5, '0')}`, '']));
  const record = resignedRecord(oversized);
  const codec = createSharedSourceRecordCodec();
  assert.ok(Buffer.byteLength(codec.canonicalJson(record), 'utf8') < 1024 * 1024);
  const client = boundaryClient();
  await assert.rejects(storeWith(client, fixture.request).putIfAbsent(id, record),
    /ORDINARY_SOURCE_PACKAGE_JOURNAL_STORE_RECORD_INVALID/);
  assert.equal(client.calls.length, 0);
});

test('actual PostgreSQL functions save, read and confirm one claim-bound package', async t => {
  const requestedAt = new Date().toISOString();
  const fixture = await packageFixture(requestedAt);
  const db = await database(t);
  await db.query('select public.source_intake_ensure($1::jsonb,$2,$3::timestamptz)',
    [JSON.stringify(fixture.request), 'test-host', requestedAt]);
  const claimedAt = new Date();
  const leaseExpiresAt = new Date(claimedAt.getTime() + 10 * 60 * 1000);
  await db.query(`select public.source_intake_reserve_next(
    $1,$2,$3::uuid,$4::timestamptz,$5::timestamptz)`,
  ['test-host', 'test-worker', CLAIM_TOKEN, claimedAt.toISOString(), leaseExpiresAt.toISOString()]);
  await db.query('select public.shared_source_write_batch($1::jsonb)',
    [JSON.stringify({ transactions: [fixture.transaction] })]);
  const client = pgliteClient(db);
  const store = storeWith(client, fixture.request, requestedAt);
  const id = fixture.record.ordinary_source_package_journal_id;
  try {
    assert.deepEqual(await store.putIfAbsent(id, fixture.record), fixture.record);
  } catch (error) {
    assert.fail(`${error.message}:${client.errors.join('|')}`);
  }
  assert.deepEqual(await store.get(id), fixture.record);

  await db.query('select public.shared_source_write_batch($1::jsonb)',
    [JSON.stringify(fixture.record.registry_batch)]);
  assert.deepEqual(await store.compareAndSwap(id, 0, fixture.confirmed), fixture.confirmed);
  assert.deepEqual(await store.get(id), fixture.confirmed);
});
