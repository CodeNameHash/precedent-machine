'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { deriveOrdinaryAnalysisResultReceiptId }
  = require('../lib/server/ordinary-analysis-result-package');
const { DERIVATION_VERSION_1_1, DERIVATION_DIGEST_1_1 }
  = require('../lib/server/ordinary-analysis-serving-artifact');
const { createOrdinaryAnalysisServingAttachment }
  = require('../lib/server/ordinary-analysis-serving-attachment');

const jobsMigration = path.join(__dirname, '..', 'supabase', 'migrations',
  '20260906071647_ordinary_analysis_jobs.sql');
const attachmentMigration = path.join(__dirname, '..', 'supabase', 'migrations',
  '20260907225213_ordinary_analysis_serving_attachments.sql');
const attachmentDownMigration = path.join(__dirname, '..', 'supabase', 'migrations',
  '20260907225213_ordinary_analysis_serving_attachments_down');

async function database() {
  const db = new PGlite();
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.exec(fs.readFileSync(jobsMigration, 'utf8'));
  await db.exec(fs.readFileSync(attachmentMigration, 'utf8'));
  return db;
}

function binding() {
  return { host_id: 'test-host',
    source_bundle_id: `local-source-bundle:${'1'.repeat(64)}`,
    extraction_profile_identity: { profile_id: 'process', version: '2.0.0',
      contract_version: 'process/2.0.0', digest: '2'.repeat(64) },
    source_audit_profile_identity: { profile_id: 'audit', version: '2.1.0',
      contract_version: 'audit/2.1.0', digest: '3'.repeat(64) },
    runner_version: 'runner/1.0.0', provider_settings_digest: '4'.repeat(64) };
}

async function readyJob(db, nonce = '11111111-1111-4111-8111-111111111111') {
  const queued = createOrdinaryAnalysisJob({ request: { selection_key: `fixture-${nonce[0]}`,
    request_nonce: nonce }, catalogue: { resolve: binding },
  clock: () => '2026-09-07T10:00:00.000Z' });
  await db.query('select public.storyline_ensure_analysis_job($1::jsonb)',
    [JSON.stringify(queued)]);
  const claimedAt = new Date().toISOString();
  const claimToken = nonce;
  const claimed = (await db.query(`select public.storyline_claim_analysis_job(
    $1,$2,$3,$4,$5::timestamptz,$6::timestamptz) as value`, [binding().host_id,
    'test-worker', 300000, claimToken, claimedAt,
    new Date(Date.parse(claimedAt) + 360000).toISOString()])).rows[0].value;
  const outcome = { analysis_run_id: `analysis-run:${'5'.repeat(64)}`,
    analysis_snapshot_id: `analysis-snapshot:${'6'.repeat(64)}`,
    candidate_source_audit_id: `candidate-source-audit:${'7'.repeat(64)}`,
    completed_source_units: 120, total_source_units: 120 };
  const checkedAt = new Date().toISOString();
  return (await db.query(`select public.storyline_compare_and_swap_analysis_job_claim(
    $1,$2,$3,$4::timestamptz,$5::jsonb) as value`, [queued.ordinary_analysis_job_id,
    claimed.version, claimToken, checkedAt, JSON.stringify({ status: 'READY',
      updated_at: checkedAt, claim: null, outcome })])).rows[0].value;
}

function attachment(job, suffix = 'b') {
  const files = [
    { relative_path: 'local-source-bundle.json', byte_length: 100, sha256: '8'.repeat(64) },
    { relative_path: 'analysis/phase1a-analysis.json', byte_length: 200,
      sha256: '9'.repeat(64) },
    { relative_path: 'analysis/candidate-source-audit.json', byte_length: 300,
      sha256: 'a'.repeat(64) }
  ];
  const authority = { schema: 'storylines-ordinary-analysis-serving-authority/1.0.0',
    ordinary_analysis_job_id: job.ordinary_analysis_job_id, job_version: job.version,
    request_binding: structuredClone(job.request.binding), ready_outcome: structuredClone(job.outcome),
    derivation_version: DERIVATION_VERSION_1_1,
    derivation_digest: DERIVATION_DIGEST_1_1, package_files: files };
  return createOrdinaryAnalysisServingAttachment({ job, authority,
    result_package_receipt_id: deriveOrdinaryAnalysisResultReceiptId({ job, files }),
    manifest_descriptor: { serving_manifest_id:
      `ordinary-analysis-serving-manifest:${suffix.repeat(64)}`, byte_length: 4096,
    sha256: 'c'.repeat(64) } });
}

async function install(db, value) {
  return (await db.query(
    'select public.storyline_install_analysis_serving_attachment($1::jsonb) as value',
    [JSON.stringify(value)])).rows[0].value;
}

async function read(db, jobId, version) {
  return (await db.query(
    'select public.storyline_read_analysis_serving_attachment($1,$2) as value',
    [jobId, version])).rows[0].value;
}

async function sqlContentId(db, kind, body) {
  return (await db.query(`select $1 || ':' || encode(sha256(convert_to(
    public.storyline_canonical_jsonb_text($2::jsonb),'UTF8')),'hex') as value`,
  [kind, JSON.stringify(body)])).rows[0].value;
}

test('service-only install is exact-idempotent and read stays bound to the unchanged READY job', async t => {
  const db = await database(); t.after(() => db.close());
  const job = await readyJob(db);
  const value = attachment(job);
  const before = (await db.query('select * from public.storyline_analysis_jobs where ordinary_analysis_job_id=$1',
    [job.ordinary_analysis_job_id])).rows[0];
  await db.exec('set role service_role');
  assert.deepEqual(await install(db, value), value);
  assert.deepEqual(await read(db, job.ordinary_analysis_job_id, job.version), value);
  await db.exec('reset role');
  await db.exec(fs.readFileSync(attachmentMigration, 'utf8'));
  assert.deepEqual(await install(db, structuredClone(value)), value);
  assert.deepEqual(await read(db, job.ordinary_analysis_job_id, job.version), value);
  assert.deepEqual((await db.query('select * from public.storyline_analysis_jobs where ordinary_analysis_job_id=$1',
    [job.ordinary_analysis_job_id])).rows[0], before);

  const security = (await db.query(`select c.relrowsecurity,
    has_table_privilege('anon','public.storyline_analysis_serving_attachments','select') anon_select,
    has_table_privilege('authenticated','public.storyline_analysis_serving_attachments','insert') authenticated_insert,
    has_table_privilege('service_role','public.storyline_analysis_serving_attachments','select,insert') service_write,
    has_table_privilege('service_role','public.storyline_analysis_serving_attachments','update') service_update
    from pg_class c where c.oid='public.storyline_analysis_serving_attachments'::regclass`)).rows[0];
  assert.deepEqual(security, { relrowsecurity: true, anon_select: false,
    authenticated_insert: false, service_write: true, service_update: false });
  const functions = await db.query(`select p.proname,p.prosecdef,p.proconfig,
    has_function_privilege('anon',p.oid,'execute') anon_execute,
    has_function_privilege('authenticated',p.oid,'execute') authenticated_execute,
    has_function_privilege('service_role',p.oid,'execute') service_execute
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in
      ('storyline_install_analysis_serving_attachment','storyline_read_analysis_serving_attachment')
    order by p.proname`);
  assert.equal(functions.rows.length, 2);
  assert.ok(functions.rows.every(row => row.prosecdef === false
    && row.proconfig.includes('search_path=""') && !row.anon_execute
    && !row.authenticated_execute && row.service_execute));
});

test('wrong job metadata and a conflicting attachment fail without replacing the first row', async t => {
  const db = await database(); t.after(() => db.close());
  const job = await readyJob(db); const first = attachment(job);
  await install(db, first);
  const changed = attachment(job, 'd');
  await assert.rejects(install(db, changed), /SERVING_ATTACHMENT_CONFLICT/);
  const stale = attachment({ ...structuredClone(job), version: job.version + 1 });
  await assert.rejects(install(db, stale), /SERVING_ATTACHMENT_JOB_MISMATCH/);
  assert.deepEqual(await read(db, job.ordinary_analysis_job_id, job.version), first);
  await assert.rejects(read(db, job.ordinary_analysis_job_id, job.version + 1),
    /SERVING_ATTACHMENT_JOB_MISMATCH/);
});

test('direct writes enforce the full shape and immutable job binding', async t => {
  const db = await database(); t.after(() => db.close());
  const job = await readyJob(db); const value = attachment(job);
  const invalid = structuredClone(value);
  invalid.manifest_descriptor.sha256 = [invalid.manifest_descriptor.sha256];
  await assert.rejects(db.query(`insert into public.storyline_analysis_serving_attachments
    (attachment_id,ordinary_analysis_job_id,job_version,result_package_receipt_id,
      serving_manifest_id,manifest_byte_length,manifest_sha256,attachment)
    values($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`, [value.attachment_id,
    job.ordinary_analysis_job_id, job.version, value.result_package_receipt_id,
    value.manifest_descriptor.serving_manifest_id, value.manifest_descriptor.byte_length,
    value.manifest_descriptor.sha256, JSON.stringify(invalid)]), /SERVING_ATTACHMENT_INVALID/);
  for (const field of ['attachment_id', 'result_package_receipt_id']) {
    const forged = structuredClone(value);
    forged[field] = `${forged[field].split(':')[0]}:${'f'.repeat(64)}`;
    await assert.rejects(db.query(`insert into public.storyline_analysis_serving_attachments
      (attachment_id,ordinary_analysis_job_id,job_version,result_package_receipt_id,
        serving_manifest_id,manifest_byte_length,manifest_sha256,attachment)
      values($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`, [forged.attachment_id,
      job.ordinary_analysis_job_id, job.version, forged.result_package_receipt_id,
      value.manifest_descriptor.serving_manifest_id, value.manifest_descriptor.byte_length,
      value.manifest_descriptor.sha256, JSON.stringify(forged)]), /SERVING_ATTACHMENT_INVALID/);
  }
  const hostile = structuredClone(value);
  hostile.authority.request_binding.host_id = 'unsafe host';
  hostile.result_package_receipt_id = await sqlContentId(db,
    'ordinary-analysis-result-package-receipt', {
      schema: 'storylines-ordinary-analysis-result-package/1.0.0',
      ordinary_analysis_job_id: hostile.authority.ordinary_analysis_job_id,
      job_version: hostile.authority.job_version,
      request_binding: hostile.authority.request_binding,
      ready_outcome: hostile.authority.ready_outcome,
      files: hostile.authority.package_files
    });
  const hostileBody = structuredClone(hostile); delete hostileBody.attachment_id;
  hostile.attachment_id = await sqlContentId(db,
    'ordinary-analysis-serving-attachment', hostileBody);
  await assert.rejects(db.query(`insert into public.storyline_analysis_serving_attachments
    (attachment_id,ordinary_analysis_job_id,job_version,result_package_receipt_id,
      serving_manifest_id,manifest_byte_length,manifest_sha256,attachment)
    values($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`, [hostile.attachment_id,
    job.ordinary_analysis_job_id, job.version, hostile.result_package_receipt_id,
    value.manifest_descriptor.serving_manifest_id, value.manifest_descriptor.byte_length,
    value.manifest_descriptor.sha256, JSON.stringify(hostile)]),
  /SERVING_ATTACHMENT_JOB_MISMATCH/);
  await install(db, value);
  await assert.rejects(db.query(`update public.storyline_analysis_serving_attachments
    set manifest_byte_length=1 where attachment_id=$1`, [value.attachment_id]),
  /SERVING_ATTACHMENT_IMMUTABLE/);
  await assert.rejects(db.query(`delete from public.storyline_analysis_serving_attachments
    where attachment_id=$1`, [value.attachment_id]), /SERVING_ATTACHMENT_IMMUTABLE/);
});

test('historical read is null, transaction rollback leaves no row, and stale READY binding fails closed', async t => {
  const db = await database(); t.after(() => db.close());
  const job = await readyJob(db);
  assert.equal(await read(db, job.ordinary_analysis_job_id, job.version), null);
  await db.exec('begin'); await install(db, attachment(job)); await db.exec('rollback');
  assert.equal(await read(db, job.ordinary_analysis_job_id, job.version), null);
  const value = attachment(job); await install(db, value);
  await db.query(`update public.storyline_analysis_jobs set version=version+1,
    updated_at=clock_timestamp() where ordinary_analysis_job_id=$1`,
  [job.ordinary_analysis_job_id]);
  await assert.rejects(read(db, job.ordinary_analysis_job_id, job.version),
    /SERVING_ATTACHMENT_JOB_MISMATCH/);
});

test('SQL validation refuses wrong derivation, file order, byte bounds, and undeclared keys', async t => {
  const db = await database(); t.after(() => db.close());
  const job = await readyJob(db); const value = attachment(job);
  const mutations = [
    current => { current.authority.derivation_digest = '0'.repeat(64); },
    current => { current.authority.package_files.reverse(); },
    current => { current.authority.package_files[0].byte_length = 0; },
    current => { current.authority.package_files.forEach(row => { row.byte_length = 52428800; }); },
    current => { current.authority.unexpected = true; },
    current => { current.manifest_descriptor.byte_length = 524289; }
  ];
  for (const mutate of mutations) {
    const current = structuredClone(value); mutate(current);
    const valid = (await db.query(
      'select public.storyline_analysis_serving_attachment_valid($1::jsonb) as value',
      [JSON.stringify(current)])).rows[0].value;
    assert.equal(valid, false);
  }
});

test('anonymous and authenticated roles cannot read, write, or call attachment RPCs', async t => {
  const db = await database(); t.after(() => db.close());
  const job = await readyJob(db); const value = attachment(job);
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`set role ${role}`);
    await assert.rejects(db.query(
      'select * from public.storyline_analysis_serving_attachments'), /permission denied/);
    await assert.rejects(db.query(
      'select public.storyline_install_analysis_serving_attachment($1::jsonb)',
      [JSON.stringify(value)]), /permission denied/);
    await assert.rejects(db.query(
      'select public.storyline_read_analysis_serving_attachment($1,$2)',
      [job.ordinary_analysis_job_id, job.version]), /permission denied/);
    await db.exec('reset role');
  }
});

test('down migration removes only the attachment table and functions', async t => {
  const db = await database(); t.after(() => db.close());
  const job = await readyJob(db); await install(db, attachment(job));
  await db.exec(fs.readFileSync(attachmentDownMigration, 'utf8'));
  assert.equal((await db.query(`select to_regclass(
    'public.storyline_analysis_serving_attachments') as value`)).rows[0].value, null);
  const functions = await db.query(`select count(*)::integer as count
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname like 'storyline%analysis_serving_attachment%'`);
  assert.equal(functions.rows[0].count, 0);
  assert.notEqual((await db.query(
    "select to_regclass('public.storyline_analysis_jobs') as value")).rows[0].value, null);
});
