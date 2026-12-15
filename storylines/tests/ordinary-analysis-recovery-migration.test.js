'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { createOrdinaryAnalysisJob, createOrdinaryAnalysisRetryJob }
  = require('../lib/storylines/ordinary-analysis-job');
const { createOrdinarySourceIntakeRequest }
  = require('../lib/storylines/ordinary-source-intake-request');

const migrations = ['20260906071647_ordinary_analysis_jobs.sql',
  '20260906103108_shared_source_registry.sql', '20260906111207_ordinary_source_intakes.sql',
  '20260906153142_bind_ordinary_analysis_assessment_partition.sql',
  '20260906231333_ordinary_analysis_failed_job_recovery.sql',
  '20260907225213_ordinary_analysis_serving_attachments.sql',
  '20260910125817_combined_ordinary_analysis_storage.sql'];
const binding = { host_id: 'test-host', source_bundle_id: `local-source-bundle:${'a'.repeat(64)}`,
  extraction_profile_identity: { profile_id: 'phase2-process', version: '2.1.0',
    contract_version: 'storylines-process-extraction/2.1.0', digest: 'b'.repeat(64) },
  source_audit_profile_identity: { profile_id: 'candidate-source-audit', version: '2.1.0',
    contract_version: 'storylines-candidate-source-audit/2.1.0', digest: 'c'.repeat(64) },
  runner_version: 'storylines-local-analysis-runner/1.0.0',
  provider_settings_digest: 'd'.repeat(64), assessment_partition: 'DEVELOPMENT' };

async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  for (const name of migrations) await db.exec(fs.readFileSync(path.join(__dirname, '..',
    'supabase', 'migrations', name), 'utf8'));
  await db.exec('set role service_role');
  return db;
}

function parentJob(intakeId, createdAt, combined = false) {
  return createOrdinaryAnalysisJob({ request: { selection_key: `intake/${intakeId.split(':')[1]}`,
    request_nonce: '11111111-1111-4111-8111-111111111111' },
  catalogue: { resolve: () => ({ ...structuredClone(binding), ...(combined
    ? { combined_source_bundle_id: `combined-local-source-bundle:${'e'.repeat(64)}` } : {}) }) },
  clock: () => createdAt });
}

function intakeRequest() {
  const sourceBinding = { transaction_input: { target_identity: '1000000000', transaction_anchor: {
    issuer_cik: '1000000000', accession_number: '1000000000-26-000001',
    document_role: 'MERGER_PROXY_DEFINITIVE' }, announced_transaction_ordinal: 0 },
  source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
  source_policy: { policy_id: 'source-policy', version: '1.0.0', digest: 'f'.repeat(64) },
  execution_policy: { policy_id: 'execution-policy', version: '1.0.0', digest: '9'.repeat(64) },
  assessment_partition: 'DEVELOPMENT' };
  return createOrdinarySourceIntakeRequest({ request: { source_selection_key: 'source',
    source_url: 'https://www.sec.gov/Archives/edgar/data/1000000000/100000000026000001/source.htm',
    request_nonce: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' },
  catalogue: { resolve: () => sourceBinding } });
}

async function retry(db, intakeId, child, nonce, retryAt) {
  return (await db.query(`select public.storyline_retry_failed_analysis_job(
    $1,$2,$3,$4::timestamptz,$5::jsonb) value`, [intakeId,
    child.request.public.retry_of_job_id, nonce, retryAt, JSON.stringify(child)])).rows[0].value;
}

for (const combined of [false, true]) test(`atomic recovery preserves the failed parent and returns the same advanced child, combined=${combined}`, async t => {
  const db = await setup(t);
  const databaseNow = new Date((await db.query("select date_trunc('milliseconds',clock_timestamp()) value"))
    .rows[0].value);
  const createdAt = new Date(databaseNow.getTime() - 10_000).toISOString();
  const failedAt = new Date(databaseNow.getTime() - 5_000).toISOString();
  const retryAt = databaseNow.toISOString();
  const intake = intakeRequest();
  const intakeId = intake.ordinary_source_intake_id;
  const parent = parentJob(intakeId, createdAt, combined);
  await db.query('select public.storyline_ensure_analysis_job($1::jsonb)', [JSON.stringify(parent)]);
  await db.query('select public.source_intake_ensure($1::jsonb,$2,$3::timestamptz)',
    [JSON.stringify(intake), 'test-host', createdAt]);
  const sourceClaim = { claim_token: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    worker_id: 'source-worker', host_id: 'test-host', claimed_at: createdAt,
    lease_expires_at: new Date(databaseNow.getTime() + 600_000).toISOString() };
  await db.query(`update public.storyline_analysis_jobs set status='FAILED',version=2,
    updated_at=$2::timestamptz,outcome='{"code":"ORDINARY_ANALYSIS_RUN_FAILED"}'::jsonb
    where ordinary_analysis_job_id=$1`, [parent.ordinary_analysis_job_id, failedAt]);
  await db.exec('reset role; alter table public.storyline_source_intakes disable trigger source_intake_changes');
  await db.query(`update public.storyline_source_intakes set status='ANALYSIS_ENQUEUED',version=2,
    updated_at=$2::timestamptz,claim=$3::jsonb,analysis_job_id=$4 where ordinary_source_intake_id=$1`,
  [intakeId, failedAt, JSON.stringify(sourceClaim), parent.ordinary_analysis_job_id]);
  await db.exec('alter table public.storyline_source_intakes enable trigger source_intake_changes; set role service_role');
  const nonce = '22222222-2222-4222-8222-222222222222';
  const child = createOrdinaryAnalysisRetryJob({ parent: { ...structuredClone(parent), status: 'FAILED',
    version: 2, updated_at: failedAt, outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } },
  ordinary_source_intake_id: intakeId, request_nonce: nonce, clock: () => retryAt });
  const wrongVersion = structuredClone(child);
  wrongVersion.schema = combined ? 'storylines-ordinary-analysis-job/1.2.0'
    : 'storylines-ordinary-analysis-job/1.3.0';
  wrongVersion.request.schema = wrongVersion.schema.replace('-job/', '-job-request/');
  await assert.rejects(retry(db, intakeId, wrongVersion, nonce, retryAt), /RETRY_.*INVALID/);
  assert.deepEqual(await retry(db, intakeId, child, nonce, retryAt), child);
  await db.query(`update public.storyline_analysis_jobs set status='PAUSED',version=2,
    updated_at=$3::timestamptz,outcome=$2::jsonb where ordinary_analysis_job_id=$1`,
  [child.ordinary_analysis_job_id, JSON.stringify({ code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE',
    completed_source_units: 23, total_source_units: 229 }),
  new Date(databaseNow.getTime() + 1_000).toISOString()]);
  const repeated = await retry(db, intakeId, child, nonce, retryAt);
  assert.equal(repeated.status, 'PAUSED');
  assert.equal(repeated.ordinary_analysis_job_id, child.ordinary_analysis_job_id);
  const savedParent = (await db.query(`select status,outcome,request from public.storyline_analysis_jobs
    where ordinary_analysis_job_id=$1`, [parent.ordinary_analysis_job_id])).rows[0];
  assert.deepEqual(savedParent, { status: 'FAILED', outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' },
    request: parent.request });
  const otherNonce = '33333333-3333-4333-8333-333333333333';
  const conflict = createOrdinaryAnalysisRetryJob({ parent: { ...structuredClone(parent), status: 'FAILED',
    version: 2, updated_at: failedAt, outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } },
  ordinary_source_intake_id: intakeId, request_nonce: otherNonce, clock: () => retryAt });
  await assert.rejects(retry(db, intakeId, conflict, otherNonce, retryAt),
    /ORDINARY_ANALYSIS_JOB_RETRY_CONFLICT/);
  const privileges = (await db.query(`select prosecdef,proconfig,
    has_function_privilege('anon',oid,'execute') anon,
    has_function_privilege('authenticated',oid,'execute') authenticated,
    has_function_privilege('service_role',oid,'execute') service
    from pg_proc where oid='public.storyline_retry_failed_analysis_job(text,text,text,timestamptz,jsonb)'::regprocedure`))
    .rows[0];
  assert.deepEqual(privileges, { prosecdef: false, proconfig: ['search_path=""'],
    anon: false, authenticated: false, service: true });
});

for (const combined of [false, true]) test(`recovery accepts depth sixteen and refuses depth seventeen without a write, combined=${combined}`, async t => {
  const db = await setup(t);
  const databaseNow = new Date((await db.query("select date_trunc('milliseconds',clock_timestamp()) value"))
    .rows[0].value);
  const createdAt = new Date(databaseNow.getTime() - 10_000).toISOString();
  const failedAt = new Date(databaseNow.getTime() - 5_000).toISOString();
  const retryAt = databaseNow.toISOString();
  const intake = intakeRequest();
  const intakeId = intake.ordinary_source_intake_id;
  let parent = parentJob(intakeId, createdAt, combined);
  await db.query('select public.storyline_ensure_analysis_job($1::jsonb)', [JSON.stringify(parent)]);
  await db.query('select public.source_intake_ensure($1::jsonb,$2,$3::timestamptz)',
    [JSON.stringify(intake), 'test-host', createdAt]);
  const sourceClaim = { claim_token: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    worker_id: 'source-worker', host_id: 'test-host', claimed_at: createdAt,
    lease_expires_at: new Date(databaseNow.getTime() + 600_000).toISOString() };
  await db.exec('reset role; alter table public.storyline_source_intakes disable trigger source_intake_changes');
  await db.query(`update public.storyline_source_intakes set status='ANALYSIS_ENQUEUED',version=2,
    updated_at=$2::timestamptz,claim=$3::jsonb,analysis_job_id=$4 where ordinary_source_intake_id=$1`,
  [intakeId, failedAt, JSON.stringify(sourceClaim), parent.ordinary_analysis_job_id]);
  await db.exec('alter table public.storyline_source_intakes enable trigger source_intake_changes; set role service_role');
  await db.query(`update public.storyline_analysis_jobs set status='FAILED',version=2,
    updated_at=$2::timestamptz,outcome='{"code":"ORDINARY_ANALYSIS_RUN_FAILED"}'::jsonb
    where ordinary_analysis_job_id=$1`, [parent.ordinary_analysis_job_id, failedAt]);
  parent = { ...structuredClone(parent), status: 'FAILED', version: 2, updated_at: failedAt,
    outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } };
  for (let depth = 1; depth <= 16; depth += 1) {
    const nonce = `${depth.toString(16).padStart(8, '0')}-2222-4222-8222-222222222222`;
    const child = createOrdinaryAnalysisRetryJob({ parent, ordinary_source_intake_id: intakeId,
      request_nonce: nonce, clock: () => retryAt });
    await retry(db, intakeId, child, nonce, retryAt);
    await db.query(`update public.storyline_analysis_jobs set status='FAILED',version=2,
      updated_at=$2::timestamptz,outcome='{"code":"ORDINARY_ANALYSIS_RUN_FAILED"}'::jsonb
      where ordinary_analysis_job_id=$1`, [child.ordinary_analysis_job_id, retryAt]);
    parent = { ...structuredClone(child), status: 'FAILED', version: 2,
      outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } };
  }
  const count = Number((await db.query('select count(*) value from public.storyline_analysis_jobs'))
    .rows[0].value);
  const nonce = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  const refused = createOrdinaryAnalysisRetryJob({ parent, ordinary_source_intake_id: intakeId,
    request_nonce: nonce, clock: () => retryAt });
  await assert.rejects(retry(db, intakeId, refused, nonce, retryAt), /RETRY_DEPTH_EXCEEDED/);
  assert.equal(Number((await db.query('select count(*) value from public.storyline_analysis_jobs'))
    .rows[0].value), count);
});
