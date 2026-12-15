'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { deriveOrdinaryAnalysisResultReceiptId }
  = require('../lib/server/ordinary-analysis-result-package');
const { DERIVATION_VERSION_1_1, DERIVATION_DIGEST_1_1,
  DERIVATION_VERSION_1_2, DERIVATION_DIGEST_1_2 }
  = require('../lib/server/ordinary-analysis-serving-artifact');
const { createOrdinaryAnalysisServingAttachment }
  = require('../lib/server/ordinary-analysis-serving-attachment');

const migrationDirectory = path.join(__dirname, '..', 'supabase', 'migrations');
const baseMigrations = [
  '20260906071647_ordinary_analysis_jobs.sql',
  '20260906103108_shared_source_registry.sql',
  '20260906111207_ordinary_source_intakes.sql',
  '20260906153142_bind_ordinary_analysis_assessment_partition.sql',
  '20260906231333_ordinary_analysis_failed_job_recovery.sql',
  '20260907225213_ordinary_analysis_serving_attachments.sql',
  '20260910125817_combined_ordinary_analysis_storage.sql'
];
const migration = '20260912213427_versioned_ordinary_analysis_serving_attachments.sql';
const downMigration = '20260912213427_versioned_ordinary_analysis_serving_attachments_down';
const hex = digit => digit.repeat(64);

async function database() {
  const db = new PGlite();
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  for (const file of baseMigrations) {
    await db.exec(fs.readFileSync(path.join(migrationDirectory, file), 'utf8'));
  }
  return db;
}

function binding() {
  return { host_id: 'test-host', source_bundle_id: `local-source-bundle:${hex('1')}`,
    combined_source_bundle_id: `combined-local-source-bundle:${hex('2')}`,
    extraction_profile_identity: { profile_id: 'process', version: '2.0.0',
      contract_version: 'process/2.0.0', digest: hex('3') },
    source_audit_profile_identity: { profile_id: 'audit', version: '2.1.0',
      contract_version: 'audit/2.1.0', digest: hex('4') },
    runner_version: 'runner/1.0.0', provider_settings_digest: hex('5'),
    assessment_partition: 'DEVELOPMENT' };
}

async function readyJob(db) {
  const queued = createOrdinaryAnalysisJob({ request: { selection_key: 'versioned-serving',
    request_nonce: '11111111-1111-4111-8111-111111111111' }, catalogue: { resolve: binding },
  clock: () => '2026-09-12T20:00:00.000Z' });
  await db.query('select public.storyline_ensure_analysis_job($1::jsonb)',
    [JSON.stringify(queued)]);
  const outcome = { analysis_run_id: `analysis-run:${hex('6')}`,
    analysis_snapshot_id: `analysis-snapshot:${hex('7')}`,
    candidate_source_audit_id: `candidate-source-audit:${hex('8')}`,
    completed_source_units: 229, total_source_units: 229 };
  await db.query(`update public.storyline_analysis_jobs set status='READY', version=1,
    updated_at='2026-09-12T20:01:00.000Z', outcome=$2::jsonb
    where ordinary_analysis_job_id=$1`, [queued.ordinary_analysis_job_id,
    JSON.stringify(outcome)]);
  return { ...queued, status: 'READY', version: 1,
    updated_at: '2026-09-12T20:01:00.000Z', outcome };
}

function files() {
  return [
    { relative_path: 'local-source-bundle.json', byte_length: 100, sha256: hex('9') },
    { relative_path: 'combined-source-bundle.json', byte_length: 110, sha256: hex('a') },
    { relative_path: 'prior/one/local-source-bundle.json', byte_length: 120, sha256: hex('b') },
    { relative_path: 'analysis/phase1a-analysis.json', byte_length: 200, sha256: hex('c') },
    { relative_path: 'analysis/candidate-source-audit.json', byte_length: 300,
      sha256: hex('d') }
  ];
}

function attachment(job, version, digest, marker) {
  const packageFiles = files();
  const authority = { schema: 'storylines-ordinary-analysis-serving-authority/1.0.0',
    ordinary_analysis_job_id: job.ordinary_analysis_job_id, job_version: job.version,
    request_binding: structuredClone(job.request.binding), ready_outcome: structuredClone(job.outcome),
    derivation_version: version, derivation_digest: digest, package_files: packageFiles };
  return createOrdinaryAnalysisServingAttachment({ job, authority,
    result_package_receipt_id: deriveOrdinaryAnalysisResultReceiptId({ job,
      files: packageFiles }),
    manifest_descriptor: { serving_manifest_id:
      `ordinary-analysis-serving-manifest:${marker.repeat(64)}`, byte_length: 4096,
    sha256: marker.repeat(64) } });
}

async function install(db, value) {
  return (await db.query(
    'select public.storyline_install_analysis_serving_attachment($1::jsonb) value',
    [JSON.stringify(value)])).rows[0].value;
}

async function read(db, job) {
  return (await db.query(
    'select public.storyline_read_analysis_serving_attachment($1,$2) value',
    [job.ordinary_analysis_job_id, job.version])).rows[0].value;
}

async function upgrade(db) {
  await db.exec(fs.readFileSync(path.join(migrationDirectory, migration), 'utf8'));
}

test('upgrade preserves the exact prior attachment and appends one current 1.2 generation',
  async t => {
    const db = await database(); t.after(() => db.close());
    const job = await readyJob(db);
    const prior = attachment(job, DERIVATION_VERSION_1_1, DERIVATION_DIGEST_1_1, 'e');
    await install(db, prior);
    const priorRow = (await db.query(`select attachment_id,ordinary_analysis_job_id,job_version,
      result_package_receipt_id,serving_manifest_id,manifest_byte_length,manifest_sha256,attachment,
      attachment::text attachment_text
      from public.storyline_analysis_serving_attachments`)).rows[0];
    await upgrade(db);
    const preserved = (await db.query(`select attachment_id,ordinary_analysis_job_id,job_version,
      result_package_receipt_id,serving_manifest_id,manifest_byte_length,manifest_sha256,attachment,
      attachment::text attachment_text,
      attachment_generation from public.storyline_analysis_serving_attachments`)).rows[0];
    assert.deepEqual({ ...preserved, attachment_generation: undefined },
      { ...priorRow, attachment_generation: undefined });
    assert.equal(preserved.attachment_generation, 1);
    const current = attachment(job, DERIVATION_VERSION_1_2, DERIVATION_DIGEST_1_2, 'f');
    assert.deepEqual(await install(db, current), current);
    assert.deepEqual(await read(db, job), current);
    assert.deepEqual(await install(db, structuredClone(current)), current);
    const history = (await db.query(`select attachment_generation,attachment
      from public.storyline_analysis_serving_attachments
      where ordinary_analysis_job_id=$1 order by attachment_generation`,
    [job.ordinary_analysis_job_id])).rows;
    assert.deepEqual(history, [{ attachment_generation: 1, attachment: prior },
      { attachment_generation: 2, attachment: current }]);
  });

test('same-version conflicts and downgrades cannot change the current attachment', async t => {
  const db = await database(); t.after(() => db.close());
  const job = await readyJob(db); await upgrade(db);
  const first = attachment(job, DERIVATION_VERSION_1_1, DERIVATION_DIGEST_1_1, 'e');
  const firstConflict = attachment(job, DERIVATION_VERSION_1_1, DERIVATION_DIGEST_1_1, 'f');
  const current = attachment(job, DERIVATION_VERSION_1_2, DERIVATION_DIGEST_1_2, '1');
  const currentConflict = attachment(job, DERIVATION_VERSION_1_2, DERIVATION_DIGEST_1_2, '2');
  await install(db, first);
  await assert.rejects(install(db, firstConflict), /SERVING_ATTACHMENT_CONFLICT/);
  await install(db, current);
  for (const rejected of [first, firstConflict, currentConflict]) {
    await assert.rejects(install(db, rejected), /SERVING_ATTACHMENT_CONFLICT/);
  }
  assert.deepEqual(await read(db, job), current);
  assert.equal((await db.query(`select count(*)::integer count
    from public.storyline_analysis_serving_attachments`)).rows[0].count, 2);
  await assert.rejects(db.query(`update public.storyline_analysis_serving_attachments
    set attachment_generation=3 where attachment_id=$1`, [first.attachment_id]),
  /SERVING_ATTACHMENT_IMMUTABLE/);
  await assert.rejects(db.query(`delete from public.storyline_analysis_serving_attachments
    where attachment_id=$1`, [first.attachment_id]), /SERVING_ATTACHMENT_IMMUTABLE/);
});

test('invalid 1.2 authority and stale job binding fail atomically', async t => {
  const db = await database(); t.after(() => db.close());
  const job = await readyJob(db); await upgrade(db);
  const valid = attachment(job, DERIVATION_VERSION_1_2, DERIVATION_DIGEST_1_2, 'e');
  const invalid = structuredClone(valid);
  invalid.authority.derivation_digest = hex('0');
  assert.equal((await db.query(
    'select public.storyline_analysis_serving_attachment_valid($1::jsonb) value',
  [JSON.stringify(invalid)])).rows[0].value, false);
  await assert.rejects(install(db, invalid), /SERVING_ATTACHMENT_INVALID/);
  const staleJob = { ...structuredClone(job), version: job.version + 1 };
  const stale = attachment(staleJob, DERIVATION_VERSION_1_2, DERIVATION_DIGEST_1_2, 'f');
  await assert.rejects(install(db, stale), /SERVING_ATTACHMENT_JOB_MISMATCH/);
  assert.equal((await db.query(`select count(*)::integer count
    from public.storyline_analysis_serving_attachments`)).rows[0].count, 0);
});

test('direct inserts must use the next generation and a strictly newer derivation', async t => {
  const db = await database(); t.after(() => db.close());
  const job = await readyJob(db); await upgrade(db);
  const first = attachment(job, DERIVATION_VERSION_1_1, DERIVATION_DIGEST_1_1, 'e');
  await install(db, first);
  const next = attachment(job, DERIVATION_VERSION_1_2, DERIVATION_DIGEST_1_2, 'f');
  const values = [next.attachment_id, job.ordinary_analysis_job_id, job.version,
    next.result_package_receipt_id, next.manifest_descriptor.serving_manifest_id,
    next.manifest_descriptor.byte_length, next.manifest_descriptor.sha256,
    JSON.stringify(next)];
  for (const generation of [1, 3]) {
    await assert.rejects(db.query(`insert into public.storyline_analysis_serving_attachments
      (attachment_id,ordinary_analysis_job_id,job_version,result_package_receipt_id,
        serving_manifest_id,manifest_byte_length,manifest_sha256,attachment,attachment_generation)
      values($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)`, [...values, generation]),
    /SERVING_ATTACHMENT_(CONFLICT|GENERATION_INVALID)/);
  }
  assert.deepEqual(await read(db, job), first);
});

test('history remains RLS-protected and only the server role can use the RPCs', async t => {
  const db = await database(); t.after(() => db.close());
  await upgrade(db);
  const security = (await db.query(`select c.relrowsecurity,
    has_table_privilege('anon','public.storyline_analysis_serving_attachments','select') anon_select,
    has_table_privilege('authenticated','public.storyline_analysis_serving_attachments','insert') authenticated_insert,
    has_table_privilege('service_role','public.storyline_analysis_serving_attachments','select,insert') service_write,
    has_table_privilege('service_role','public.storyline_analysis_serving_attachments','update,delete') service_mutate
    from pg_class c where c.oid='public.storyline_analysis_serving_attachments'::regclass`)).rows[0];
  assert.deepEqual(security, { relrowsecurity: true, anon_select: false,
    authenticated_insert: false, service_write: true, service_mutate: false });
  const functions = (await db.query(`select p.proname,p.prosecdef,p.proconfig,
    has_function_privilege('anon',p.oid,'execute') anon_execute,
    has_function_privilege('authenticated',p.oid,'execute') authenticated_execute,
    has_function_privilege('service_role',p.oid,'execute') service_execute
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in
      ('storyline_install_analysis_serving_attachment','storyline_read_analysis_serving_attachment')
    order by p.proname`)).rows;
  assert.equal(functions.length, 2);
  assert.ok(functions.every(row => !row.prosecdef && row.proconfig.includes('search_path=""')
    && !row.anon_execute && !row.authenticated_execute && row.service_execute));
});

test('rollback restores the prior single-attachment contract when no version switch occurred',
  async t => {
    const db = await database(); t.after(() => db.close());
    const job = await readyJob(db); await upgrade(db);
    const prior = attachment(job, DERIVATION_VERSION_1_1, DERIVATION_DIGEST_1_1, 'e');
    await install(db, prior);
    await db.exec(fs.readFileSync(path.join(migrationDirectory, downMigration), 'utf8'));
    assert.deepEqual(await read(db, job), prior);
    const columns = (await db.query(`select attname from pg_attribute
      where attrelid='public.storyline_analysis_serving_attachments'::regclass
        and attnum>0 and not attisdropped order by attnum`)).rows.map(row => row.attname);
    assert.ok(!columns.includes('attachment_generation'));
    const proposed = attachment(job, DERIVATION_VERSION_1_2, DERIVATION_DIGEST_1_2, 'f');
    assert.equal((await db.query(
      'select public.storyline_analysis_serving_attachment_valid($1::jsonb) value',
    [JSON.stringify(proposed)])).rows[0].value, false);
  });

test('rollback refuses any completed version switch and leaves both generations intact',
  async t => {
    const db = await database(); t.after(() => db.close());
    const job = await readyJob(db); await upgrade(db);
    const prior = attachment(job, DERIVATION_VERSION_1_1, DERIVATION_DIGEST_1_1, 'e');
    const current = attachment(job, DERIVATION_VERSION_1_2, DERIVATION_DIGEST_1_2, 'f');
    await install(db, prior); await install(db, current);
    await assert.rejects(db.exec(fs.readFileSync(
      path.join(migrationDirectory, downMigration), 'utf8')),
    /VERSIONED_SERVING_ATTACHMENT_ROLLBACK_REFUSED_NONEMPTY/);
    assert.deepEqual(await read(db, job), current);
    assert.equal((await db.query(`select count(*)::integer count
      from public.storyline_analysis_serving_attachments`)).rows[0].count, 2);
  });
