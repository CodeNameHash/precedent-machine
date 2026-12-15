'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { ordinaryAnalysisProfileIdentity: identity } = require('../lib/storylines/ordinary-analysis-worker');
const migration = '20261019235154_ordinary_registered_result_package.sql';
const sql = file => fs.readFileSync(path.join(__dirname, '../supabase/migrations', file), 'utf8');
const predecessors = [
  '20260906071647_ordinary_analysis_jobs.sql', '20260906103108_shared_source_registry.sql',
  '20260906111207_ordinary_source_intakes.sql', '20260906153142_bind_ordinary_analysis_assessment_partition.sql',
  '20260906231333_ordinary_analysis_failed_job_recovery.sql', '20260907225213_ordinary_analysis_serving_attachments.sql',
  '20260910125817_combined_ordinary_analysis_storage.sql',
  '20260912213427_versioned_ordinary_analysis_serving_attachments.sql',
  '20261018222940_ordinary_analysis_prompt_selection.sql',
  '20261019224447_ordinary_analysis_role_source_selection.sql'
];
const id = (prefix, character) => prefix + ':' + character.repeat(64);
async function database(t) {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  for (const file of predecessors) await db.exec(sql(file));
  await db.exec(fs.readFileSync(path.join(__dirname, '../migrations/20260905135935_phase1b_review_store.sql'), 'utf8'));
  await db.exec(sql('20260906132953_ordinary_selected_review_batches.sql'));
  await db.exec(sql('20261019232357_ordinary_reported_occurrence_development.sql'));
  return db;
}
function binding(modern = true, combined = false) {
  return { host_id: 'test-host', source_bundle_id: id('local-source-bundle', 'a'),
    extraction_profile_identity: modern
      ? identity(require('../lib/storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE)
      : identity(require('../lib/storylines/phase2-disclosure-profile').DISCLOSURE_PROCESS_PROFILE),
    source_audit_profile_identity: identity(require('../lib/server/ordinary-analysis-profile-resolver').DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE),
    runner_version: 'runner/1', provider_settings_digest: 'b'.repeat(64), assessment_partition: 'DEVELOPMENT',
    ...(modern ? { extraction_prompt_version: '1.4.0', role_source_selection: {
      version: 'ordinary-role-source-selection/2', selection_id: id('role-source-retrieval', 'c'),
      persistent_source_evidence: null } } : {}),
    ...(combined ? { combined_source_bundle_id: id('combined-local-source-bundle', 'd') } : {}) };
}
async function ready(db, modern = true, combined = false) {
  const queued = createOrdinaryAnalysisJob({ request: { selection_key: 'package/' + modern + '/' + combined,
    request_nonce: '11111111-1111-4111-8111-111111111111' }, catalogue: { resolve: () => binding(modern, combined) },
  clock: () => '2026-10-19T12:00:00.000Z' });
  await db.query('select public.storyline_ensure_analysis_job($1::jsonb)', [JSON.stringify(queued)]);
  const outcome = { analysis_run_id: id('analysis-run', '1'), analysis_snapshot_id: id('analysis-snapshot', '2'),
    candidate_source_audit_id: id('candidate-source-audit', '3'), completed_source_units: 2, total_source_units: 2 };
  await db.query("update public.storyline_analysis_jobs set status='READY',version=1,outcome=$2::jsonb where ordinary_analysis_job_id=$1",
    [queued.ordinary_analysis_job_id, JSON.stringify(outcome)]);
  return { ...queued, status: 'READY', version: 1, outcome };
}
function attachment(job, packageVersion = '1.2.0', derivation = '1.1.0') {
  const names = packageVersion === '1.1.0'
    ? ['local-source-bundle.json', 'combined-source-bundle.json', 'prior/one/local-source-bundle.json',
      'analysis/phase1a-analysis.json', 'analysis/candidate-source-audit.json']
    : ['local-source-bundle.json', 'analysis/phase1a-analysis.json', 'analysis/candidate-source-audit.json',
      ...(packageVersion === '1.2.0' ? ['analysis/registered-full-run.json', 'analysis/registered-snapshot.json'] : [])];
  const files = names.map((relative_path, index) => ({ relative_path, byte_length: index + 100, sha256: 'e'.repeat(64) }));
  const authority = { schema: 'storylines-ordinary-analysis-serving-authority/1.0.0',
    ordinary_analysis_job_id: job.ordinary_analysis_job_id, job_version: job.version,
    request_binding: job.request.binding, ready_outcome: job.outcome,
    derivation_version: 'storylines-ordinary-analysis-serving-derivation/' + derivation,
    derivation_digest: derivation === '1.1.0' ? '3838bebde07aec8b66ab032bbab25d600e1f006964061f6151c8f74ebf969498'
      : 'c20272ae3a0832b7383ff38578819b4f6c8a9bf7b193f5c73ee2c3fa1077a69e', package_files: files };
  return seal({ schema: 'storylines-ordinary-analysis-serving-attachment/1.0.0', authority,
    manifest_descriptor: { serving_manifest_id: id('ordinary-analysis-serving-manifest', 'f'), byte_length: 4096, sha256: 'f'.repeat(64) } }, packageVersion);
}
function seal(value, packageVersion = '1.2.0') {
  const body = structuredClone(value); delete body.attachment_id;
  const a = body.authority;
  body.result_package_receipt_id = contentId('ordinary-analysis-result-package-receipt', {
    schema: 'storylines-ordinary-analysis-result-package/' + packageVersion,
    ordinary_analysis_job_id: a.ordinary_analysis_job_id, job_version: a.job_version,
    request_binding: a.request_binding, ready_outcome: a.ready_outcome, files: a.package_files });
  return { attachment_id: contentId('ordinary-analysis-serving-attachment', body), ...body };
}
const install = async (db, a) => (await db.query('select public.storyline_install_analysis_serving_attachment($1::jsonb) value', [JSON.stringify(a)])).rows[0].value;
const valid = async (db, a) => (await db.query('select public.storyline_analysis_serving_attachment_valid($1::jsonb) value', [JSON.stringify(a)])).rows[0].value;

test('new five-file receipt appends exactly once and preserves both old package formats', async t => {
  const db = await database(t);
  const old = attachment(await ready(db, false), '1.0.0');
  const combined = attachment(await ready(db, false, true), '1.1.0');
  await install(db, old); await install(db, combined);
  const before = (await db.query('select attachment::text text from public.storyline_analysis_serving_attachments order by attachment_id')).rows;
  await db.exec(sql(migration));
  assert.deepEqual((await db.query('select attachment::text text from public.storyline_analysis_serving_attachments order by attachment_id')).rows, before);
  assert.deepEqual(await install(db, old), old); assert.deepEqual(await install(db, combined), combined);
  const job = await ready(db), first = attachment(job), next = attachment(job, '1.2.0', '1.2.0');
  await db.exec('set role service_role');
  assert.deepEqual(await install(db, first), first); assert.deepEqual(await install(db, first), first);
  assert.deepEqual(await install(db, next), next); assert.deepEqual(await install(db, next), next);
  await assert.rejects(install(db, first), /SERVING_ATTACHMENT_CONFLICT/);
  assert.equal((await db.query('select count(*)::int n from public.storyline_analysis_serving_attachments')).rows[0].n, 4);
  await db.exec('reset role'); await db.exec(sql(migration));
  assert.deepEqual(await install(db, next), next);
});

test('missing, swapped, duplicate, changed or unbound private files refuse', async t => {
  const db = await database(t); await db.exec(sql(migration)); const a = attachment(await ready(db));
  assert.equal(await valid(db, a), true);
  for (const mutate of [
    v => v.authority.package_files.pop(),
    v => v.authority.package_files.reverse(),
    v => v.authority.package_files[4] = v.authority.package_files[3],
    v => v.authority.package_files[3].relative_path = '../registered-full-run.json',
    v => v.authority.package_files[3].sha256 = 'bad',
    v => v.authority.package_files[3].byte_length = 52428801,
    v => v.authority.package_files.forEach(f => { f.byte_length = 30000000; }),
    v => v.authority.request_binding.assessment_partition = 'PRODUCTION',
    v => v.authority.request_binding.extraction_prompt_version = '1.3.0',
    v => v.authority.request_binding.role_source_selection.version = 'ordinary-role-source-selection/1',
    v => v.authority.request_binding.source_audit_profile_identity.digest = '0'.repeat(64)
  ]) { const bad = structuredClone(a); mutate(bad); assert.equal(await valid(db, seal(bad)), false); }
  const changed = structuredClone(a); changed.authority.package_files[3].sha256 = '0'.repeat(64);
  assert.equal(await valid(db, changed), false);
  assert.equal(await valid(db, seal(a, '1.0.0')), false);
  assert.equal(await valid(db, attachment(await ready(db), '1.0.0')), false);
  assert.equal(await valid(db, attachment(await ready(db, false), '1.2.0')), false);
  const stale = structuredClone(a); stale.authority.job_version++;
  await assert.rejects(install(db, seal(stale)), /JOB_MISMATCH/);
  assert.equal((await db.query('select count(*)::int n from public.storyline_analysis_serving_attachments')).rows[0].n, 0);
});

test('new receipt remains private, immutable and restricted to service role', async t => {
  const db = await database(t); await db.exec(sql(migration)); const a = attachment(await ready(db));
  for (const role of ['anon', 'authenticated']) {
    await db.exec('set role ' + role); await assert.rejects(install(db, a), /permission denied/);
    await assert.rejects(db.query('select * from public.storyline_analysis_serving_attachments'), /permission denied/);
    await db.exec('reset role');
  }
  await db.exec('set role service_role'); await install(db, a);
  await assert.rejects(db.query('delete from public.storyline_analysis_serving_attachments'), /permission denied/);
  await assert.rejects(db.query('update public.storyline_analysis_serving_attachments set attachment_generation=2'), /permission denied/);
  const security = (await db.query("select prosecdef,proconfig,has_function_privilege('anon',oid,'execute') anon from pg_proc where proname='storyline_registered_result_package_guard'")).rows[0];
  assert.equal(security.prosecdef, false); assert.deepEqual(security.proconfig, ['search_path=""']); assert.equal(security.anon, false);
});

test('rollback restores old receipt validation but refuses any retained new receipt', async t => {
  const db = await database(t); const old = attachment(await ready(db, false), '1.0.0'); await install(db, old);
  await db.exec(sql(migration)); await db.exec(sql(migration.replace('.sql', '_down')));
  assert.deepEqual(await install(db, old), old);
  const a = attachment(await ready(db)); assert.equal(await valid(db, a), false);
  await db.exec(sql(migration)); await install(db, a);
  await assert.rejects(db.exec(sql(migration.replace('.sql', '_down'))), /REGISTERED_RESULT_PACKAGE_ROLLBACK_REFUSED_NONEMPTY/);
  assert.deepEqual(await install(db, a), a); assert.deepEqual(await install(db, old), old);
});
