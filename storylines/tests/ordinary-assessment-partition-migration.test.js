'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { createOrdinarySourceIntakeRequest }
  = require('../lib/storylines/ordinary-source-intake-request');

const migration = name => fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', name),
  'utf8');
const forwardMigration = migration('20260906153142_bind_ordinary_analysis_assessment_partition.sql');
const analysisBinding = { host_id: 'test-host',
  source_bundle_id: `local-source-bundle:${'a'.repeat(64)}`,
  extraction_profile_identity: { profile_id: 'phase2-process', version: '2.1.0',
    contract_version: 'storylines-process-extraction/2.0.0', digest: 'b'.repeat(64) },
  source_audit_profile_identity: { profile_id: 'candidate-source-audit', version: '2.1.0',
    contract_version: 'storylines-candidate-source-audit/2.1.0', digest: 'c'.repeat(64) },
  runner_version: 'storylines-local-analysis-runner/1.0.0',
  provider_settings_digest: 'd'.repeat(64) };
const intakeBinding = { transaction_input: { target_identity: '1000000000', transaction_anchor: {
  issuer_cik: '1000000000', accession_number: '1000000000-26-000001',
  document_role: 'MERGER_PROXY_DEFINITIVE' }, announced_transaction_ordinal: 0 },
source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
source_policy: { policy_id: 'source-policy', version: '1.0.0', digest: 'e'.repeat(64) },
execution_policy: { policy_id: 'execution-policy', version: '1.0.0', digest: 'f'.repeat(64) } };

function analysisJob(assessmentPartition = null) {
  return createOrdinaryAnalysisJob({ request: { selection_key: 'secureworks-process',
    request_nonce: '11111111-1111-4111-8111-111111111111' }, catalogue: { resolve: () => ({
    ...structuredClone(analysisBinding),
    ...(assessmentPartition === null ? {} : { assessment_partition: assessmentPartition }) }) },
  clock: () => '2026-09-06T15:00:00.000Z' });
}

function intakeRequest(assessmentPartition = null) {
  return createOrdinarySourceIntakeRequest({ request: { source_selection_key: 'secureworks-proxy',
    source_url: 'https://www.sec.gov/Archives/edgar/data/1000000000/100000000026000001/source.htm',
    request_nonce: '22222222-2222-4222-8222-222222222222' }, catalogue: { resolve: () => ({
    ...structuredClone(intakeBinding),
    ...(assessmentPartition === null ? {} : { assessment_partition: assessmentPartition }) }) } });
}

async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  for (const name of ['20260906071647_ordinary_analysis_jobs.sql',
    '20260906103108_shared_source_registry.sql', '20260906111207_ordinary_source_intakes.sql']) {
    await db.exec(migration(name));
  }
  return db;
}

async function ensureJob(db, job) {
  return (await db.query('select public.storyline_ensure_analysis_job($1::jsonb) as value',
    [JSON.stringify(job)])).rows[0].value;
}

async function ensureIntake(db, request, createdAt) {
  return (await db.query(`select public.source_intake_ensure(
    $1::jsonb, $2::text, $3::timestamptz) as value`,
  [JSON.stringify(request), 'test-host', createdAt])).rows[0].value;
}

async function definitions(db) {
  return (await db.query(`select
    pg_get_constraintdef((select oid from pg_constraint
      where conname = 'storyline_analysis_jobs_request_check')) as job_request,
    pg_get_constraintdef((select oid from pg_constraint
      where conname = 'source_intake_request_shape')) as intake_request,
    pg_get_functiondef('public.storyline_ensure_analysis_job(jsonb)'::regprocedure) as ensure_job,
    pg_get_functiondef('public.source_intake_binding_valid(jsonb)'::regprocedure)
      as intake_binding`)).rows[0];
}

test('forward migration preserves legacy records, rolls back cleanly and binds new partitions', async t => {
  const db = await setup(t);
  const legacyJob = analysisJob();
  const legacyIntake = intakeRequest();
  const now = new Date((await db.query('select clock_timestamp() as value')).rows[0].value).toISOString();
  await ensureJob(db, legacyJob);
  await ensureIntake(db, legacyIntake, now);
  const beforeDefinitions = await definitions(db);
  const beforeRows = (await db.query(`select ordinary_analysis_job_id, schema_version, request
    from public.storyline_analysis_jobs`)).rows;

  await db.exec('begin');
  try {
    await db.exec(forwardMigration);
    const transactionalJob = createOrdinaryAnalysisJob({ request: {
      selection_key: 'transactional-process',
      request_nonce: '55555555-5555-4555-8555-555555555555' }, catalogue: { resolve: () => ({
      ...structuredClone(analysisBinding), assessment_partition: 'EVALUATION' }) },
    clock: () => '2026-09-06T15:00:00.000Z' });
    assert.equal((await ensureJob(db, transactionalJob)).schema,
      'storylines-ordinary-analysis-job/1.1.0');
  } finally {
    await db.exec('rollback');
  }
  assert.deepEqual(await definitions(db), beforeDefinitions);
  assert.deepEqual((await db.query(`select ordinary_analysis_job_id, schema_version, request
    from public.storyline_analysis_jobs`)).rows, beforeRows);

  await db.exec(forwardMigration);
  assert.deepEqual(await ensureJob(db, legacyJob), { ...structuredClone(legacyJob) });
  assert.equal((await ensureIntake(db, legacyIntake, now)).intake_request.schema,
    'storylines-ordinary-source-intake-request/1.0.0');

  const developmentJob = analysisJob('DEVELOPMENT');
  await assert.rejects(ensureJob(db, developmentJob),
    /ORDINARY_ANALYSIS_JOB_PUBLIC_KEY_CONFLICT/);
  const developmentIntake = intakeRequest('DEVELOPMENT');
  await assert.rejects(ensureIntake(db, developmentIntake, now), /SOURCE_INTAKE_REQUEST_CONFLICT/);

  const newJob = createOrdinaryAnalysisJob({ request: { selection_key: 'metsera-process',
    request_nonce: '33333333-3333-4333-8333-333333333333' }, catalogue: { resolve: () => ({
    ...structuredClone(analysisBinding), assessment_partition: 'EVALUATION' }) },
  clock: () => '2026-09-06T15:00:00.000Z' });
  assert.equal((await ensureJob(db, newJob)).request.binding.assessment_partition, 'EVALUATION');

  const newIntake = createOrdinarySourceIntakeRequest({ request: {
    source_selection_key: 'metsera-proxy',
    source_url: 'https://www.sec.gov/Archives/edgar/data/1000000000/100000000026000001/source.htm',
    request_nonce: '44444444-4444-4444-8444-444444444444' }, catalogue: { resolve: () => ({
    ...structuredClone(intakeBinding), assessment_partition: 'DEVELOPMENT' }) } });
  assert.equal((await ensureIntake(db, newIntake, now)).intake_request.binding.assessment_partition,
    'DEVELOPMENT');

  const invalidIntake = structuredClone(createOrdinarySourceIntakeRequest({ request: {
    source_selection_key: 'invalid-proxy',
    source_url: 'https://www.sec.gov/Archives/edgar/data/1000000000/100000000026000001/source.htm',
    request_nonce: '66666666-6666-4666-8666-666666666666' }, catalogue: { resolve: () => ({
    ...structuredClone(intakeBinding), assessment_partition: 'DEVELOPMENT' }) } }));
  invalidIntake.binding.assessment_partition = 'UNKNOWN';

  for (const invalid of [
    { ...structuredClone(newJob), schema: 'storylines-ordinary-analysis-job/1.0.0' },
    (() => { const value = structuredClone(newJob); delete value.request.binding.assessment_partition;
      return value; })(),
    invalidIntake
  ]) {
    if (Object.hasOwn(invalid, 'ordinary_analysis_job_id')) {
      await assert.rejects(ensureJob(db, invalid), /ORDINARY_ANALYSIS_JOB_INPUT_INVALID/);
    } else {
      await assert.rejects(ensureIntake(db, invalid, now),
        /source_intake_(request_shape|full_binding)/);
    }
  }

  const privileges = (await db.query(`select prosecdef, proconfig,
    has_function_privilege('anon', oid, 'execute') as anon,
    has_function_privilege('authenticated', oid, 'execute') as authenticated,
    has_function_privilege('service_role', oid, 'execute') as service
    from pg_proc where oid = 'public.storyline_ensure_analysis_job(jsonb)'::regprocedure`)).rows[0];
  assert.deepEqual(privileges, { prosecdef: false, proconfig: ['search_path=""'], anon: false,
    authenticated: false, service: true });
});
