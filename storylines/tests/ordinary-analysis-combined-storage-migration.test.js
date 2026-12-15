'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const migrations = [
  '20260906071647_ordinary_analysis_jobs.sql',
  '20260906103108_shared_source_registry.sql',
  '20260906111207_ordinary_source_intakes.sql',
  '20260906153142_bind_ordinary_analysis_assessment_partition.sql',
  '20260906231333_ordinary_analysis_failed_job_recovery.sql',
  '20260907225213_ordinary_analysis_serving_attachments.sql',
  '20260910125817_combined_ordinary_analysis_storage.sql'
];
const migrationDirectory = path.join(__dirname, '..', 'supabase', 'migrations');
const hex = value => value.repeat(64);

async function database() {
  const db = new PGlite();
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  for (const migration of migrations) {
    await db.exec(fs.readFileSync(path.join(migrationDirectory, migration), 'utf8'));
  }
  return db;
}

function binding({ combined = true } = {}) {
  return {
    host_id: 'test-host', source_bundle_id: `local-source-bundle:${hex('1')}`,
    extraction_profile_identity: { profile_id: 'process', version: '2.0.0',
      contract_version: 'process/2.0.0', digest: hex('2') },
    source_audit_profile_identity: { profile_id: 'audit', version: '2.1.0',
      contract_version: 'audit/2.1.0', digest: hex('3') },
    runner_version: 'runner/1.0.0', provider_settings_digest: hex('4'),
    assessment_partition: 'DEVELOPMENT',
    ...(combined ? { combined_source_bundle_id: `combined-local-source-bundle:${hex('5')}` } : {})
  };
}

function job({ id = hex('6'), nonce = '11111111-1111-4111-8111-111111111111',
  retryOf = null, selectedBinding = binding(), schema = '1.3.0' } = {}) {
  return { schema: `storylines-ordinary-analysis-job/${schema}`,
    ordinary_analysis_job_id: `ordinary-analysis-job:${id}`,
    request: { schema: `storylines-ordinary-analysis-job-request/${schema}`,
      public: { selection_key: 'combined-development', request_nonce: nonce,
        ...(retryOf ? { retry_of_job_id: retryOf } : {}) }, binding: selectedBinding },
    status: 'QUEUED', version: 0, created_at: '2026-09-10T12:00:00.000Z',
    updated_at: '2026-09-10T12:00:00.000Z', claim: null, outcome: null };
}

async function ensure(db, value) {
  return (await db.query('select public.storyline_ensure_analysis_job($1::jsonb) value',
    [JSON.stringify(value)])).rows[0].value;
}

async function sqlContentId(db, kind, body) {
  return (await db.query(`select $1 || ':' || encode(sha256(convert_to(
    public.storyline_canonical_jsonb_text($2::jsonb),'UTF8')),'hex') value`,
  [kind, JSON.stringify(body)])).rows[0].value;
}

async function makeAttachment(db, ready, priorCount = 1) {
  const files = [
    { relative_path: 'local-source-bundle.json', byte_length: 100, sha256: hex('7') },
    { relative_path: 'combined-source-bundle.json', byte_length: 110, sha256: hex('8') },
    { relative_path: 'prior/one/local-source-bundle.json', byte_length: 120, sha256: hex('9') },
    { relative_path: 'analysis/phase1a-analysis.json', byte_length: 200, sha256: hex('a') },
    { relative_path: 'analysis/candidate-source-audit.json', byte_length: 300, sha256: hex('b') }
  ];
  if (priorCount !== 1) files.splice(2, 1, ...Array.from({ length: priorCount }, (_, index) => ({
    relative_path: `prior/${index}/local-source-bundle.json`, byte_length: 120, sha256: hex('9') })));
  const authority = { schema: 'storylines-ordinary-analysis-serving-authority/1.0.0',
    ordinary_analysis_job_id: ready.ordinary_analysis_job_id, job_version: ready.version,
    request_binding: ready.request.binding, ready_outcome: ready.outcome,
    derivation_version: 'storylines-ordinary-analysis-serving-derivation/1.1.0',
    derivation_digest: '3838bebde07aec8b66ab032bbab25d600e1f006964061f6151c8f74ebf969498',
    package_files: files };
  const receiptBody = { schema: 'storylines-ordinary-analysis-result-package/1.1.0',
    ordinary_analysis_job_id: ready.ordinary_analysis_job_id, job_version: ready.version,
    request_binding: ready.request.binding, ready_outcome: ready.outcome, files };
  const result_package_receipt_id = await sqlContentId(db,
    'ordinary-analysis-result-package-receipt', receiptBody);
  const withoutId = { schema: 'storylines-ordinary-analysis-serving-attachment/1.0.0', authority,
    result_package_receipt_id, manifest_descriptor: { serving_manifest_id:
      `ordinary-analysis-serving-manifest:${hex('c')}`, byte_length: 4096, sha256: hex('d') } };
  return { attachment_id: await sqlContentId(db, 'ordinary-analysis-serving-attachment', withoutId),
    ...withoutId };
}

test('schema 1.3 accepts only exact combined bindings and preserves older job schemas', async t => {
  const db = await database(); t.after(() => db.close());
  const combined = job();
  assert.deepEqual(await ensure(db, combined), combined);
  await db.exec(fs.readFileSync(path.join(migrationDirectory, migrations.at(-1)), 'utf8'));
  assert.deepEqual(await ensure(db, combined), combined);

  const old = job({ id: hex('e'), nonce: '22222222-2222-4222-8222-222222222222',
    selectedBinding: binding({ combined: false }), schema: '1.1.0' });
  assert.deepEqual(await ensure(db, old), old);

  for (const mutate of [
    value => { delete value.request.binding.combined_source_bundle_id; },
    value => { value.request.binding.combined_source_bundle_id = `local-source-bundle:${hex('5')}`; },
    value => { value.request.binding.assessment_partition = 'UNKNOWN'; },
    value => { value.request.binding.unexpected = true; },
    value => { value.request.schema = 'storylines-ordinary-analysis-job-request/1.2.0'; }
  ]) {
    const invalid = structuredClone(combined); invalid.ordinary_analysis_job_id =
      `ordinary-analysis-job:${cryptoRandomHex()}`; mutate(invalid);
    await assert.rejects(ensure(db, invalid), /request_check|INPUT_INVALID/);
  }
});

test('combined request validation refuses each missing SQL identity argument', async t => {
  const db = await database(); t.after(() => db.close());
  const value = job();
  const args = [value.schema, value.request.public.selection_key,
    value.request.public.request_nonce, value.request.binding.host_id, JSON.stringify(value.request)];
  for (let index = 0; index < 4; index += 1) {
    const changed = [...args]; changed[index] = null;
    const result = await db.query(
      'select public.storyline_analysis_job_request_valid($1,$2,$3,$4,$5::jsonb) value', changed);
    assert.equal(result.rows[0].value, false);
  }
});

test('combined storage rollback preserves legacy rows and refuses populated combined storage', async t => {
  const db = await database(); t.after(() => db.close());
  const legacy = job({ selectedBinding: binding({ combined: false }), schema: '1.1.0' });
  await ensure(db, legacy);
  const down = fs.readFileSync(path.join(migrationDirectory,
    '20260910125817_combined_ordinary_analysis_storage_down'), 'utf8');
  await db.exec(down);
  assert.deepEqual(await ensure(db, legacy), legacy);
  const combined = job({ id: hex('7'), nonce: '77777777-7777-4777-8777-777777777777' });
  await assert.rejects(ensure(db, combined), /INPUT_INVALID/);
  await db.exec(fs.readFileSync(path.join(migrationDirectory, migrations.at(-1)), 'utf8'));
  await ensure(db, combined);
  await assert.rejects(db.exec(down), /COMBINED_ANALYSIS_ROLLBACK_REFUSED_NONEMPTY/);
  assert.deepEqual(await ensure(db, combined), combined);
  assert.deepEqual(await ensure(db, legacy), legacy);
});

function cryptoRandomHex() {
  return require('node:crypto').randomBytes(32).toString('hex');
}

test('schema 1.3 stores an optional retry parent but initial enqueue refuses it', async t => {
  const db = await database(); t.after(() => db.close());
  const parent = await ensure(db, job());
  const child = job({ id: hex('f'), nonce: '33333333-3333-4333-8333-333333333333',
    retryOf: parent.ordinary_analysis_job_id });
  await assert.rejects(ensure(db, child), /ORDINARY_ANALYSIS_JOB_INPUT_INVALID/);
  await db.query(`insert into public.storyline_analysis_jobs
    (ordinary_analysis_job_id,schema_version,selection_key,request_nonce,host_id,request,
      status,version,created_at,updated_at,claim,outcome)
    values($1,$2,$3,$4,$5,$6::jsonb,'QUEUED',0,$7::timestamptz,$7::timestamptz,null,null)`,
  [child.ordinary_analysis_job_id, child.schema, child.request.public.selection_key,
    child.request.public.request_nonce, child.request.binding.host_id,
    JSON.stringify(child.request), child.created_at]);
  assert.equal((await db.query(`select retry_of_job_id from public.storyline_analysis_jobs
    where ordinary_analysis_job_id=$1`, [child.ordinary_analysis_job_id])).rows[0].retry_of_job_id,
  parent.ordinary_analysis_job_id);
  const missing = job({ id: hex('0'), nonce: '44444444-4444-4444-8444-444444444444',
    retryOf: `ordinary-analysis-job:${hex('a')}` });
  assert.equal((await db.query(`select public.storyline_analysis_job_request_valid(
    $1,$2,$3,$4,$5::jsonb) value`, [missing.schema, missing.request.public.selection_key,
    missing.request.public.request_nonce, missing.request.binding.host_id,
    JSON.stringify(missing.request)])).rows[0].value, true);
});

test('result package 1.1 attachment installs and serves while 1.0 validation remains unchanged', async t => {
  const db = await database(); t.after(() => db.close());
  const queued = await ensure(db, job());
  const outcome = { analysis_run_id: `analysis-run:${hex('1')}`,
    analysis_snapshot_id: `analysis-snapshot:${hex('2')}`,
    candidate_source_audit_id: `candidate-source-audit:${hex('3')}`,
    completed_source_units: 2, total_source_units: 2 };
  await db.query(`update public.storyline_analysis_jobs set status='READY', version=1,
    updated_at='2026-09-10T12:01:00.000Z', outcome=$2::jsonb where ordinary_analysis_job_id=$1`,
  [queued.ordinary_analysis_job_id, JSON.stringify(outcome)]);
  const ready = { ...queued, status: 'READY', version: 1,
    updated_at: '2026-09-10T12:01:00.000Z', outcome };
  const value = await makeAttachment(db, ready);
  const saved = (await db.query(
    'select public.storyline_install_analysis_serving_attachment($1::jsonb) value',
    [JSON.stringify(value)])).rows[0].value;
  assert.deepEqual(saved, value);
  assert.deepEqual((await db.query(
    'select public.storyline_read_analysis_serving_attachment($1,$2) value',
    [ready.ordinary_analysis_job_id, ready.version])).rows[0].value, value);

  const invalid = structuredClone(value);
  invalid.authority.package_files[2].relative_path = '../local-source-bundle.json';
  const unbound = structuredClone(value);
  delete unbound.authority.request_binding.combined_source_bundle_id;
  for (const rejected of [invalid, unbound]) {
    assert.equal((await db.query(
      'select public.storyline_analysis_serving_attachment_valid($1::jsonb) value',
    [JSON.stringify(rejected)])).rows[0].value, false);
  }
});

test('a fully re-addressed combined attachment cannot omit the combined job binding', async t => {
  const db = await database(); t.after(() => db.close());
  const unbound = job({ selectedBinding: binding({ combined: false }), schema: '1.1.0' });
  const attachment = await makeAttachment(db, { ...unbound, version: 2,
    outcome: { analysis_run_id: `analysis-run:${hex('a')}`,
      analysis_snapshot_id: `analysis-snapshot:${hex('b')}`,
      candidate_source_audit_id: `candidate-source-audit:${hex('c')}`,
      completed_source_units: 1, total_source_units: 1 } });
  const checked = await db.query(
    'select public.storyline_analysis_serving_attachment_valid($1::jsonb) value',
    [JSON.stringify(attachment)]);
  assert.equal(checked.rows[0].value, false);
  const excessive = await makeAttachment(db, { ...job(), version: 2,
    outcome: attachment.authority.ready_outcome }, 9);
  assert.equal((await db.query(
    'select public.storyline_analysis_serving_attachment_valid($1::jsonb) value',
    [JSON.stringify(excessive)])).rows[0].value, false);
});
