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
  '20260910125817_combined_ordinary_analysis_storage.sql',
  '20261018222940_ordinary_analysis_prompt_selection.sql'];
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

function parentJob(intakeId, createdAt, combined = false, promptVersion = '1.2.0') {
  return createOrdinaryAnalysisJob({ request: { selection_key: `intake/${intakeId.split(':')[1]}`,
    request_nonce: '11111111-1111-4111-8111-111111111111' },
  catalogue: { resolve: () => ({ ...structuredClone(binding), extraction_prompt_version: promptVersion, ...(combined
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


const migrationFile = name => fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', name), 'utf8');
async function ensure(db, value) {
  return (await db.query('select public.storyline_ensure_analysis_job($1::jsonb) value',
    [JSON.stringify(value)])).rows[0].value;
}

test('selected prompt SQL preserves legacy and exact selected jobs and refuses malformed selection', async t => {
  const db = await setup(t);
  const base = parentJob(intakeRequest().ordinary_source_intake_id, '2026-10-18T12:00:00.000Z');
  assert.equal(base.schema, 'storylines-ordinary-analysis-job/1.4.0');
  assert.deepEqual(await ensure(db, base), base);
  for (const promptVersion of ['1.2.0', '1.3.0']) for (const combined of [false, true]) {
    const value = parentJob(intakeRequest().ordinary_source_intake_id, base.created_at, combined, promptVersion);
    const args = [value.schema, value.request.public.selection_key, value.request.public.request_nonce,
      value.request.binding.host_id, JSON.stringify(value.request)];
    assert.equal((await db.query('select public.storyline_analysis_job_request_valid($1,$2,$3,$4,$5::jsonb) value',
      args)).rows[0].value, true);
    for (const version of ['1.0.0', null, 1.2, '', undefined]) {
      const changed = structuredClone(value);
      if (version === undefined) delete changed.request.binding.extraction_prompt_version;
      else changed.request.binding.extraction_prompt_version = version;
      await assert.rejects(ensure(db, changed), /INPUT_INVALID/);
    }
    for (const key of ['schema', 'public', 'binding']) {
      const changed = structuredClone(value); delete changed.request[key];
      await assert.rejects(ensure(db, changed), /INPUT_INVALID/);
    }
  }
  const legacy = createOrdinaryAnalysisJob({ request: {
    selection_key: 'legacy', request_nonce: '33333333-3333-4333-8333-333333333333'
  }, catalogue: { resolve: () => binding }, clock: () => base.created_at });
  assert.equal(legacy.schema, 'storylines-ordinary-analysis-job/1.1.0');
  assert.deepEqual(await ensure(db, legacy), legacy);
  await db.exec('reset role');
  await db.exec(migrationFile(migrations.at(-1)));
  await db.exec('set role service_role');
  assert.deepEqual(await ensure(db, legacy), legacy);
  assert.deepEqual(await ensure(db, base), base);
});

test('selected prompt SQL refuses browser roles and rollback with selected jobs', async t => {
  const db = await setup(t);
  const value = parentJob(intakeRequest().ordinary_source_intake_id, '2026-10-18T12:00:00.000Z');
  for (const role of ['anon', 'authenticated']) {
    await db.exec('reset role; set role ' + role);
    await assert.rejects(ensure(db, value), /permission denied/);
    await assert.rejects(db.query('select * from public.storyline_analysis_jobs'), /permission denied/);
  }
  await db.exec('reset role');
  const down = migrationFile('20261018222940_ordinary_analysis_prompt_selection_down');
  await db.exec(down);
  await assert.rejects(ensure(db, value), /INPUT_INVALID/);
  await db.exec(migrationFile(migrations.at(-1)));
  await ensure(db, value);
  await assert.rejects(db.exec(down), /PROMPT_SELECTION_ROLLBACK_REFUSED_NONEMPTY/);
  assert.deepEqual(await ensure(db, value), value);
});

for (const promptVersion of ['1.2.0', '1.3.0']) for (const combined of [false, true]) test('selected prompt retry retains exact instructions, '+promptVersion+', combined=' + combined, async t => {
  const db = await setup(t), now = new Date();
  const createdAt = new Date(now.getTime() - 10000).toISOString();
  const failedAt = new Date(now.getTime() - 5000).toISOString();
  const intake = intakeRequest(), intakeId = intake.ordinary_source_intake_id;
  const parent = parentJob(intakeId, createdAt, combined, promptVersion);
  await ensure(db, parent);
  await db.query('select public.source_intake_ensure($1::jsonb,$2,$3::timestamptz)',
    [JSON.stringify(intake), 'test-host', createdAt]);
  await db.query(`update public.storyline_analysis_jobs set status='FAILED',version=2,
    updated_at=$2::timestamptz,outcome='{"code":"ORDINARY_ANALYSIS_RUN_FAILED"}'::jsonb
    where ordinary_analysis_job_id=$1`, [parent.ordinary_analysis_job_id, failedAt]);
  const claim = { claim_token: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', worker_id: 'test-worker',
    host_id: 'test-host', claimed_at: createdAt, lease_expires_at: new Date(now.getTime()+600000).toISOString() };
  await db.exec('reset role; alter table public.storyline_source_intakes disable trigger source_intake_changes');
  await db.query(`update public.storyline_source_intakes set status='ANALYSIS_ENQUEUED',version=2,
    updated_at=$2::timestamptz,claim=$3::jsonb,analysis_job_id=$4 where ordinary_source_intake_id=$1`,
    [intakeId, failedAt, JSON.stringify(claim), parent.ordinary_analysis_job_id]);
  await db.exec('alter table public.storyline_source_intakes enable trigger source_intake_changes; set role service_role');
  const nonce = '22222222-2222-4222-8222-222222222222';
  const child = createOrdinaryAnalysisRetryJob({ parent: { ...parent, status: 'FAILED', version: 2,
    updated_at: failedAt, outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } },
    ordinary_source_intake_id: intakeId, request_nonce: nonce, clock: () => now.toISOString() });
  assert.equal(child.schema, parent.schema);
  assert.deepEqual(child.request.binding, parent.request.binding);
  const downgraded = structuredClone(child);
  delete downgraded.request.binding.extraction_prompt_version;
  downgraded.schema = 'storylines-ordinary-analysis-job/' + (combined ? '1.3.0' : '1.2.0');
  downgraded.request.schema = downgraded.schema.replace('-job/', '-job-request/');
  await assert.rejects(retry(db, intakeId, downgraded, nonce, now.toISOString()), /RETRY_PARENT_INVALID/);
  const changed = structuredClone(child); changed.request.binding.extraction_prompt_version = '1.0.0';
  await assert.rejects(retry(db, intakeId, changed, nonce, now.toISOString()), /RETRY_INPUT_INVALID/);
  assert.deepEqual(await retry(db, intakeId, child, nonce, now.toISOString()), child);
  assert.deepEqual(await retry(db, intakeId, child, nonce, now.toISOString()), child);
  for (const value of [null, undefined, 14]) {
    const malformed = structuredClone(child);
    if (value === undefined) delete malformed.schema; else malformed.schema = value;
    await assert.rejects(retry(db, intakeId, malformed, nonce, now.toISOString()), /RETRY_INPUT_INVALID/);
  }
});
