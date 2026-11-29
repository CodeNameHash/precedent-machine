'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { ordinaryAnalysisProfileIdentity: identity } = require('../lib/storylines/ordinary-analysis-worker');
const migration = '20261020001119_ordinary_candidate_proof_processing.sql';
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
  await db.exec(sql('20261019235154_ordinary_registered_result_package.sql'));
  await db.exec(sql(migration));
  return db;
}
function binding(modern = true, combined = false) {
  return { host_id: 'test-host', source_bundle_id: id('local-source-bundle', 'a'),
    extraction_profile_identity: modern
      ? identity(require('../lib/storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE)
      : identity(require('../lib/storylines/phase2-disclosure-profile').DISCLOSURE_PROCESS_PROFILE),
    source_audit_profile_identity: identity(require('../lib/server/ordinary-analysis-profile-resolver').DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE),
    runner_version: 'runner/1', provider_settings_digest: 'b'.repeat(64), assessment_partition: 'DEVELOPMENT',
    ...(modern ? { candidate_proof_processing: {version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'}, extraction_prompt_version: '1.4.0', role_source_selection: {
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
function attachment(job, packageVersion = '1.3.0', derivation = '1.1.0') {
  const names = packageVersion === '1.1.0'
    ? ['local-source-bundle.json', 'combined-source-bundle.json', 'prior/one/local-source-bundle.json',
      'analysis/phase1a-analysis.json', 'analysis/candidate-source-audit.json']
    : ['local-source-bundle.json', 'analysis/phase1a-analysis.json', 'analysis/candidate-source-audit.json',
      ...(['1.2.0','1.3.0'].includes(packageVersion) ? ['analysis/registered-full-run.json', 'analysis/registered-snapshot.json'] : [])];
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
function seal(value, packageVersion = '1.3.0') {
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


test('package1.3 binds five files and job1.7, rejects resealed downgrades and keeps old records',async t=>{
 const db=await database(t),job=await ready(db),a=attachment(job);
 assert.equal(job.schema,'storylines-ordinary-analysis-job/1.7.0');
 assert.equal(await valid(db,a),true);
 await db.exec('set role service_role');
 assert.deepEqual(await install(db,a),a);assert.deepEqual(await install(db,a),a);
 assert.equal(await valid(db,seal(a,'1.2.0')),false);
 for(const mutate of [
  v=>delete v.authority.request_binding.candidate_proof_processing,
  v=>v.authority.request_binding.candidate_proof_processing.mode='EVALUATION',
  v=>v.authority.package_files.pop(),v=>v.authority.package_files.reverse(),
  v=>v.authority.package_files[4]=v.authority.package_files[3],
  v=>v.authority.package_files.push({relative_path:'extra.json',byte_length:1,sha256:'a'.repeat(64)})
 ]){const bad=structuredClone(a);mutate(bad);assert.equal(await valid(db,seal(bad)),false);}
 await db.exec('reset role');await assert.rejects(db.exec(sql(migration.replace('.sql','_down'))),/ROLLBACK_REFUSED_NONEMPTY/);
 assert.deepEqual(await install(db,a),a);
 for(const role of ['anon','authenticated']){await db.exec('reset role; set role '+role);await assert.rejects(install(db,a),/permission denied/);}
});
test('old five-file job1.6 receipt stays1.2 and cannot claim1.3',async t=>{
 const db=await database(t),b=binding();delete b.candidate_proof_processing;
 const job=createOrdinaryAnalysisJob({request:{selection_key:'old',request_nonce:'11111111-1111-4111-8111-111111111111'},catalogue:{resolve:()=>b},clock:()=> '2026-10-19T12:00:00.000Z'});
 await db.query('select public.storyline_ensure_analysis_job($1::jsonb)',[JSON.stringify(job)]);
 const outcome={analysis_run_id:id('analysis-run','1'),analysis_snapshot_id:id('analysis-snapshot','2'),candidate_source_audit_id:id('candidate-source-audit','3'),completed_source_units:2,total_source_units:2};
 await db.query("update public.storyline_analysis_jobs set status='READY',version=1,outcome=$2::jsonb where ordinary_analysis_job_id=$1",[job.ordinary_analysis_job_id,JSON.stringify(outcome)]);
 const a=attachment({...job,status:'READY',version:1,outcome},'1.2.0');
 assert.equal(await valid(db,a),true);assert.equal(await valid(db,seal(a,'1.3.0')),false);
 await install(db,a);const before=(await db.query('select attachment::text from public.storyline_analysis_serving_attachments')).rows;
 await db.exec(sql(migration));assert.deepEqual((await db.query('select attachment::text from public.storyline_analysis_serving_attachments')).rows,before);
 await db.exec(sql(migration.replace('.sql','_down')));assert.deepEqual(await install(db,a),a);
});
