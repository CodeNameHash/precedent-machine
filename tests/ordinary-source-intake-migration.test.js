'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');
const { createSharedSourceCore, MemoryStore } = require('@precedent-machine/shared-source-core');
const { createOrdinarySourceIntakeRequest } = require('../lib/storylines/ordinary-source-intake-request');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { ORDINARY_SOURCE_INTAKE_JOB_SCHEMA, assertOrdinarySourceIntakeJob }
  = require('../lib/storylines/ordinary-source-intake-job');
const { createOrdinarySourcePackageJournal, assertOrdinarySourcePackageJournalRecord }
  = require('../lib/storylines/ordinary-source-package-journal');
const { createSharedSourceRecordCodec } = require('../lib/storylines/shared-source-record-codec');

const migration = name => fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', name), 'utf8');
const migrationName = '20260906111207_ordinary_source_intakes.sql';
const lineageRepairMigrationName = '20260906184259_repair_source_package_lineage_guard.sql';
const tables = ['storyline_source_intakes', 'storyline_source_intake_packages'];
const clone = value => structuredClone(value);
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const codec = createSharedSourceRecordCodec();
function resealPackage(record) {
  const body = { transaction_id: record.transaction_id, admission_set_id: record.admission_set_id,
    registry_admission_basis: record.registry_admission_basis, document_ids: record.document_ids,
    objects: record.objects, registry_batch: record.registry_batch };
  record.package_digest = hash(codec.canonicalJson(body));
  const { record_sha256: omitted, ...recordBody } = record;
  void omitted;
  record.record_sha256 = hash(codec.canonicalJson(recordBody));
  return assertOrdinarySourcePackageJournalRecord(record, {
    intake_request: record.intake_request, requested_at: record.requested_at });
}
const token = '22222222-2222-4222-8222-222222222222';
const otherToken = '33333333-3333-4333-8333-333333333333';
const host = 'source-test-host';
const binding = {
  transaction_input: { target_identity: '1000000000', transaction_anchor: {
    issuer_cik: '1000000000', accession_number: '1000000000-26-000001',
    document_role: 'MERGER_PROXY_DEFINITIVE' }, announced_transaction_ordinal: 0 },
  source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
  source_policy: { policy_id: 'synthetic-source', version: '1.0.0', digest: 'a'.repeat(64) },
  execution_policy: { policy_id: 'synthetic-execution', version: '1.0.0', digest: 'b'.repeat(64) }
};

function intake(patch = {}, selected = binding) {
  return createOrdinarySourceIntakeRequest({ request: {
    source_selection_key: 'synthetic-proxy',
    source_url: 'https://www.sec.gov/Archives/edgar/data/1000000000/100000000026000001/source.htm',
    request_nonce: '11111111-1111-4111-8111-111111111111', ...patch
  }, catalogue: { resolve: () => clone(selected) } });
}

async function database(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  for (const name of ['20260906071647_ordinary_analysis_jobs.sql',
    '20260906103108_shared_source_registry.sql', migrationName,
    lineageRepairMigrationName]) await db.exec(migration(name));
  await db.exec('set role service_role');
  return db;
}

async function rpc(db, name, types, args) {
  return (await db.query(`select public.${name}(${types.map((type, index) => `$${index + 1}::${type}`).join(',')}) as result`,
    args.map((value, index) => types[index] === 'jsonb' && value !== null
      ? JSON.stringify(value) : value))).rows[0].result;
}

async function times(db) {
  const value = (await db.query('select date_trunc(\'milliseconds\',clock_timestamp()) as now')).rows[0].now;
  const now = new Date(value).getTime();
  return { created: new Date(now - 1000).toISOString(), claimed: new Date(now).toISOString(),
    expiry: new Date(now + 10 * 60_000).toISOString() };
}

function checkedJob(row) {
  const record = { schema: ORDINARY_SOURCE_INTAKE_JOB_SCHEMA, ...clone(row),
    created_at: new Date(row.created_at).toISOString(), updated_at: new Date(row.updated_at).toISOString() };
  if (record.analysis_job_id === null) delete record.analysis_job_id;
  return assertOrdinarySourceIntakeJob(record);
}

function ensure(db, request, created, hostId = host) {
  return rpc(db, 'source_intake_ensure', ['jsonb', 'text', 'timestamptz'], [request, hostId, created]);
}
function reserve(db, timing, claimToken = token, hostId = host, worker = 'source-worker') {
  return rpc(db, 'source_intake_reserve_next', ['text', 'text', 'uuid', 'timestamptz', 'timestamptz'],
    [hostId, worker, claimToken, timing.claimed, timing.expiry]);
}
function savePackage(db, record, claimToken = token) {
  return rpc(db, 'source_intake_package_save', ['text', 'uuid', 'jsonb'],
    [record.ordinary_source_package_journal_id, claimToken, record]);
}
function confirmPackage(db, record, expectedVersion = 0, claimToken = token) {
  return rpc(db, 'source_intake_package_confirm', ['text', 'uuid', 'integer', 'jsonb'],
    [record.ordinary_source_package_journal_id, claimToken, expectedVersion, record]);
}
function writeRegistry(db, batch) {
  return rpc(db, 'shared_source_write_batch', ['jsonb'], [batch]);
}
function finish(db, request, updatedAt, { status = 'FAILED', expectedVersion = 1,
  claimToken = token, outcome = { code: 'ORDINARY_SOURCE_INTAKE_PREPARATION_FAILED' }, analysisJobId = null } = {}) {
  return rpc(db, 'source_intake_finish', ['text', 'uuid', 'bigint', 'text', 'jsonb', 'text', 'timestamptz'],
    [request.ordinary_source_intake_id, claimToken, expectedVersion, status, outcome, analysisJobId, updatedAt]);
}

async function analysisJob(db, request, patch = {}) {
  const identity = { profile_id: 'test', version: '1.0.0', contract_version: '1.0.0', digest: 'c'.repeat(64) };
  const job = createOrdinaryAnalysisJob({ request: {
    selection_key: patch.selectionKey || `intake/${request.ordinary_source_intake_id.slice(-64)}`,
    request_nonce: patch.nonce || request.public.request_nonce
  }, catalogue: { resolve: () => ({ host_id: patch.hostId || host,
    source_bundle_id: `local-source-bundle:${'d'.repeat(64)}`,
    extraction_profile_identity: identity, source_audit_profile_identity: identity,
    runner_version: 'test', provider_settings_digest: 'e'.repeat(64) }) } });
  await rpc(db, 'storyline_ensure_analysis_job', ['jsonb'], [job]);
  return job;
}
async function snapshot(db) {
  const saved = {};
  for (const table of [...tables, 'shared_source_transactions', 'shared_source_locators',
    'shared_source_documents', 'shared_source_admissions', 'storyline_analysis_jobs']) {
    saved[table] = (await db.query(`select to_jsonb(row) as value from public.${table} row
      order by to_jsonb(row)::text`)).rows.map(row => row.value);
  }
  return saved;
}

async function packageRecords(request, requestedAt) {
  class Store extends MemoryStore {
    async getDocument(id) { return [...this.documents.values()].find(row => row.document_id === id) || null; }
    async getAdmission(id) { return this.admissions.get(id) || null; }
  }
  const coreStore = new Store();
  const journalRows = new Map();
  const bodies = new Map();
  const journal = createOrdinarySourcePackageJournal({ core_store: coreStore,
    intake_request: request, requested_at: requestedAt,
    journal_store: {
      async get(id) { return journalRows.has(id) ? clone(journalRows.get(id)) : null; },
      async putIfAbsent(id, record) { if (!journalRows.has(id)) journalRows.set(id, clone(record)); },
      async compareAndSwap(id, version, record) {
        assert.equal(journalRows.get(id).version, version); journalRows.set(id, clone(record));
      }
    }, body_storage: {
      async put({ key, bytes }) {
        bodies.set(key, Buffer.from(bytes));
        return { key, sha256: hash(bytes), byte_length: bytes.length };
      },
      async read({ key }) { return Buffer.from(bodies.get(key)); }
    } });
  const core = createSharedSourceCore({ store: journal.store,
    clock: () => new Date(requestedAt), lookup: async () => [{ address: '23.62.25.91', family: 4 }],
    transport: async () => new Response('<html><body><p>One synthetic source.</p></body></html>',
      { status: 200, headers: { 'content-type': 'text/html' } }) });
  const transactionId = await core.registerTransaction(request.binding.transaction_input);
  const admissionId = await core.admitDealSources({ transaction_id: transactionId,
    sources: [{ sec_url: request.public.source_url, source_role: request.binding.source_role }] });
  const saved = clone([...journalRows.values()][0]);
  await journal.confirmCoreResult({ admission_set_id: admissionId });
  return { saved, confirmed: clone([...journalRows.values()][0]),
    transaction: clone(coreStore.transactions.get(transactionId)) };
}

async function readyFixture(t) {
  const db = await database(t);
  const timing = await times(db);
  const request = intake();
  await ensure(db, request, timing.created);
  checkedJob(await reserve(db, timing));
  const packages = await packageRecords(request, timing.created);
  await writeRegistry(db, { transactions: [packages.transaction] });
  return { db, timing, request, ...packages };
}

async function historicalFixture(t, { withPackage = false } = {}) {
  const db = await database(t);
  const now = Date.parse((await times(db)).claimed);
  const timing = { created: new Date(now - 12 * 60_000).toISOString(),
    claimed: new Date(now - 11 * 60_000).toISOString(), expiry: new Date(now - 60_000).toISOString() };
  const request = intake();
  const claim = { claim_token: token, worker_id: 'source-worker', host_id: host,
    claimed_at: timing.claimed, lease_expires_at: timing.expiry };
  // Seed an already expired historical claim; fresh writes still use the live clock checks.
  await db.exec('reset role; alter table public.storyline_source_intakes disable trigger source_intake_changes');
  try {
    await db.query(`insert into public.storyline_source_intakes
      (ordinary_source_intake_id,intake_request,host_id,status,version,created_at,updated_at)
      values($1,$2::jsonb,$3,'QUEUED',0,$4,$4)`,
    [request.ordinary_source_intake_id, JSON.stringify(request), host, timing.created]);
    await db.query(`update public.storyline_source_intakes set status='FETCH_RESERVED',version=1,
      updated_at=$1,claim=$2::jsonb where ordinary_source_intake_id=$3`,
    [timing.claimed, JSON.stringify(claim), request.ordinary_source_intake_id]);
  } finally {
    await db.exec('alter table public.storyline_source_intakes enable trigger source_intake_changes; set role service_role');
  }
  const packages = await packageRecords(request, timing.created);
  await writeRegistry(db, { transactions: [packages.transaction] });
  if (withPackage) {
    // Seed a package saved before this historical lease expired, without waiting ten minutes.
    await db.exec('reset role; alter table public.storyline_source_intake_packages disable trigger source_intake_package_changes');
    try { await savePackage(db, packages.saved); }
    finally {
      await db.exec('alter table public.storyline_source_intake_packages enable trigger source_intake_package_changes; set role service_role');
    }
  }
  return { db, timing, request, claim, ...packages };
}

test('actual intake migration installs twice and restricts tables, functions and browser roles', async t => {
  const { db, saved } = await readyFixture(t);
  await savePackage(db, saved);
  const before = await snapshot(db);
  await db.exec('reset role');
  await db.exec(migration(migrationName));
  await db.exec('set role service_role');
  assert.deepEqual(await snapshot(db), before);
  const rows = (await db.query(`select relname,relrowsecurity,
    has_table_privilege('anon',oid,'select,insert,update,delete,truncate,references,trigger') as anon_access,
    has_table_privilege('authenticated',oid,'select,insert,update,delete,truncate,references,trigger') as auth_access,
    has_table_privilege('service_role',oid,'select') as service_select,
    has_table_privilege('service_role',oid,'insert') as service_insert,
    has_table_privilege('service_role',oid,'update') as service_update,
    has_table_privilege('service_role',oid,'delete,truncate') as service_destroy
    from pg_class where relname=any($1::text[]) order by relname`, [tables])).rows;
  assert.equal(rows.length, 2);
  for (const row of rows) assert.deepEqual(row, { relname: row.relname, relrowsecurity: true,
    anon_access: false, auth_access: false, service_select: true, service_insert: true,
    service_update: true, service_destroy: false });
  const functions = (await db.query(`select p.proname,p.prosecdef,p.proconfig,
    has_function_privilege('anon',p.oid,'execute') as anon_execute,
    has_function_privilege('authenticated',p.oid,'execute') as auth_execute,
    has_function_privilege('service_role',p.oid,'execute') as service_execute
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname like 'source_intake_%'`)).rows;
  assert.ok(functions.length >= 6);
  for (const row of functions) assert.deepEqual(row, { proname: row.proname,
    prosecdef: false, proconfig: ['search_path=""'], anon_execute: false, auth_execute: false,
    service_execute: !['source_intake_guard_change', 'source_intake_package_guard'].includes(row.proname) });
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`reset role; set role ${role}`);
    for (const table of tables) await assert.rejects(db.query(`select * from public.${table}`), /permission denied/);
    await assert.rejects(savePackage(db, saved), /permission denied/);
    await db.exec('reset role; set role service_role');
  }
});

test('request nonce and complete content reuse one immutable intake and reject drift', async t => {
  const db = await database(t);
  const timing = await times(db);
  const request = intake();
  const first = checkedJob(await ensure(db, request, timing.created));
  assert.equal(first.ordinary_source_intake_id, request.ordinary_source_intake_id);
  assert.equal(first.status, 'QUEUED');
  assert.deepEqual(checkedJob(await ensure(db, request, timing.claimed)), first);
  assert.deepEqual(checkedJob(await ensure(db, request, '2000-01-01T00:00:00.000Z')), first);
  const before = await snapshot(db);
  const changedUrl = intake({ source_url: request.public.source_url.replace('source.htm', 'other.htm') });
  const changedPolicy = intake({}, { ...binding, execution_policy: { ...binding.execution_policy, digest: 'f'.repeat(64) } });
  for (const changed of [changedUrl, changedPolicy]) {
    assert.equal(changed.ordinary_source_intake_id, request.ordinary_source_intake_id);
    await assert.rejects(ensure(db, changed, timing.created), /SOURCE_INTAKE_REQUEST_CONFLICT/);
  }
  await assert.rejects(ensure(db, request, timing.created, 'other-host'), /SOURCE_INTAKE_REQUEST_CONFLICT/);
  assert.deepEqual(await snapshot(db), before);
});

test('a new request cannot be created with an old or future timestamp', async t => {
  const db = await database(t);
  const timing = await times(db);
  const before = await snapshot(db);
  for (const offset of [-60_000, 60_000]) {
    await assert.rejects(ensure(db, intake(), new Date(Date.parse(timing.claimed) + offset).toISOString()),
      /SOURCE_INTAKE_CREATED_AT_INVALID/);
    assert.deepEqual(await snapshot(db), before);
  }
});

test('a fresh reservation is granted once, retains its token and cannot claim another intake on retry', async t => {
  const db = await database(t);
  const timing = await times(db);
  const first = intake();
  const second = intake({ request_nonce: '44444444-4444-4444-8444-444444444444' });
  await ensure(db, first, timing.created);
  await ensure(db, second, timing.claimed);
  const reserved = checkedJob(await reserve(db, timing));
  assert.equal(reserved.ordinary_source_intake_id, first.ordinary_source_intake_id);
  assert.equal(reserved.status, 'FETCH_RESERVED');
  assert.equal(reserved.version, 1);
  assert.equal(reserved.claim.claim_token, token);
  const before = await snapshot(db);
  await assert.rejects(reserve(db, timing), /SOURCE_INTAKE_CLAIM_ALREADY_USED/);
  assert.deepEqual(await snapshot(db), before);
  const next = checkedJob(await reserve(db, timing, otherToken));
  assert.equal(next.ordinary_source_intake_id, second.ordinary_source_intake_id);
  assert.equal(await reserve(db, timing, '55555555-5555-4555-8555-555555555555'), null);
});

test('reservation rejects the wrong host, stale clocks and unsafe lease lengths without changing state', async t => {
  const db = await database(t);
  const timing = await times(db);
  await ensure(db, intake(), timing.created);
  const before = await snapshot(db);
  assert.equal(await reserve(db, timing, token, 'other-host'), null);
  const claimed = Date.parse(timing.claimed);
  for (const patch of [
    { claimed: new Date(claimed - 60_000).toISOString() },
    { claimed: new Date(claimed + 60_000).toISOString() },
    { expiry: timing.claimed },
    { expiry: new Date(claimed + 60_000).toISOString() },
    { expiry: new Date(claimed + 2 * 60 * 60_000).toISOString() },
    { claimed: new Date(claimed - 20_000).toISOString(),
      expiry: new Date(claimed + 5 * 60_000 - 1000).toISOString() },
    { claimed: new Date(claimed + 20_000).toISOString(),
      expiry: new Date(claimed + 60 * 60_000 + 1000).toISOString() }
  ]) await assert.rejects(reserve(db, { ...timing, ...patch }), /SOURCE_INTAKE_CLAIM_INVALID/);
  await assert.rejects(reserve(db, timing, token, host, 'invalid worker'), /SOURCE_INTAKE_CLAIM_INVALID/);
  assert.deepEqual(await snapshot(db), before);
});

test('intake request and host are immutable and a reserved fetch cannot be requeued or renewed', async t => {
  const { db, request } = await readyFixture(t);
  const before = await snapshot(db);
  for (const query of [
    "update public.storyline_source_intakes set host_id='another-host',version=version+1",
    "update public.storyline_source_intakes set intake_request=jsonb_set(intake_request,'{request_digest}',to_jsonb(repeat('f',64))),version=version+1",
    "update public.storyline_source_intakes set status='QUEUED',version=version+1",
    "update public.storyline_source_intakes set version=version+1",
    "update public.storyline_source_intakes set claim=jsonb_set(claim,'{worker_id}','\"other-worker\"'::jsonb),version=version+1"
  ]) await assert.rejects(db.exec(query), /SOURCE_INTAKE_|check constraint/);
  await db.exec('reset role');
  await assert.rejects(db.exec('delete from public.storyline_source_intakes'), /SOURCE_INTAKE_IMMUTABLE/);
  assert.deepEqual(await snapshot(db), before);
  assert.equal(before.storyline_source_intakes[0].intake_request.ordinary_source_intake_id,
    request.ordinary_source_intake_id);
});

test('saved package is bound to one intake and claim and exact repeat makes no registry write', async t => {
  const { db, saved } = await readyFixture(t);
  const before = await snapshot(db);
  await assert.rejects(savePackage(db, saved, otherToken), /SOURCE_INTAKE_CLAIM_INVALID/);
  const wrongTime = clone(saved); wrongTime.requested_at = new Date(Date.parse(saved.requested_at) - 1000).toISOString();
  await assert.rejects(savePackage(db, wrongTime), /SOURCE_INTAKE_PACKAGE_BINDING_INVALID/);
  assert.deepEqual(await snapshot(db), before);
  assert.deepEqual(await savePackage(db, saved), saved);
  const committed = await snapshot(db);
  assert.deepEqual(await savePackage(db, saved), saved);
  assert.deepEqual(await snapshot(db), committed);
  assert.equal(committed.shared_source_documents.length, 0);
  assert.equal(committed.shared_source_admissions.length, 0);
  const changed = clone(saved); changed.package_digest = 'f'.repeat(64);
  await assert.rejects(savePackage(db, changed), /SOURCE_INTAKE_PACKAGE_CONFLICT/);
  assert.deepEqual(await snapshot(db), committed);
});

test('confirmation requires matching committed source rows and preserves immutable package contents', async t => {
  const { db, saved, confirmed, transaction } = await readyFixture(t);
  await savePackage(db, saved);
  let before = await snapshot(db);
  await assert.rejects(confirmPackage(db, confirmed), /SOURCE_INTAKE_PACKAGE_REGISTRY_MISMATCH/);
  assert.deepEqual(await snapshot(db), before);
  await writeRegistry(db, { transactions: [transaction] });
  await writeRegistry(db, saved.registry_batch);
  before = await snapshot(db);
  await assert.rejects(confirmPackage(db, confirmed, 1), /SOURCE_INTAKE_PACKAGE_VERSION_CONFLICT/);
  await assert.rejects(confirmPackage(db, confirmed, 0, otherToken), /SOURCE_INTAKE_CLAIM_INVALID/);
  const changed = clone(confirmed); changed.package_digest = 'f'.repeat(64);
  await assert.rejects(confirmPackage(db, changed), /SOURCE_INTAKE_PACKAGE_IMMUTABLE/);
  assert.deepEqual(await snapshot(db), before);
  assert.deepEqual(await confirmPackage(db, confirmed), confirmed);
  const complete = await snapshot(db);
  for (const expectedVersion of [null, 1, 999]) {
    await assert.rejects(confirmPackage(db, confirmed, expectedVersion),
      /SOURCE_INTAKE_PACKAGE_VERSION_CONFLICT/);
    assert.deepEqual(await snapshot(db), complete);
  }
  assert.deepEqual(await confirmPackage(db, confirmed), confirmed);
  assert.deepEqual(await snapshot(db), complete);
  await assert.rejects(confirmPackage(db, saved), /SOURCE_INTAKE_PACKAGE_VERSION_CONFLICT/);
  await db.exec('reset role');
  await assert.rejects(db.exec('delete from public.storyline_source_intake_packages'), /SOURCE_INTAKE_PACKAGE_IMMUTABLE/);
  assert.deepEqual(await snapshot(db), complete);
});

test('a new source package cannot confirm against different stored document lineage', async t => {
  const { db, saved, confirmed } = await readyFixture(t);
  const actualRegistry = clone(saved.registry_batch);
  saved.registry_batch.documents[0].metadata.version_ordinal = 2;
  confirmed.registry_batch.documents[0].metadata.version_ordinal = 2;
  resealPackage(saved); resealPackage(confirmed);
  await savePackage(db, saved);
  await writeRegistry(db, actualRegistry);
  const before = await snapshot(db);
  await assert.rejects(confirmPackage(db, confirmed), /SOURCE_INTAKE_PACKAGE_REGISTRY_MISMATCH/);
  assert.deepEqual(await snapshot(db), before);
});

test('forward migration repairs an already installed source package constraint and guard', async t => {
  const { db, saved, confirmed } = await readyFixture(t);
  await db.exec(`reset role;
    alter table public.storyline_source_intake_packages
    drop constraint source_intake_package_shape;
    alter table public.storyline_source_intake_packages
    add constraint source_intake_package_shape check (record ? 'schema');
    create or replace function public.source_intake_package_guard()
    returns trigger language plpgsql security invoker set search_path = '' as $$
    begin return new; end;
    $$;`);
  await db.exec(migration(lineageRepairMigrationName));
  await db.exec('set role service_role');

  const malformed = clone(saved);
  delete malformed.registry_admission_basis;
  await assert.rejects(savePackage(db, malformed), /source_intake_package_shape/);

  const actualRegistry = clone(saved.registry_batch);
  saved.registry_batch.documents[0].metadata.version_ordinal = 2;
  confirmed.registry_batch.documents[0].metadata.version_ordinal = 2;
  resealPackage(saved); resealPackage(confirmed);
  await savePackage(db, saved);
  await writeRegistry(db, actualRegistry);
  const before = await snapshot(db);
  await assert.rejects(confirmPackage(db, confirmed), /SOURCE_INTAKE_PACKAGE_REGISTRY_MISMATCH/);
  assert.deepEqual(await snapshot(db), before);
});

test('forward migration refuses legacy package rows without inferring their lineage basis', async t => {
  const { db, saved } = await readyFixture(t);
  await db.exec(`reset role;
    alter table public.storyline_source_intake_packages
    drop constraint source_intake_package_shape;
    alter table public.storyline_source_intake_packages
    add constraint source_intake_package_shape check (record ? 'schema');
    create or replace function public.source_intake_package_guard()
    returns trigger language plpgsql security invoker set search_path = '' as $$
    begin return new; end;
    $$;
    set role service_role;`);
  const legacy = clone(saved);
  delete legacy.registry_admission_basis;
  assert.deepEqual(await savePackage(db, legacy), legacy);
  await db.exec('reset role');
  const before = await snapshot(db);
  const definitions = await db.query(`select c.oid::regclass::text as relation,
      pg_get_constraintdef(c.oid) as definition
    from pg_constraint c where c.conname = 'source_intake_package_shape'
    union all
    select 'source_intake_package_guard', pg_get_functiondef(
      'public.source_intake_package_guard()'::regprocedure)`);
  await assert.rejects(db.exec(migration(lineageRepairMigrationName)),
    /SOURCE_INTAKE_PACKAGE_LINEAGE_MIGRATION_REQUIRES_EMPTY_TABLE/);
  assert.deepEqual(await snapshot(db), before);
  assert.deepEqual(await db.query(`select c.oid::regclass::text as relation,
      pg_get_constraintdef(c.oid) as definition
    from pg_constraint c where c.conname = 'source_intake_package_shape'
    union all
    select 'source_intake_package_guard', pg_get_functiondef(
      'public.source_intake_package_guard()'::regprocedure)`), definitions);
});

test('only an already complete admission can use the whole-admission lineage exception', async t => {
  const { db, saved, confirmed } = await readyFixture(t);
  const actualRegistry = clone(saved.registry_batch);
  saved.registry_admission_basis = 'WHOLE_EXISTING_ADMISSION';
  confirmed.registry_admission_basis = 'WHOLE_EXISTING_ADMISSION';
  saved.registry_batch.documents[0].metadata.version_ordinal = 2;
  confirmed.registry_batch.documents[0].metadata.version_ordinal = 2;
  resealPackage(saved); resealPackage(confirmed);
  let before = await snapshot(db);
  await assert.rejects(savePackage(db, saved), /SOURCE_INTAKE_PACKAGE_REGISTRY_MISMATCH/);
  assert.deepEqual(await snapshot(db), before);
  await writeRegistry(db, actualRegistry);
  await savePackage(db, saved);
  before = await snapshot(db);
  assert.deepEqual(await confirmPackage(db, confirmed), confirmed);
  const after = await snapshot(db);
  assert.deepEqual(after.shared_source_documents, before.shared_source_documents);
  assert.deepEqual(after.shared_source_admissions, before.shared_source_admissions);
});

test('a source admission already present at package save cannot be labelled new', async t => {
  const { db, saved } = await readyFixture(t);
  await writeRegistry(db, saved.registry_batch);
  const before = await snapshot(db);
  await assert.rejects(savePackage(db, saved), /SOURCE_INTAKE_PACKAGE_REGISTRY_MISMATCH/);
  assert.deepEqual(await snapshot(db), before);
  saved.registry_admission_basis = 'WHOLE_EXISTING_ADMISSION';
  resealPackage(saved);
  assert.deepEqual(await savePackage(db, saved), saved);
});

test('package save rejects malformed identity and body descriptors atomically', async t => {
  const { db, saved } = await readyFixture(t);
  const before = await snapshot(db);
  for (const mutate of [
    value => { value.extra = true; },
    value => { delete value.registry_admission_basis; },
    value => { value.registry_admission_basis = 'UNKNOWN'; },
    value => { value.registry_admission_basis = null; },
    value => { value.document_ids[0] = 123; },
    value => { value.objects[0] = null; },
    value => { value.objects[0].byte_length = -1; },
    value => { value.registry_batch.documents[0] = null; },
    value => { value.registry_batch.documents[0].object_sha256 = 'invalid'; },
    value => { value.registry_batch.documents[0].metadata.transaction_id = 'f'.repeat(64); },
    value => {
      const metadata = value.registry_batch.documents[0].metadata;
      metadata.sec_locator.accession_number = 123;
      metadata.sec_identity.accession_number = 123;
    },
    value => {
      const metadata = value.registry_batch.documents[0].metadata;
      metadata.sec_locator.document_name = 123;
      metadata.sec_identity.document_name = 123;
    },
    value => {
      const metadata = value.registry_batch.documents[0].metadata;
      metadata.sec_locator.extra = true;
      metadata.sec_identity.extra = true;
    },
    value => { value.registry_batch.documents[0].metadata.extra = 'x'.repeat(1048576); }
  ]) {
    const malformed = clone(saved); mutate(malformed);
    await assert.rejects(savePackage(db, malformed), /SOURCE_INTAKE_|check constraint/);
    assert.deepEqual(await snapshot(db), before);
  }
});

test('a valid package for another transaction cannot bind to this intake under the same issuer', async t => {
  const { db, request, timing } = await readyFixture(t);
  const foreignRequest = intake({}, { ...binding, transaction_input: {
    ...binding.transaction_input, announced_transaction_ordinal: 1 } });
  const foreign = await packageRecords(foreignRequest, timing.created);
  await writeRegistry(db, { transactions: [foreign.transaction] });
  const record = clone(foreign.saved);
  record.intake_request = clone(request);
  const { record_sha256: omitted, ...body } = record;
  record.record_sha256 = hash(createSharedSourceRecordCodec().canonicalJson(body));
  const before = await snapshot(db);
  await assert.rejects(savePackage(db, record), /SOURCE_INTAKE_|check constraint/);
  assert.deepEqual(await snapshot(db), before);
});

test('intake request rejects malformed closed server bindings before reservation', async t => {
  const db = await database(t);
  const timing = await times(db);
  const request = intake();
  const before = await snapshot(db);
  for (const mutate of [
    value => { value.binding = {}; },
    value => { value.binding.extra = true; },
    value => { value.binding.transaction_input.target_identity = 1000000000; },
    value => { value.binding.expected_source_roles = []; },
    value => { value.binding.source_policy.digest = 'not-a-digest'; }
  ]) {
    const malformed = clone(request); mutate(malformed);
    await assert.rejects(ensure(db, malformed, timing.created), /SOURCE_INTAKE_|check constraint/);
    assert.deepEqual(await snapshot(db), before);
  }
});

test('finish checks claim, version, status and fixed outcome, then repeats exactly without writing', async t => {
  const { db, request } = await readyFixture(t);
  const updatedAt = (await times(db)).claimed;
  const before = await snapshot(db);
  for (const offset of [-60_000, 60_000]) {
    await assert.rejects(finish(db, request, new Date(Date.parse(updatedAt) + offset).toISOString()),
      /SOURCE_INTAKE_FINISH_INVALID/);
    assert.deepEqual(await snapshot(db), before);
  }
  for (const patch of [{ claimToken: otherToken }, { expectedVersion: 0 }, { status: 'QUEUED' },
    { outcome: { code: 'arbitrary sensitive text' } },
    { outcome: { code: 'ORDINARY_SOURCE_INTAKE_PREPARATION_FAILED', detail: 'private' } }]) {
    await assert.rejects(finish(db, request, updatedAt, patch), /SOURCE_INTAKE_|check constraint/);
    assert.deepEqual(await snapshot(db), before);
  }
  const completed = checkedJob(await finish(db, request, updatedAt));
  assert.equal(completed.status, 'FAILED');
  assert.equal(completed.version, 2);
  assert.equal(completed.claim.claim_token, token);
  const done = await snapshot(db);
  assert.deepEqual(checkedJob(await finish(db, request, updatedAt)), completed);
  assert.deepEqual(await snapshot(db), done);
  await assert.rejects(finish(db, request, updatedAt,
    { outcome: { code: 'ORDINARY_SOURCE_INTAKE_SOURCE_REFUSED' } }), /SOURCE_INTAKE_VERSION_CONFLICT/);
  assert.deepEqual(await snapshot(db), done);
});

test('delayed exact terminal retry is accepted outside the fresh timestamp window', async t => {
  const { db, request, timing } = await historicalFixture(t);
  const completedAt = new Date(Date.parse(timing.expiry) - 1000).toISOString();
  const outcome = { code: 'ORDINARY_SOURCE_INTAKE_PREPARATION_FAILED' };
  await db.exec('reset role; alter table public.storyline_source_intakes disable trigger source_intake_changes');
  try {
    await db.query(`update public.storyline_source_intakes set status='FAILED',version=2,
      updated_at=$1,outcome=$2::jsonb where ordinary_source_intake_id=$3`,
    [completedAt, JSON.stringify(outcome), request.ordinary_source_intake_id]);
  } finally {
    await db.exec('alter table public.storyline_source_intakes enable trigger source_intake_changes; set role service_role');
  }
  const before = await snapshot(db);
  const result = checkedJob(await finish(db, request, completedAt));
  assert.equal(result.updated_at, completedAt);
  assert.equal(result.version, 2);
  assert.deepEqual(await snapshot(db), before);
  await assert.rejects(finish(db, request, completedAt,
    { outcome: { code: 'ORDINARY_SOURCE_INTAKE_SOURCE_REFUSED' } }), /SOURCE_INTAKE_FINISH_INVALID/);
  assert.deepEqual(await snapshot(db), before);
});

test('an expired reservation cannot save a new package or finish directly, but can record recovery', async t => {
  const { db, request, saved } = await historicalFixture(t);
  const now = (await times(db)).claimed;
  const before = await snapshot(db);
  await assert.rejects(savePackage(db, saved), /SOURCE_INTAKE_PACKAGE_RESERVATION_INVALID/);
  await assert.rejects(finish(db, request, now), /SOURCE_INTAKE_LEASE_EXPIRED/);
  assert.deepEqual(await snapshot(db), before);
  const outcome = { code: 'ORDINARY_SOURCE_INTAKE_LEASE_EXPIRED' };
  const recovered = checkedJob(await finish(db, request, now, { status: 'RECOVERY_REQUIRED', outcome }));
  assert.equal(recovered.version, 2);
  assert.equal(recovered.claim.claim_token, token);
  assert.equal(await reserve(db, await times(db), otherToken), null);
  await assert.rejects(savePackage(db, saved), /SOURCE_INTAKE_PACKAGE_RESERVATION_INVALID/);
  const result = checkedJob(await finish(db, request, now, { expectedVersion: 2 }));
  assert.equal(result.status, 'FAILED');
  assert.equal(result.version, 3);
  assert.deepEqual(result.claim, recovered.claim);
});

test('live claims cannot falsely claim expiry while uncertain recovery retains the original token', async t => {
  const { db, request } = await readyFixture(t);
  const now = (await times(db)).claimed;
  const before = await snapshot(db);
  await assert.rejects(finish(db, request, now, { status: 'RECOVERY_REQUIRED',
    outcome: { code: 'ORDINARY_SOURCE_INTAKE_LEASE_EXPIRED' } }), /SOURCE_INTAKE_NOT_EXPIRED/);
  assert.deepEqual(await snapshot(db), before);
  const result = checkedJob(await finish(db, request, now, { status: 'RECOVERY_REQUIRED',
    outcome: { code: 'ORDINARY_SOURCE_INTAKE_FETCH_UNCERTAIN' } }));
  assert.equal(result.version, 2);
  assert.equal(result.claim.claim_token, token);
  assert.equal(await reserve(db, await times(db), otherToken), null);
});

test('a saved package confirms after expiry and recovery without replacing its object or capture', async t => {
  const { db, request, saved, confirmed, transaction } = await historicalFixture(t, { withPackage: true });
  await writeRegistry(db, { transactions: [transaction] });
  await writeRegistry(db, saved.registry_batch);
  const now = (await times(db)).claimed;
  await finish(db, request, now, { status: 'RECOVERY_REQUIRED',
    outcome: { code: 'ORDINARY_SOURCE_INTAKE_LEASE_EXPIRED' } });
  const before = await snapshot(db);
  await assert.rejects(confirmPackage(db, confirmed, 0, otherToken), /SOURCE_INTAKE_CLAIM_INVALID/);
  assert.deepEqual(await snapshot(db), before);
  assert.deepEqual(await confirmPackage(db, confirmed), confirmed);
  const after = await snapshot(db);
  for (const table of ['storyline_source_intakes', 'shared_source_transactions', 'shared_source_locators',
    'shared_source_documents', 'shared_source_admissions']) assert.deepEqual(after[table], before[table]);
  assert.deepEqual(after.storyline_source_intake_packages[0].record.objects, saved.objects);
  assert.deepEqual(after.storyline_source_intake_packages[0].record.registry_batch, saved.registry_batch);
});

test('analysis linking requires confirmed admission and exact dynamic selection, original nonce and host', async t => {
  const { db, request, saved, confirmed, transaction } = await readyFixture(t);
  const now = (await times(db)).claimed;
  await db.exec('begin');
  try {
    const job = await analysisJob(db, request);
    await assert.rejects(finish(db, request, now, { status: 'ANALYSIS_ENQUEUED', outcome: null,
      analysisJobId: job.ordinary_analysis_job_id }), /SOURCE_INTAKE_ADMISSION_NOT_CONFIRMED/);
  } finally { await db.exec('rollback'); }
  await savePackage(db, saved);
  await writeRegistry(db, { transactions: [transaction] });
  await writeRegistry(db, saved.registry_batch);
  await confirmPackage(db, confirmed);
  const before = await snapshot(db);
  for (const patch of [{ selectionKey: request.public.source_selection_key },
    { nonce: '44444444-4444-4444-8444-444444444444' }, { hostId: 'other-host' }]) {
    await db.exec('begin');
    try {
      const job = await analysisJob(db, request, patch);
      await assert.rejects(finish(db, request, now, { status: 'ANALYSIS_ENQUEUED', outcome: null,
        analysisJobId: job.ordinary_analysis_job_id }), /SOURCE_INTAKE_ANALYSIS_BINDING_INVALID/);
    } finally { await db.exec('rollback'); }
    assert.deepEqual(await snapshot(db), before);
  }
  const job = await analysisJob(db, request);
  const completed = checkedJob(await finish(db, request, now, { status: 'ANALYSIS_ENQUEUED', outcome: null,
    analysisJobId: job.ordinary_analysis_job_id }));
  assert.equal(completed.analysis_job_id, job.ordinary_analysis_job_id);
  assert.equal(completed.version, 2);
  const done = await snapshot(db);
  assert.deepEqual(checkedJob(await finish(db, request, now, { status: 'ANALYSIS_ENQUEUED', outcome: null,
    analysisJobId: job.ordinary_analysis_job_id })), completed);
  assert.deepEqual(await snapshot(db), done);
  assert.equal(done.storyline_analysis_jobs.length, 1);
});

test('direct service updates cannot bypass fresh reservation time and lease bounds', async t => {
  const db = await database(t);
  const timing = await times(db);
  const request = intake();
  await ensure(db, request, timing.created);
  const before = await snapshot(db);
  const claimed = Date.parse(timing.claimed);
  for (const [claimedAt, expiry] of [
    [timing.claimed, new Date(claimed + 60_000).toISOString()],
    [new Date(claimed + 60_000).toISOString(), timing.expiry],
    [timing.claimed, new Date(claimed + 2 * 60 * 60_000).toISOString()]
  ]) {
    const claim = { claim_token: token, worker_id: 'source-worker', host_id: host,
      claimed_at: claimedAt, lease_expires_at: expiry };
    await assert.rejects(db.query(`update public.storyline_source_intakes set status='FETCH_RESERVED',
      version=1,updated_at=$1,claim=$2::jsonb where ordinary_source_intake_id=$3`,
    [claimedAt, JSON.stringify(claim), request.ordinary_source_intake_id]), /SOURCE_INTAKE_|check constraint/);
    assert.deepEqual(await snapshot(db), before);
  }
});

test('direct service updates cannot report expired recovery before the lease ends', async t => {
  const { db, request } = await readyFixture(t);
  const now = (await times(db)).claimed;
  const before = await snapshot(db);
  await assert.rejects(db.query(`update public.storyline_source_intakes set status='RECOVERY_REQUIRED',
    version=2,updated_at=$1,outcome=$2::jsonb where ordinary_source_intake_id=$3`,
  [now, JSON.stringify({ code: 'ORDINARY_SOURCE_INTAKE_LEASE_EXPIRED' }), request.ordinary_source_intake_id]),
  /SOURCE_INTAKE_|check constraint/);
  assert.deepEqual(await snapshot(db), before);
});

test('direct service updates cannot finish an expired reservation without recording recovery', async t => {
  const { db, request } = await historicalFixture(t);
  const now = (await times(db)).claimed;
  const before = await snapshot(db);
  await assert.rejects(db.query(`update public.storyline_source_intakes set status='FAILED',
    version=2,updated_at=$1,outcome=$2::jsonb where ordinary_source_intake_id=$3`,
  [now, JSON.stringify({ code: 'ORDINARY_SOURCE_INTAKE_PREPARATION_FAILED' }), request.ordinary_source_intake_id]),
  /SOURCE_INTAKE_|check constraint/);
  assert.deepEqual(await snapshot(db), before);
});

test('direct service updates cannot link analysis without confirmed package and exact intake scope', async t => {
  const { db, request, saved, confirmed } = await readyFixture(t);
  const now = (await times(db)).claimed;
  const update = jobId => db.query(`update public.storyline_source_intakes set status='ANALYSIS_ENQUEUED',
    version=2,updated_at=$1,analysis_job_id=$2 where ordinary_source_intake_id=$3`,
  [now, jobId, request.ordinary_source_intake_id]);
  const before = await snapshot(db);
  await db.exec('begin');
  try {
    const job = await analysisJob(db, request);
    await assert.rejects(update(job.ordinary_analysis_job_id), /SOURCE_INTAKE_|check constraint/);
  } finally { await db.exec('rollback'); }
  assert.deepEqual(await snapshot(db), before);
  await savePackage(db, saved);
  await writeRegistry(db, saved.registry_batch);
  await confirmPackage(db, confirmed);
  const savedState = await snapshot(db);
  for (const patch of [{ selectionKey: request.public.source_selection_key },
    { nonce: '44444444-4444-4444-8444-444444444444' }, { hostId: 'other-host' }]) {
    await db.exec('begin');
    try {
      const job = await analysisJob(db, request, patch);
      await assert.rejects(update(job.ordinary_analysis_job_id), /SOURCE_INTAKE_|check constraint/);
    } finally { await db.exec('rollback'); }
    assert.deepEqual(await snapshot(db), savedState);
  }
});
