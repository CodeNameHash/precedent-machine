'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { createSharedSourceCore, MemoryStore } = require('@precedent-machine/shared-source-core');
const packageRoot = path.dirname(require.resolve('@precedent-machine/shared-source-core'));
const { canonicalJson, contentId } = require(path.join(packageRoot, 'canonical-bytes'));

const migrationPath = path.join(__dirname, '..', 'supabase', 'migrations',
  '20260906103108_shared_source_registry.sql');
const tables = ['shared_source_transactions', 'shared_source_locators',
  'shared_source_documents', 'shared_source_admissions'];
const binaryFields = ['exact_response_bytes_base64', 'canonical_utf8_base64',
  'canonical_to_raw_source_map_base64'];
const clone = value => structuredClone(value);
const hash = value => crypto.createHash('sha256').update(value).digest('hex');

function descriptor(document) {
  const metadata = clone(document);
  for (const key of binaryFields) delete metadata[key];
  const immutable = clone(document);
  delete immutable.predecessor_document_id;
  delete immutable.version_ordinal;
  const bytes = Buffer.from(canonicalJson(document));
  return { metadata, object_sha256: hash(bytes), object_byte_length: bytes.length,
    immutable_sha256: hash(canonicalJson(immutable)) };
}

function admissionFor(transaction, documents) {
  const record = { schema_version: 'SHARED_SOURCE_ADMISSION_SET/V1',
    transaction_id: transaction.transaction_id,
    document_ids: [...documents].sort((a, b) =>
      canonicalJson(a.sec_identity).localeCompare(canonicalJson(b.sec_identity)))
      .map(document => document.document_id),
    component_version: transaction.component_version, component_digest: transaction.component_digest };
  return { ...record, admission_set_id: contentId('SHARED_SOURCE_ADMISSION_SET/V1', record) };
}

function documentBatch(transaction, documents) {
  return { documents: documents.map(descriptor), admissions: [admissionFor(transaction, documents)] };
}

let fixturePromise;
function records() {
  if (!fixturePromise) fixturePromise = (async () => {
    class RecordingStore extends MemoryStore {
      constructor() { super(); this.batches = []; }
      async writeBatch(batch) {
        this.batches.push(clone(batch));
        await super.writeBatch(batch);
        // The durable store derives its head from ordinals, not MemoryStore's batch order.
        for (const document of batch.documents || []) {
          const key = canonicalJson({ transaction_id: document.transaction_id,
            source_role: document.sec_identity.source_role });
          const prior = this.latestVersions.get(key);
          if (!prior || document.version_ordinal > prior.version_ordinal) this.latestVersions.set(key, document);
        }
      }
    }
    const store = new RecordingStore();
    let clockTick = 0;
    const core = createSharedSourceCore({ store,
      clock: () => new Date(Date.UTC(2026, 8, 6, 12, 0, clockTick++)),
      lookup: async () => [{ address: '23.62.25.91', family: 4 }],
      transport: async url => new Response(`<!doctype html><html><body><p>Offline source ${url}</p></body></html>`,
        { status: 200, headers: { 'content-type': 'text/html' } }) });
    const input = { target_identity: '0000000001', transaction_anchor: {
      issuer_cik: '0000000001', accession_number: '0000000001-26-000009',
      document_role: 'MERGER_PROXY_DEFINITIVE' }, announced_transaction_ordinal: 0 };
    const transactionId = await core.registerTransaction(input);
    const transaction = clone(store.transactions.get(transactionId));
    const source = (accession, name, role = 'MERGER_PROXY_DEFINITIVE', issuer = '0000000001') => ({
      sec_url: `https://www.sec.gov/Archives/edgar/data/${issuer}/${accession}/${name}`,
      source_role: role
    });
    await core.admitDealSources({ transaction_id: transactionId, sources: [
      source('000000000126000009', 'z.htm'), source('000000000126000001', 'a.htm')
    ] });
    const first = clone(store.batches.at(-1));
    assert.deepEqual(first.documents.map(document => document.version_ordinal), [2, 1]);
    const [a, b] = [...first.documents].sort((left, right) => left.version_ordinal - right.version_ordinal);
    const more = [];
    for (const item of [source('000000000126000009', 'z.htm'),
      source('000000000126000004', 'd.htm'), source('000000000126000005', 'agreement.htm', 'MERGER_AGREEMENT')]) {
      await core.admitDealSources({ transaction_id: transactionId, sources: [item] });
      more.push(clone(store.batches.at(-1).documents[0]));
    }
    const foreignId = await core.registerTransaction({ ...input, announced_transaction_ordinal: 1 });
    await core.admitDealSources({ transaction_id: foreignId,
      sources: [source('000000000126000006', 'foreign.htm')] });
    const foreignDocument = clone(store.batches.at(-1).documents[0]);
    const competingId = await core.registerTransaction({ ...input, target_identity: '0000000002' });
    const maximumOrdinalId = await core.registerTransaction({ ...input,
      announced_transaction_ordinal: Number.MAX_SAFE_INTEGER });
    const otherIssuerId = await core.registerTransaction({ target_identity: '0000000002',
      transaction_anchor: { ...input.transaction_anchor, issuer_cik: '0000000002',
        accession_number: '0000000002-26-000001' }, announced_transaction_ordinal: 0 });
    const numericIssuerId = await core.registerTransaction({ target_identity: '1000000000',
      transaction_anchor: { issuer_cik: '1000000000', accession_number: '1000000000-26-000001',
        document_role: 'MERGER_PROXY_DEFINITIVE' }, announced_transaction_ordinal: 0 });
    await core.admitDealSources({ transaction_id: numericIssuerId,
      sources: [source('100000000026000001', '123', 'MERGER_PROXY_DEFINITIVE', '1000000000')] });
    return { transaction, a, b, c: more[0], d: more[1], otherRole: more[2],
      first: { documents: first.documents.map(descriptor), admissions: first.admissions },
      foreignTransaction: clone(store.transactions.get(foreignId)), foreignDocument,
      competingTransaction: clone(store.transactions.get(competingId)),
      maximumOrdinalTransaction: clone(store.transactions.get(maximumOrdinalId)),
      otherIssuerTransaction: clone(store.transactions.get(otherIssuerId)),
      numericIssuerTransaction: clone(store.transactions.get(numericIssuerId)),
      numericNameDocument: clone(store.batches.at(-1).documents[0]) };
  })();
  return fixturePromise.then(clone);
}

async function database(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.exec(fs.readFileSync(migrationPath, 'utf8'));
  await db.exec('set role service_role');
  return db;
}

async function write(db, batch) {
  return (await db.query('select public.shared_source_write_batch($1::jsonb) as result',
    [JSON.stringify(batch)])).rows[0].result;
}

async function snapshot(db) {
  const result = {};
  for (const table of tables) {
    result[table] = (await db.query(`select to_jsonb(row) as value from public.${table} row
      order by to_jsonb(row)::text`)).rows.map(row => row.value);
  }
  return result;
}

async function insertLocator(db, document, transactionId = document.transaction_id, role = document.sec_identity.source_role) {
  const locator = document.sec_locator;
  return db.query(`insert into public.shared_source_locators
    (issuer_cik, accession_number, document_name, transaction_id, source_role)
    values ($1,$2,$3,$4,$5)`, [locator.issuer_cik, locator.accession_number,
    locator.document_name, transactionId, role]);
}

async function insertDocument(db, document, metadata) {
  const value = descriptor(document);
  return db.query(`insert into public.shared_source_documents
    (document_id,transaction_id,source_role,version_ordinal,predecessor_document_id,
      metadata,object_sha256,object_byte_length,immutable_sha256)
    values ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9)`, [document.document_id, document.transaction_id,
    document.sec_identity.source_role, document.version_ordinal, document.predecessor_document_id,
    JSON.stringify(metadata === undefined ? value.metadata : metadata),
    value.object_sha256, value.object_byte_length, value.immutable_sha256]);
}

async function insertAdmission(db, record, storedRecord = record) {
  return db.query(`insert into public.shared_source_admissions (admission_set_id,transaction_id,record)
    values ($1,$2,$3::jsonb)`, [record.admission_set_id, record.transaction_id, JSON.stringify(storedRecord)]);
}

test('actual registry migration installs twice, preserves rows and restricts tables and functions', async t => {
  const db = await database(t);
  const value = await records();
  await write(db, { transactions: [value.transaction] });
  await write(db, value.first);
  const before = await snapshot(db);
  await db.exec('reset role');
  await db.exec(fs.readFileSync(migrationPath, 'utf8'));
  await db.exec('set role service_role');
  assert.deepEqual(await snapshot(db), before);

  const security = (await db.query(`select c.relname, c.relrowsecurity,
    has_table_privilege('anon', c.oid, 'select,insert,update,delete,truncate,references,trigger') as anon_access,
    has_table_privilege('authenticated', c.oid, 'select,insert,update,delete,truncate,references,trigger') as authenticated_access,
    has_table_privilege('service_role', c.oid, 'select') as service_select,
    has_table_privilege('service_role', c.oid, 'insert') as service_insert,
    has_table_privilege('service_role', c.oid, 'update') as service_update,
    has_table_privilege('service_role', c.oid, 'delete,truncate') as service_destroy,
    (select count(*)::int from pg_policies p where p.schemaname='public' and p.tablename=c.relname) as policies
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname=any($1::text[]) order by c.relname`, [tables])).rows;
  assert.equal(security.length, 4);
  for (const row of security) assert.deepEqual(row, { relname: row.relname, relrowsecurity: true,
    anon_access: false, authenticated_access: false, service_select: true, service_insert: true,
    service_update: row.relname === 'shared_source_transactions', service_destroy: false, policies: 0 });
  const functions = (await db.query(`select p.proname,p.prosecdef,p.proconfig,
    has_function_privilege('anon',p.oid,'execute') as anon_execute,
    has_function_privilege('authenticated',p.oid,'execute') as authenticated_execute,
    has_function_privilege('service_role',p.oid,'execute') as service_execute
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('shared_source_refuse_change',
      'shared_source_guard_document','shared_source_guard_admission','shared_source_guard_locator',
      'shared_source_write_batch')`)).rows;
  assert.equal(functions.length, 5);
  for (const row of functions) assert.deepEqual(row, { proname: row.proname, prosecdef: false,
    proconfig: ['search_path=""'], anon_execute: false, authenticated_execute: false,
    service_execute: row.proname === 'shared_source_write_batch' });
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`reset role; set role ${role}`);
    try {
      for (const table of tables) await assert.rejects(db.query(`select * from public.${table}`), /permission denied/);
      await assert.rejects(write(db, { transactions: [value.transaction] }), /permission denied/);
    } finally { await db.exec('reset role; set role service_role'); }
  }
});

test('transaction lock permission does not permit changes and all committed tables remain immutable', async t => {
  const db = await database(t);
  const value = await records();
  await write(db, { transactions: [value.transaction] });
  await write(db, value.first);
  const before = await snapshot(db);
  assert.equal((await db.query('select transaction_id from public.shared_source_transactions for update')).rows.length, 1);
  await assert.rejects(db.exec('update public.shared_source_transactions set record=record'), /SHARED_SOURCE_IMMUTABLE/);
  await db.exec('reset role');
  for (const [table, field] of [['shared_source_transactions', 'record'],
    ['shared_source_locators', 'source_role'], ['shared_source_documents', 'metadata'],
    ['shared_source_admissions', 'record']]) {
    await assert.rejects(db.exec(`update public.${table} set ${field}=${field}`), /SHARED_SOURCE_IMMUTABLE/);
    await assert.rejects(db.exec(`delete from public.${table}`), /SHARED_SOURCE_IMMUTABLE/);
  }
  assert.deepEqual(await snapshot(db), before);
});

test('transaction registration refuses competing anchor ownership and extra anchor keys', async t => {
  const db = await database(t);
  const value = await records();
  assert.deepEqual(await write(db, { transactions: [value.transaction] }),
    { state: 'COMMITTED', transaction_id: value.transaction.transaction_id });
  const before = await snapshot(db);
  await assert.rejects(write(db, { transactions: [value.competingTransaction] }), /conflict|unique|invalid|check/i);
  const hidden = clone(value.competingTransaction);
  hidden.transaction_anchor.unexpected = 'must not create a different ownership slot';
  await assert.rejects(write(db, { transactions: [hidden] }), /conflict|unique|invalid|check/i);
  assert.deepEqual(await snapshot(db), before);
});

test('locator ownership cannot move to another transaction, role or unrelated issuer', async t => {
  const db = await database(t);
  const value = await records();
  for (const transaction of [value.transaction, value.foreignTransaction, value.otherIssuerTransaction]) {
    await write(db, { transactions: [transaction] });
  }
  await insertLocator(db, value.a);
  const before = await snapshot(db);
  await assert.rejects(insertLocator(db, value.a, value.foreignTransaction.transaction_id), /conflict|unique/i);
  await assert.rejects(insertLocator(db, value.a, value.transaction.transaction_id, 'MERGER_AGREEMENT'), /conflict|unique/i);
  await assert.rejects(insertLocator(db, value.b, value.otherIssuerTransaction.transaction_id), /owner|conflict|invalid|check/i);
  assert.deepEqual(await snapshot(db), before);
});

test('transaction ordinal accepts the released safe-integer boundary and rejects invalid values', async t => {
  const db = await database(t);
  const value = await records();
  for (const transaction of [value.transaction, value.maximumOrdinalTransaction]) {
    assert.deepEqual(await write(db, { transactions: [transaction] }),
      { state: 'COMMITTED', transaction_id: transaction.transaction_id });
  }
  const before = await snapshot(db);
  for (const ordinal of [-1, 0.5, '1', Number.MAX_SAFE_INTEGER + 1]) {
    const transaction = clone(value.transaction);
    transaction.announced_transaction_ordinal = ordinal;
    transaction.identity_payload.payload.announced_transaction_ordinal = ordinal;
    transaction.transaction_id = hash(canonicalJson(transaction.identity_payload));
    await assert.rejects(write(db, { transactions: [transaction] }), /check constraint|INVALID/);
    assert.deepEqual(await snapshot(db), before);
  }
});

test('transaction records reject missing, null and coerced identity fields', async t => {
  const db = await database(t);
  const value = await records();
  const before = await snapshot(db);
  for (const fields of [['transaction_id'], ['target_identity'], ['transaction_anchor', 'issuer_cik'],
    ['transaction_anchor', 'accession_number'], ['transaction_anchor', 'document_role']]) {
    for (const invalid of [undefined, null, 1000000000, true, [], {}]) {
      const transaction = clone(value.numericIssuerTransaction);
      const parent = fields.length === 1 ? transaction : transaction[fields[0]];
      parent[fields.at(-1)] = invalid;
      transaction.identity_payload.payload.target_cik = transaction.target_identity;
      transaction.identity_payload.payload.transaction_anchor = clone(transaction.transaction_anchor);
      await assert.rejects(write(db, { transactions: [transaction] }),
        /check constraint|null value|SHARED_SOURCE_/,
        `${fields.join('.')} must not accept ${JSON.stringify(invalid)}`);
      assert.deepEqual(await snapshot(db), before);
    }
  }
  for (const field of ['transaction_anchor', 'identity_payload', 'schema_version',
    'component_version', 'component_digest', 'announced_transaction_ordinal']) {
    for (const invalid of [undefined, null, [], {}]) {
      const transaction = clone(value.numericIssuerTransaction);
      transaction[field] = invalid;
      await assert.rejects(write(db, { transactions: [transaction] }), /check constraint|SHARED_SOURCE_/);
      assert.deepEqual(await snapshot(db), before);
    }
  }
  const extra = clone(value.numericIssuerTransaction);
  extra.identity_payload.unexpected = true;
  await assert.rejects(write(db, { transactions: [extra] }), /check constraint/);
  assert.deepEqual(await snapshot(db), before);
  await write(db, { transactions: [value.numericIssuerTransaction] });
});

test('document records reject missing, null and coerced identities without reserving locators', async t => {
  const db = await database(t);
  const value = await records();
  await write(db, { transactions: [value.numericIssuerTransaction] });
  const document = value.numericNameDocument;
  await insertLocator(db, document);
  const before = await snapshot(db);
  for (const fields of [['document_id'], ['transaction_id'], ['sec_identity', 'source_role'],
    ['sec_locator', 'issuer_cik'], ['sec_locator', 'accession_number'], ['sec_locator', 'document_name']]) {
    const numeric = fields.at(-1) === 'document_name' ? 123 : 1000000000;
    for (const invalid of [undefined, null, numeric, true, [], {}]) {
      const metadata = descriptor(document).metadata;
      const parent = fields.length === 1 ? metadata : metadata[fields[0]];
      parent[fields.at(-1)] = invalid;
      if (fields[0] === 'sec_locator') metadata.sec_identity[fields[1]] = invalid;
      await assert.rejects(insertDocument(db, document, metadata),
        /check constraint|SHARED_SOURCE_/, `${fields.join('.')} must not accept ${JSON.stringify(invalid)}`);
      const batch = documentBatch(value.numericIssuerTransaction, [document]);
      batch.documents[0].metadata = metadata;
      await assert.rejects(write(db, batch), /check constraint|null value|SHARED_SOURCE_/);
      assert.deepEqual(await snapshot(db), before);
    }
  }
  for (const field of ['sec_identity', 'sec_locator', 'schema_version', 'component_version',
    'component_digest', 'predecessor_document_id', 'version_ordinal']) {
    for (const invalid of [undefined, [], {}]) {
      const metadata = descriptor(document).metadata;
      metadata[field] = invalid;
      await assert.rejects(insertDocument(db, document, metadata), /check constraint|SHARED_SOURCE_/);
      assert.deepEqual(await snapshot(db), before);
    }
  }
  const extra = descriptor(document).metadata;
  extra.sec_locator.unexpected = true;
  extra.sec_identity.unexpected = true;
  await assert.rejects(insertDocument(db, document, extra), /check constraint/);
  assert.deepEqual(await snapshot(db), before);
  await write(db, documentBatch(value.numericIssuerTransaction, [document]));
});

test('admission records reject missing, null and coerced identities and extra fields', async t => {
  const db = await database(t);
  const value = await records();
  await write(db, { transactions: [value.transaction] });
  await write(db, value.first);
  const admission = admissionFor(value.transaction, [value.a]);
  const before = await snapshot(db);
  for (const field of ['admission_set_id', 'transaction_id', 'document_ids', 'schema_version',
    'component_version', 'component_digest']) {
    for (const invalid of [undefined, null, 1000000000, true, [], {}]) {
      const record = { ...clone(admission), [field]: invalid };
      await assert.rejects(insertAdmission(db, admission, record), /check constraint|SHARED_SOURCE_/,
        `${field} must not accept ${JSON.stringify(invalid)}`);
      assert.deepEqual(await snapshot(db), before);
    }
  }
  await assert.rejects(insertAdmission(db, admission, { ...admission, unexpected: true }), /check constraint/);
  assert.deepEqual(await snapshot(db), before);
  await insertAdmission(db, admission);
});

test('package-sorted batches commit in version order and computed heads preserve every document', async t => {
  const db = await database(t);
  const value = await records();
  await write(db, { transactions: [value.transaction] });
  await write(db, value.first);
  assert.equal((await db.query(`select document_id from public.shared_source_documents
    where transaction_id=$1 and source_role=$2 order by version_ordinal desc limit 1`,
  [value.transaction.transaction_id, value.a.sec_identity.source_role])).rows[0].document_id, value.b.document_id);
  await write(db, documentBatch(value.transaction, [value.c]));
  await write(db, documentBatch(value.transaction, [value.otherRole]));
  const stored = (await db.query(`select document_id,predecessor_document_id,version_ordinal
    from public.shared_source_documents where transaction_id=$1 and source_role=$2 order by version_ordinal`,
  [value.transaction.transaction_id, value.a.sec_identity.source_role])).rows;
  assert.deepEqual(stored, [value.a, value.b, value.c].map(document => ({ document_id: document.document_id,
    predecessor_document_id: document.predecessor_document_id, version_ordinal: document.version_ordinal })));
  const locatorHead = (await db.query(`select document_id from public.shared_source_documents
    where issuer_cik=$1 and accession_number=$2 and document_name=$3 order by version_ordinal desc limit 1`,
  [value.a.sec_locator.issuer_cik, value.a.sec_locator.accession_number,
    value.a.sec_locator.document_name])).rows[0];
  assert.equal(locatorHead.document_id, value.c.document_id);
  const before = await snapshot(db);
  await write(db, value.first);
  assert.deepEqual(await snapshot(db), before);
});

test('whole existing admission replay is a zero-write no-op after a later version was committed', async t => {
  const db = await database(t);
  const value = await records();
  await write(db, { transactions: [value.transaction] });
  await write(db, value.first);
  await write(db, documentBatch(value.transaction, [value.c]));
  const replay = clone(value.first);
  for (const row of replay.documents) {
    row.metadata.predecessor_document_id = value.c.document_id;
    row.metadata.version_ordinal = 4;
    row.object_sha256 = 'f'.repeat(64);
  }
  const before = await snapshot(db);
  assert.deepEqual(await write(db, replay), { state: 'COMMITTED', admission_set_id: value.first.admissions[0].admission_set_id });
  assert.deepEqual(await snapshot(db), before);
  for (const change of [row => { row.immutable_sha256 = '0'.repeat(64); },
    row => { row.metadata.response_metadata.headers.changed = 'not the retained response'; }]) {
    const bad = clone(replay); change(bad.documents[0]);
    await assert.rejects(write(db, bad), /SHARED_SOURCE_REPLAY_CONFLICT/);
    assert.deepEqual(await snapshot(db), before);
  }
});

test('new admission cannot ignore changed history on an existing immutable document', async t => {
  const db = await database(t);
  const value = await records();
  await write(db, { transactions: [value.transaction] });
  await write(db, value.first);
  const historical = clone(value.a);
  historical.predecessor_document_id = value.b.document_id;
  historical.version_ordinal = 3;
  const before = await snapshot(db);
  await assert.rejects(write(db, documentBatch(value.transaction, [historical])), /SHARED_SOURCE_DOCUMENT_CONFLICT/);
  assert.deepEqual(await snapshot(db), before);
});

test('failed later document rolls back earlier document, locator and admission changes in one batch', async t => {
  const db = await database(t);
  const value = await records();
  await write(db, { transactions: [value.transaction] });
  await write(db, value.first);
  const broken = clone(value.d);
  broken.version_ordinal = 5;
  const before = await snapshot(db);
  await assert.rejects(write(db, documentBatch(value.transaction, [value.c, broken])), /SHARED_SOURCE_VERSION_CONFLICT/);
  assert.deepEqual(await snapshot(db), before);
});

test('document trigger rejects missing parents, stale forks, skipped ordinals and foreign parents', async t => {
  const db = await database(t);
  const value = await records();
  await write(db, { transactions: [value.transaction] });
  await write(db, { transactions: [value.foreignTransaction] });
  await write(db, documentBatch(value.foreignTransaction, [value.foreignDocument]));
  await insertLocator(db, value.a);
  const missing = clone(value.a); missing.predecessor_document_id = '9'.repeat(64);
  await assert.rejects(insertDocument(db, missing), /SHARED_SOURCE_VERSION_CONFLICT/);
  await insertDocument(db, value.a);
  await insertLocator(db, value.b);
  await insertDocument(db, value.b);
  const before = await snapshot(db);
  for (const patch of [
    { predecessor_document_id: value.a.document_id, version_ordinal: 2 },
    { predecessor_document_id: value.b.document_id, version_ordinal: 4 },
    { predecessor_document_id: value.foreignDocument.document_id, version_ordinal: 3 },
    { predecessor_document_id: null, version_ordinal: 3 }
  ]) await assert.rejects(insertDocument(db, { ...clone(value.c), ...patch }), /SHARED_SOURCE_VERSION_CONFLICT/);
  assert.deepEqual(await snapshot(db), before);
});

test('admission membership rejects missing, duplicate, non-string and foreign documents', async t => {
  const db = await database(t);
  const value = await records();
  await write(db, { transactions: [value.transaction] });
  await write(db, { transactions: [value.foreignTransaction] });
  await write(db, value.first);
  await write(db, documentBatch(value.foreignTransaction, [value.foreignDocument]));
  const before = await snapshot(db);
  for (const members of [['9'.repeat(64)], [value.a.document_id, value.a.document_id],
    [1], [{ document_id: value.a.document_id }], [value.foreignDocument.document_id], []]) {
    const admission = { ...admissionFor(value.transaction, [value.a]), document_ids: members };
    await assert.rejects(insertAdmission(db, admission), /MEMBERSHIP_INVALID|check constraint/);
    assert.deepEqual(await snapshot(db), before);
  }
});

test('RPC rejects open batches, malformed descriptors and mismatched membership without partial writes', async t => {
  const db = await database(t);
  const value = await records();
  await write(db, { transactions: [value.transaction] });
  const invalid = [null, [], {}, { transactions: [] }, { transactions: [value.transaction], extra: true },
    { ...clone(value.first), transactions: [value.transaction] }];
  const extra = clone(value.first); extra.documents[0].unexpected = true; invalid.push(extra);
  const bytes = clone(value.first); bytes.documents[0].object_byte_length = 52428801; invalid.push(bytes);
  const raw = clone(value.first); raw.documents[0].metadata.exact_response_bytes_base64 = 'eA=='; invalid.push(raw);
  const wrongMember = clone(value.first); wrongMember.admissions[0].document_ids.pop(); invalid.push(wrongMember);
  const duplicate = clone(value.first); duplicate.documents.push(clone(duplicate.documents[0])); invalid.push(duplicate);
  const before = await snapshot(db);
  for (const batch of invalid) {
    await assert.rejects(write(db, batch), /SHARED_SOURCE_|check constraint/);
    assert.deepEqual(await snapshot(db), before);
  }
});
