'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { createAuditRecoveryTerminalisationProof }
  = require('../lib/storylines/ordinary-analysis-audit-recovery-terminalisation');

const directory = path.join(__dirname, '..', 'supabase', 'migrations');
const migrations = ['20260906071647_ordinary_analysis_jobs.sql',
  '20260906103108_shared_source_registry.sql', '20260906111207_ordinary_source_intakes.sql',
  '20260906153142_bind_ordinary_analysis_assessment_partition.sql',
  '20260906231333_ordinary_analysis_failed_job_recovery.sql',
  '20260907225213_ordinary_analysis_serving_attachments.sql',
  '20260908000008_ordinary_analysis_audit_retry_claim.sql',
  '20260908000009_ordinary_analysis_audit_recovery_exhausted.sql'];
const hex = character => character.repeat(64);
const binding = { host_id: 'test-host', source_bundle_id: `local-source-bundle:${hex('1')}`,
  extraction_profile_identity: { profile_id: 'extract', version: '2.1',
    contract_version: 'extract/2.1', digest: hex('2') },
  source_audit_profile_identity: { profile_id: 'audit', version: '2.1',
    contract_version: 'audit/2.1', digest: hex('3') }, runner_version: 'runner/1',
  provider_settings_digest: hex('4'), assessment_partition: 'DEVELOPMENT' };
function proof(job, overrides = {}) {
  return createAuditRecoveryTerminalisationProof({ ordinary_analysis_job_id: job.ordinary_analysis_job_id,
    expected_job_version: 9, expected_job_request: job.request, expected_host_id: binding.host_id,
    original_worker_state_record_sha256: hex('5'), original_worker_state_file_sha256: hex('6'),
    audit_run_id: `candidate-source-audit-run:${hex('7')}`,
    audit_batch_id: `candidate-source-audit-batch:${hex('8')}`,
    failed_model_run_id: `candidate-source-audit-model-run:${hex('9')}`,
    model_request_digest: `model-request:${hex('a')}`, provider_request_digest: hex('b'),
    provider_invocation_digest: hex('c'), original_attempt: {
      attempt_id: `codex-cli-attempt:${hex('d')}`, journal_record_sha256: hex('e'),
      journal_file_sha256: hex('f'), state: 'TRANSPORT_FAILED', failure_code: 'CODEX_CLI_TIMEOUT',
      exit_signal: 'SIGTERM', final_response_state: 'MISSING' }, retry_attempt: {
      attempt_id: `codex-cli-attempt:${hex('0')}`, retry_of_attempt_id: `codex-cli-attempt:${hex('d')}`,
      journal_record_sha256: hex('1'), journal_file_sha256: hex('2'), state: 'TRANSPORT_FAILED',
      failure_code: 'CODEX_CLI_TIMEOUT', exit_signal: 'SIGTERM', final_response_state: 'MISSING' },
    exhausted_durable_reserved_calls: 273, ...overrides });
}

test('one exact transaction persists proof and terminalises once', async t => {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.exec('alter default privileges grant all on tables to service_role;');
  for (const name of migrations) await db.exec(fs.readFileSync(path.join(directory, name), 'utf8'));
  const queued = createOrdinaryAnalysisJob({ request: { selection_key: 'secureworks',
    request_nonce: '11111111-1111-4111-8111-111111111111' },
  catalogue: { resolve: () => structuredClone(binding) }, clock: () => '2026-09-08T12:00:00.000Z' });
  await db.query('select public.storyline_ensure_analysis_job($1::jsonb)', [JSON.stringify(queued)]);
  await db.query(`update public.storyline_analysis_jobs set status='RECOVERY_REQUIRED',version=9,
    claim=null,outcome='{"code":"ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN"}'::jsonb
    where ordinary_analysis_job_id=$1`, [queued.ordinary_analysis_job_id]);
  const sealed = proof(queued);
  await db.exec('set role service_role');
  const call = () => db.query(`select public.storyline_fail_exhausted_analysis_audit_recovery(
    $1::jsonb) value`, [JSON.stringify(sealed)]).then(value => value.rows[0].value);
  const first = await call();
  assert.equal(first.job.status, 'FAILED'); assert.equal(first.job.version, 10);
  assert.deepEqual(first.job.outcome, { code: 'ORDINARY_ANALYSIS_AUDIT_RECOVERY_EXHAUSTED' });
  assert.equal(first.job.updated_at, first.terminalisation.terminalised_at);
  assert.deepEqual(first.terminalisation.proof, sealed);
  assert.deepEqual(await call(), first);
  assert.equal((await db.query('select count(*)::int count from public.storyline_analysis_audit_recovery_terminalisations')).rows[0].count, 1);
  const security = (await db.query(`select prosecdef,proconfig,
    has_function_privilege('anon',oid,'execute') anon,
    has_function_privilege('authenticated',oid,'execute') authenticated,
    has_function_privilege('service_role',oid,'execute') service from pg_proc where oid=
    'public.storyline_fail_exhausted_analysis_audit_recovery(jsonb)'::regprocedure`)).rows[0];
  assert.deepEqual(security, { prosecdef: false, proconfig: ['search_path=""'],
    anon: false, authenticated: false, service: true });
  const tableSecurity = (await db.query(`select
    has_table_privilege('service_role',oid,'select') service_select,
    has_table_privilege('service_role',oid,'insert') service_insert,
    has_table_privilege('service_role',oid,'update') service_update,
    has_table_privilege('service_role',oid,'delete') service_delete,
    has_table_privilege('service_role',oid,'truncate') service_truncate,
    has_table_privilege('service_role',oid,'references') service_references,
    has_table_privilege('service_role',oid,'trigger') service_trigger,
    has_table_privilege('anon',oid,'select') anon_select,
    has_table_privilege('authenticated',oid,'select') authenticated_select
    from pg_class where oid='public.storyline_analysis_audit_recovery_terminalisations'::regclass`)).rows[0];
  assert.deepEqual(tableSecurity, { service_select: true, service_insert: true,
    service_update: false, service_delete: false, service_truncate: false,
    service_references: false, service_trigger: false,
    anon_select: false, authenticated_select: false });
  const stateBeforeConflict = (await db.query(`select status,version,request,claim,outcome,updated_at
    from public.storyline_analysis_jobs where ordinary_analysis_job_id=$1`,
  [queued.ordinary_analysis_job_id])).rows[0];
  await assert.rejects(db.query(`select public.storyline_fail_exhausted_analysis_audit_recovery(
    $1::jsonb)`, [JSON.stringify(proof(queued, { exhausted_durable_reserved_calls: 274 }))]),
  /STATE_INVALID/);
  assert.deepEqual((await db.query(`select status,version,request,claim,outcome,updated_at
    from public.storyline_analysis_jobs where ordinary_analysis_job_id=$1`,
  [queued.ordinary_analysis_job_id])).rows[0], stateBeforeConflict);
  await db.exec('reset role');
  const down = fs.readFileSync(path.join(directory,
    '20260908000009_ordinary_analysis_audit_recovery_exhausted_down'), 'utf8');
  await assert.rejects(db.exec(down), /ROLLBACK_REFUSED/);
  await db.exec(`update public.storyline_analysis_jobs
    set outcome='{"code":"ORDINARY_ANALYSIS_RUN_FAILED"}'::jsonb`);
  await assert.rejects(db.exec(down), /ROLLBACK_REFUSED/);
  await db.exec(`delete from public.storyline_analysis_audit_recovery_terminalisations;
    update public.storyline_analysis_jobs
    set outcome='{"code":"ORDINARY_ANALYSIS_AUDIT_RECOVERY_EXHAUSTED"}'::jsonb`);
  await assert.rejects(db.exec(down), /ROLLBACK_REFUSED/);
  await db.exec(`update public.storyline_analysis_jobs
    set outcome='{"code":"ORDINARY_ANALYSIS_RUN_FAILED"}'::jsonb`);
  await db.exec(down);
  assert.equal((await db.query(`select to_regprocedure(
    'public.storyline_fail_exhausted_analysis_audit_recovery(jsonb)') value`)).rows[0].value, null);
});

test('migration refuses unrelated prior-branch drift without changing it', async t => {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  for (const name of migrations.slice(0, -1)) {
    await db.exec(fs.readFileSync(path.join(directory, name), 'utf8'));
  }
  const readDefinition = async () => (await db.query(`select pg_get_constraintdef(oid) value
    from pg_constraint where conrelid='public.storyline_analysis_jobs'::regclass
      and conname='storyline_analysis_jobs_state_check'`)).rows[0].value;
  const prior = await readDefinition();
  const drift = prior.replace("'RUNNING'::text", "'RUNNING_DRIFT'::text");
  assert.notEqual(drift, prior);
  await db.exec(`alter table public.storyline_analysis_jobs
    drop constraint storyline_analysis_jobs_state_check;
    alter table public.storyline_analysis_jobs
    add constraint storyline_analysis_jobs_state_check ${drift};`);
  const before = await readDefinition();
  await assert.rejects(db.exec(fs.readFileSync(path.join(directory,
    migrations[migrations.length - 1]), 'utf8')), /CONSTRAINT_INVALID/);
  assert.equal(await readDefinition(), before);
  assert.equal((await db.query(`select to_regclass(
    'public.storyline_analysis_audit_recovery_terminalisations') value`)).rows[0].value, null);
});
