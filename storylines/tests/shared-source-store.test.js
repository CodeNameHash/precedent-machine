'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { createClient } = require('@supabase/supabase-js');
const { createSharedSourceCore, MemoryStore } = require('@precedent-machine/shared-source-core');
const { createSupabaseSharedSourceStore }
  = require('../lib/server/shared-source-store');

const migrationPath = path.join(__dirname, '..', 'supabase', 'migrations',
  '20260906103108_shared_source_registry.sql');
const previewEnv = {
  STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
  STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co/',
  STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'test-only-service-key'
};
const transactionInput = {
  target_identity: '0000000001',
  transaction_anchor: { issuer_cik: '0000000001',
    accession_number: '0000000001-26-000009', document_role: 'MERGER_PROXY_DEFINITIVE' },
  announced_transaction_ordinal: 0
};
const source = (accession, name, role = 'MERGER_PROXY_DEFINITIVE') => ({
  sec_url: `https://www.sec.gov/Archives/edgar/data/1/${accession}/${name}`,
  source_role: role
});
const sources = [source('000000000126000009', 'z.htm'),
  source('000000000126000001', 'a.htm')];
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

function memoryBodies() {
  const values = new Map();
  const calls = { read: 0, put: 0 };
  return { values, calls,
    async put({ key, bytes }) {
      calls.put += 1;
      const body = Buffer.from(bytes);
      const existing = values.get(key);
      if (existing && !existing.equals(body)) throw new Error('OBJECT_CONFLICT');
      values.set(key, body);
      return { key, sha256: sha256(body), byte_length: body.length };
    },
    async read({ key, sha256: expectedHash, byteLength }) {
      calls.read += 1;
      const body = values.get(key);
      if (!body || sha256(body) !== expectedHash || body.length !== byteLength) {
        throw new Error('OBJECT_INVALID');
      }
      return Buffer.from(body);
    }
  };
}

async function database(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.exec(fs.readFileSync(migrationPath, 'utf8'));
  await db.exec('set role service_role');
  return db;
}

function pgliteClient(db, hooks = {}) {
  const counts = { rpc: 0, query: 0 };
  const tables = new Set(['shared_source_transactions', 'shared_source_documents',
    'shared_source_admissions']);
  return { counts,
    async rpc(name, args) {
      counts.rpc += 1;
      if (name !== 'shared_source_write_batch' || Reflect.ownKeys(args).join() !== 'batch') {
        return { data: null, error: { message: 'unexpected RPC' } };
      }
      if (hooks.beforeRpc) await hooks.beforeRpc({ name, args, count: counts.rpc });
      try {
        const result = (await db.query(
          'select public.shared_source_write_batch($1::jsonb) as value',
          [JSON.stringify(args.batch)])).rows[0].value;
        if (hooks.afterRpc) return hooks.afterRpc({ result, count: counts.rpc });
        return { data: result, error: null };
      } catch (error) { return { data: null, error: { message: error.message } }; }
    },
    from(table) {
      if (!tables.has(table)) throw new Error('unexpected table');
      const state = { filters: [], order: null, limit: null };
      const builder = {
        select() { return builder; },
        eq(column, value) { state.filters.push([column, value]); return builder; },
        order(column, options) { state.order = [column, options]; return builder; },
        limit(value) { state.limit = value; return builder; },
        async maybeSingle() {
          counts.query += 1;
          if (hooks.beforeQuery) {
            const replacement = await hooks.beforeQuery({ table, state, count: counts.query });
            if (replacement !== undefined) return replacement;
          }
          const fields = table === 'shared_source_documents'
            ? 'document_id,transaction_id,source_role,version_ordinal,predecessor_document_id,metadata,object_sha256,object_byte_length,immutable_sha256'
            : 'record';
          const clauses = state.filters.map(([column], index) => `${column}=$${index + 1}`);
          const values = state.filters.map(([, value]) => value);
          const where = clauses.length ? ` where ${clauses.join(' and ')}` : '';
          const ordering = state.order
            ? ` order by ${state.order[0]} ${state.order[1].ascending ? 'asc' : 'desc'}` : '';
          const limit = state.limit === null ? ' limit 2' : ` limit ${state.limit}`;
          try {
            const rows = (await db.query(`select ${fields} from public.${table}${where}${ordering}${limit}`,
              values)).rows;
            if (rows.length > 1) return { data: null, error: { message: 'multiple rows' } };
            return { data: rows[0] || null, error: null };
          } catch (error) { return { data: null, error: { message: error.message } }; }
        }
      };
      return builder;
    }
  };
}

function storeWith(client, bodyStorage) {
  const calls = [];
  const store = createSupabaseSharedSourceStore({ env: previewEnv, bodyStorage,
    clientFactory(url, key, options) { calls.push({ url, key, options }); return client; } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, previewEnv.STORYLINES_ANALYSIS_JOB_SUPABASE_URL);
  assert.equal(calls[0].key, previewEnv.STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY);
  return store;
}

function coreWith(store, clock = () => new Date('2026-09-06T12:00:00.000Z')) {
  return createSharedSourceCore({ store, clock,
    lookup: async () => [{ address: '23.62.25.91', family: 4 }],
    transport: async url => new Response(
      `<!doctype html><html><body><p>Offline source ${url}</p></body></html>`,
      { status: 200, headers: { 'content-type': 'text/html' } }) });
}

async function admit(core, selectedSources = sources) {
  const transactionId = await core.registerTransaction(transactionInput);
  const admissionSetId = await core.admitDealSources({ transaction_id: transactionId,
    sources: selectedSources });
  return { transactionId, admissionSetId };
}

async function tableCount(db, table) {
  return Number((await db.query(`select count(*)::int as value from public.${table}`)).rows[0].value);
}

async function registrySnapshot(db) {
  const result = {};
  for (const table of ['shared_source_transactions', 'shared_source_locators',
    'shared_source_documents', 'shared_source_admissions']) {
    result[table] = (await db.query(`select to_jsonb(row) as value from public.${table} row
      order by to_jsonb(row)::text`)).rows.map(row => row.value);
  }
  return result;
}

test('actual released Core round trip persists full bodies outside the registry', async t => {
  const db = await database(t);
  const bodies = memoryBodies();
  const client = pgliteClient(db);
  const store = storeWith(client, bodies);
  assert.deepEqual(Reflect.ownKeys(store), ['getTransaction', 'getDocumentByLocator',
    'getLatestDocumentVersion', 'writeBatch', 'getDocument', 'getAdmission']);
  const { transactionId, admissionSetId } = await admit(coreWith(store));
  const admission = await store.getAdmission(admissionSetId);
  const documents = await Promise.all(admission.document_ids.map(id => store.getDocument(id)));
  assert.equal((await store.getTransaction(transactionId)).transaction_id, transactionId);
  assert.equal(documents.length, 2);
  assert.deepEqual(documents.map(document => document.version_ordinal), [2, 1]);
  assert.equal((await store.getLatestDocumentVersion({ transaction_id: transactionId,
    source_role: 'MERGER_PROXY_DEFINITIVE' })).version_ordinal, 2);
  assert.equal((await store.getDocumentByLocator(documents[0].sec_locator)).document_id,
    documents[0].document_id);
  assert.equal(bodies.values.size, 2);
  const metadata = (await db.query('select metadata from public.shared_source_documents')).rows;
  for (const row of metadata) for (const field of ['exact_response_bytes_base64',
    'canonical_utf8_base64', 'canonical_to_raw_source_map_base64']) {
    assert.equal(Object.hasOwn(row.metadata, field), false);
  }
});

test('installed Supabase success envelopes work for registry RPC and table reads', async () => {
  const memory = new MemoryStore();
  const sourceCore = createSharedSourceCore({ store: memory });
  const transactionId = await sourceCore.registerTransaction(transactionInput);
  const transaction = await memory.getTransaction(transactionId);
  const requests = [];
  const store = createSupabaseSharedSourceStore({ env: previewEnv,
    bodyStorage: memoryBodies(),
    clientFactory(url, key, options) {
      return createClient(url, key, { ...options, global: { fetch: async (request, init) => {
        requests.push(String(request));
        if (String(request).includes('/rpc/shared_source_write_batch')) {
          assert.deepEqual(JSON.parse(init.body), { batch: { transactions: [transaction] } });
          return new Response(JSON.stringify({ state: 'COMMITTED', transaction_id: transactionId }),
            { status: 200, headers: { 'content-type': 'application/json' } });
        }
        return new Response(JSON.stringify([{ record: transaction }]),
          { status: 200, headers: { 'content-type': 'application/json' } });
      } } });
    } });
  assert.deepEqual(await store.writeBatch({ transactions: [transaction] }),
    { state: 'COMMITTED', transaction_id: transactionId });
  assert.deepEqual(await store.getTransaction(transactionId), transaction);
  assert.equal(requests.length, 2);
  assert.match(requests[0], /\/rpc\/shared_source_write_batch$/);
  assert.match(requests[1], /shared_source_transactions\?select=record/);
});

test('cold fixed-time replay is a whole-admission zero-write no-op', async t => {
  const db = await database(t);
  const bodies = memoryBodies();
  const client = pgliteClient(db);
  const store = storeWith(client, bodies);
  const first = await admit(coreWith(store), [sources[0]]);
  const before = { rpc: client.counts.rpc, put: bodies.calls.put,
    documents: await tableCount(db, 'shared_source_documents') };
  const replay = await admit(coreWith(store), [sources[0]]);
  assert.deepEqual(replay, first);
  assert.deepEqual({ rpc: client.counts.rpc, put: bodies.calls.put,
    documents: await tableCount(db, 'shared_source_documents') }, before);
});

test('an older whole admission remains a zero-write replay after a later head', async t => {
  const db = await database(t);
  const bodies = memoryBodies();
  const client = pgliteClient(db);
  const store = storeWith(client, bodies);
  const core = coreWith(store);
  const { transactionId, admissionSetId } = await admit(core);
  const admission = await store.getAdmission(admissionSetId);
  const originalDocuments = await Promise.all(admission.document_ids.map(id => store.getDocument(id)));
  await core.admitDealSources({ transaction_id: transactionId,
    sources: [source('000000000126000004', 'd.htm')] });
  const replay = originalDocuments.map((document, index) => ({ ...document,
    version_ordinal: document.version_ordinal + 20 + index,
    predecessor_document_id: 'f'.repeat(64) }));
  const before = { snapshot: await registrySnapshot(db), rpc: client.counts.rpc,
    put: bodies.calls.put };
  assert.deepEqual(await store.writeBatch({ documents: replay, admissions: [admission] }),
    { state: 'COMMITTED', admission_set_id: admissionSetId });
  assert.deepEqual({ snapshot: await registrySnapshot(db), rpc: client.counts.rpc,
    put: bodies.calls.put }, before);
});

test('a new admission cannot use the existing-admission lineage exemption', async t => {
  const db = await database(t);
  const bodies = memoryBodies();
  const client = pgliteClient(db);
  const store = storeWith(client, bodies);
  const core = coreWith(store);
  const { transactionId } = await admit(core);
  await core.admitDealSources({ transaction_id: transactionId,
    sources: [source('000000000126000004', 'd.htm')] });
  let captured;
  const captureStore = Object.freeze({ ...store, async writeBatch(batch) {
    if (batch.documents) {
      captured = structuredClone(batch);
      return { state: 'COMMITTED', admission_set_id: batch.admissions[0].admission_set_id };
    }
    return store.writeBatch(batch);
  } });
  await coreWith(captureStore).admitDealSources({ transaction_id: transactionId,
    sources: [sources[0], source('000000000126000005', 'agreement.htm', 'MERGER_AGREEMENT')] });
  assert.ok(captured);
  const before = await registrySnapshot(db);
  await assert.rejects(store.writeBatch(captured),
    error => error.message === 'SHARED_SOURCE_STORE_WRITE_FAILED');
  assert.deepEqual(await registrySnapshot(db), before);
});

test('two concurrent identical admissions converge on one durable admission', async t => {
  const db = await database(t);
  const bodies = memoryBodies();
  const store = storeWith(pgliteClient(db), bodies);
  const first = coreWith(store);
  const second = coreWith(store);
  const transactionId = await first.registerTransaction(transactionInput);
  const results = await Promise.all([first, second].map(core => core.admitDealSources({
    transaction_id: transactionId, sources: [sources[0]] })));
  assert.equal(results[0], results[1]);
  assert.equal(await tableCount(db, 'shared_source_documents'), 1);
  assert.equal(await tableCount(db, 'shared_source_admissions'), 1);
});

test('lost valid replies recover only through exact durable readback', async t => {
  const db = await database(t);
  const bodies = memoryBodies();
  const client = pgliteClient(db, { afterRpc({ count }) {
    return count === 1
      ? { data: { state: 'COMMITTED', transaction_id: '0'.repeat(64) }, error: null }
      : { data: { state: 'COMMITTED', admission_set_id: '0'.repeat(64), extra: true }, error: null };
  } });
  const result = await admit(coreWith(storeWith(client, bodies)), [sources[0]]);
  assert.equal(typeof result.transactionId, 'string');
  assert.equal(typeof result.admissionSetId, 'string');
  assert.equal(client.counts.rpc, 2);
  assert.equal(await tableCount(db, 'shared_source_documents'), 1);
});

test('body failure occurs before the admission RPC and a later retry succeeds', async t => {
  const db = await database(t);
  const bodies = memoryBodies();
  const client = pgliteClient(db);
  const seedStore = storeWith(client, bodies);
  const transactionId = await coreWith(seedStore).registerTransaction(transactionInput);
  const failingBodies = { ...bodies, async put() { throw new Error('storage unavailable'); } };
  await assert.rejects(coreWith(storeWith(client, failingBodies)).admitDealSources({
    transaction_id: transactionId, sources: [sources[0]] }),
  error => error.message === 'SHARED_SOURCE_STORE_BODY_WRITE_FAILED');
  assert.equal(client.counts.rpc, 1);
  assert.equal(await tableCount(db, 'shared_source_documents'), 0);
  assert.equal(typeof await coreWith(seedStore).admitDealSources({ transaction_id: transactionId,
    sources: [sources[0]] }), 'string');
});

test('database failure after object storage leaves no partial registry rows', async t => {
  const db = await database(t);
  const bodies = memoryBodies();
  let failAdmission = true;
  const client = pgliteClient(db, { beforeRpc({ args }) {
    if (args.batch.documents && failAdmission) throw new Error('database unavailable');
  } });
  const store = storeWith(client, bodies);
  const core = coreWith(store);
  const transactionId = await core.registerTransaction(transactionInput);
  await assert.rejects(core.admitDealSources({ transaction_id: transactionId,
    sources: [sources[0]] }), /SHARED_SOURCE_STORE_WRITE_FAILED/);
  assert.equal(bodies.values.size, 1);
  assert.equal(await tableCount(db, 'shared_source_documents'), 0);
  assert.equal(await tableCount(db, 'shared_source_admissions'), 0);
  failAdmission = false;
  assert.equal(typeof await coreWith(store).admitDealSources({ transaction_id: transactionId,
    sources: [sources[0]] }), 'string');
  assert.equal(bodies.values.size, 1);
});

test('corrupt objects and malformed or wrong-shape reads fail closed', async t => {
  const db = await database(t);
  const bodies = memoryBodies();
  const store = storeWith(pgliteClient(db), bodies);
  const { admissionSetId } = await admit(coreWith(store), [sources[0]]);
  const admission = await store.getAdmission(admissionSetId);
  const documentId = admission.document_ids[0];
  const [key] = bodies.values.keys();
  bodies.values.set(key, Buffer.from('{}'));
  await assert.rejects(store.getDocument(documentId),
    error => error.message === 'SHARED_SOURCE_STORE_READ_FAILED');
  for (const response of [{ data: undefined, error: null }, { data: [], error: null },
    { data: { record: { unexpected: true } }, error: null },
    { success: false, error: null, data: null, count: null, status: 200, statusText: 'OK' },
    { success: true, error: null, data: null, count: null, status: 500,
      statusText: 'Server Error' }]) {
    const malformed = storeWith(pgliteClient(db, { beforeQuery: () => response }), bodies);
    await assert.rejects(malformed.getTransaction(admission.transaction_id),
      error => error.message === 'SHARED_SOURCE_STORE_READ_FAILED');
  }
  let responseGetterCalls = 0;
  const accessorResponse = { error: null };
  Object.defineProperty(accessorResponse, 'data', { enumerable: true,
    get() { responseGetterCalls += 1; return null; } });
  const accessorStore = storeWith(pgliteClient(db,
    { beforeQuery: () => accessorResponse }), bodies);
  await assert.rejects(accessorStore.getTransaction(admission.transaction_id),
    error => error.message === 'SHARED_SOURCE_STORE_READ_FAILED');
  const installedAccessor = {
    error: null, data: null, count: null, status: 200, statusText: 'OK'
  };
  Object.defineProperty(installedAccessor, 'success', { enumerable: true,
    get() { responseGetterCalls += 1; return true; } });
  const installedAccessorStore = storeWith(pgliteClient(db,
    { beforeQuery: () => installedAccessor }), bodies);
  await assert.rejects(installedAccessorStore.getTransaction(admission.transaction_id),
    error => error.message === 'SHARED_SOURCE_STORE_READ_FAILED');
  assert.equal(responseGetterCalls, 0);
});

test('valid stored rows must match the exact locator and latest-version query', async t => {
  const db = await database(t);
  const bodies = memoryBodies();
  const baseStore = storeWith(pgliteClient(db), bodies);
  const { admissionSetId } = await admit(coreWith(baseStore));
  const admission = await baseStore.getAdmission(admissionSetId);
  const documents = await Promise.all(admission.document_ids.map(id => baseStore.getDocument(id)));
  const wrong = (await db.query(`select document_id,transaction_id,source_role,version_ordinal,
    predecessor_document_id,metadata,object_sha256,object_byte_length,immutable_sha256
    from public.shared_source_documents where document_id=$1`, [documents[1].document_id])).rows[0];
  const wrongStore = storeWith(pgliteClient(db, { beforeQuery({ table }) {
    if (table === 'shared_source_documents') return { data: wrong, error: null };
  } }), bodies);
  await assert.rejects(wrongStore.getDocumentByLocator(documents[0].sec_locator),
    error => error.message === 'SHARED_SOURCE_STORE_READ_FAILED');
  await assert.rejects(wrongStore.getLatestDocumentVersion({
    transaction_id: documents[0].transaction_id, source_role: 'MERGER_AGREEMENT' }),
  error => error.message === 'SHARED_SOURCE_STORE_READ_FAILED');
  await assert.rejects(wrongStore.getDocumentByLocator({ ...documents[0].sec_locator,
    issuer_cik: 1234567890 }), /SHARED_SOURCE_STORE_INPUT_INVALID/);
});

test('hostile JSON and production configuration fail before any I/O', async t => {
  const db = await database(t);
  const bodies = memoryBodies();
  const client = pgliteClient(db);
  const store = storeWith(client, bodies);
  let getterCalls = 0;
  const accessor = {};
  Object.defineProperty(accessor, 'transactions', { enumerable: true,
    get() { getterCalls += 1; return []; } });
  const nestedAccessor = { transactions: [{}] };
  Object.defineProperty(nestedAccessor.transactions[0], 'identity', { enumerable: true,
    get() { getterCalls += 1; return 'bad'; } });
  const arrayWithExtra = [];
  arrayWithExtra.extra = 'not JSON';
  for (const batch of [{ transactions: [undefined] }, { transactions: [Symbol('bad')] },
    { transactions: [{ nested: undefined }] }, { transactions: [{ [Symbol('bad')]: true }] },
    { transactions: arrayWithExtra }, accessor, nestedAccessor]) {
    await assert.rejects(store.writeBatch(batch), /SHARED_SOURCE_STORE_RECORD_INVALID/);
  }
  assert.equal(getterCalls, 0);
  assert.equal(client.counts.rpc, 0);
  assert.equal(bodies.calls.put, 0);
  assert.throws(() => createSupabaseSharedSourceStore({
    env: { ...previewEnv, VERCEL_ENV: 'production' }, bodyStorage: bodies,
    clientFactory() { throw new Error('must not construct'); }
  }), /PRODUCTION_FORBIDDEN/);
});
