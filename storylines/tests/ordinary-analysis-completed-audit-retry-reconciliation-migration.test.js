'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { createCompletedAuditRetryReconciliationProof,
  validateCompletedAuditRetryReconciliationProof,
  validateCompletedAuditRetryReconciliation }
  = require('../lib/storylines/ordinary-analysis-completed-audit-retry-reconciliation');

const directory = path.join(__dirname, '..', 'supabase', 'migrations');
const migrations = ['20260906071647_ordinary_analysis_jobs.sql',
  '20260906103108_shared_source_registry.sql',
  '20260906111207_ordinary_source_intakes.sql',
  '20260906153142_bind_ordinary_analysis_assessment_partition.sql',
  '20260906231333_ordinary_analysis_failed_job_recovery.sql',
  '20260907225213_ordinary_analysis_serving_attachments.sql',
  '20260908000008_ordinary_analysis_audit_retry_claim.sql',
  '20260908074939_ordinary_analysis_provider_uncertain_audit_retry.sql',
  '20260908081438_ordinary_analysis_completed_audit_retry_reconciliation.sql'];
const downPath = path.join(directory,
  '20260908081438_ordinary_analysis_completed_audit_retry_reconciliation_down');
const hex = character => character.repeat(64);
const binding = { host_id: 'test-host', source_bundle_id: `local-source-bundle:${hex('1')}`,
  extraction_profile_identity: { profile_id: 'extract', version: '2.1.0',
    contract_version: 'storylines-process-extraction/2.1.0', digest: hex('2') },
  source_audit_profile_identity: { profile_id: 'candidate-source-audit', version: '2.1.0',
    contract_version: 'storylines-candidate-source-audit/2.1.0', digest: hex('3') },
  runner_version: 'storylines-local-analysis-runner/1.0.0',
  provider_settings_digest: hex('4'), assessment_partition: 'DEVELOPMENT' };

function queued(nonce = '11111111-1111-4111-8111-111111111111') {
  return createOrdinaryAnalysisJob({ request: { selection_key: 'completed-audit-retry',
    request_nonce: nonce }, catalogue: { resolve: () => structuredClone(binding) },
  clock: () => '2026-09-08T12:00:00.000Z' });
}

function proof(job, overrides = {}) {
  const body = { schema: 'storylines-ordinary-analysis-completed-audit-retry-reconciliation-proof/1.0.0',
    ordinary_analysis_job_id: job.ordinary_analysis_job_id, expected_job_version: 33,
    expected_job_request: job.request, expected_host_id: binding.host_id,
    expected_prior_status: 'RECOVERY_REQUIRED',
    expected_prior_outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' },
    original_worker_state_schema: 'storylines-ordinary-analysis-worker-state/1.4.0',
    original_worker_record_sha256: hex('5'), original_worker_file_sha256: hex('6'),
    audit_run_id: `candidate-source-audit-run:${hex('7')}`,
    base_analysis_snapshot_id: `analysis-snapshot:${hex('8')}`,
    base_analysis_snapshot_digest: hex('9'),
    audit_profile_identity: structuredClone(binding.source_audit_profile_identity),
    audit_batch_id: `candidate-source-audit-batch:${hex('a')}`,
    failed_model_run_id: `candidate-source-audit-model-run:${hex('b')}`,
    completed_model_run_id: `candidate-source-audit-model-run:${hex('c')}`,
    model_request_digest: `model-request:${hex('d')}`, provider_request_digest: hex('e'),
    provider_invocation_digest: hex('f'),
    original_attempt_id: `codex-cli-attempt:${hex('1')}`,
    original_attempt_record_sha256: hex('2'),
    retry_attempt_id: `codex-cli-attempt:${hex('3')}`,
    retry_attempt_record_sha256: hex('4'), accepted_retry_validation_digest: hex('5'),
    recovery_reservation_event_id: `candidate-source-audit-recovery-event:${hex('6')}`,
    recovery_completion_event_id: `candidate-source-audit-recovery-event:${hex('7')}`,
    completed_batch_ids_digest: hex('8'), completed_batch_count: 10, total_batch_count: 95,
    completed_source_units: 229, total_source_units: 229,
    expected_durable_reserved_calls: 284,
    resulting_outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE',
      completed_source_units: 229, total_source_units: 229 }, ...overrides };
  return { reconciliation_proof_id:
    contentId('ordinary-analysis-completed-audit-retry-reconciliation-proof', body), ...body };
}

async function setup(t, through = migrations.length) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.exec('alter default privileges grant all on tables to service_role;');
  for (const name of migrations.slice(0, through)) {
    await db.exec(fs.readFileSync(path.join(directory, name), 'utf8'));
  }
  return db;
}

async function makeRecoverable(db, job, version = 33) {
  await db.query('select public.storyline_ensure_analysis_job($1::jsonb)', [JSON.stringify(job)]);
  await db.query(`update public.storyline_analysis_jobs set status='RECOVERY_REQUIRED',version=$2,
    claim=null,outcome='{"code":"ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN"}'::jsonb,
    updated_at=clock_timestamp() where ordinary_analysis_job_id=$1`,
  [job.ordinary_analysis_job_id, version]);
}

async function savedRow(db, id) {
  return (await db.query(`select status,version,request,host_id,claim,outcome,created_at,updated_at
    from public.storyline_analysis_jobs where ordinary_analysis_job_id=$1`, [id])).rows[0];
}

async function reconcile(db, value) {
  return (await db.query(`select public.storyline_reconcile_completed_analysis_audit_retry(
    $1::jsonb) value`, [JSON.stringify(value)])).rows[0].value;
}

function reseal(value) {
  const { reconciliation_proof_id: ignored, ...body } = value;
  return { reconciliation_proof_id:
    contentId('ordinary-analysis-completed-audit-retry-reconciliation-proof', body), ...body };
}

test('completed audit retry reconciles exact recovery once and preserves all identities', async t => {
  const db = await setup(t);
  const job = queued();
  await makeRecoverable(db, job);
  const sealed = proof(job);
  const proofInput = structuredClone(sealed);
  for (const key of ['reconciliation_proof_id', 'schema', 'expected_prior_status',
    'expected_prior_outcome', 'original_worker_state_schema', 'resulting_outcome']) {
    delete proofInput[key];
  }
  assert.deepEqual(createCompletedAuditRetryReconciliationProof(proofInput), sealed);
  assert.equal(validateCompletedAuditRetryReconciliationProof(sealed), sealed);
  await db.exec('set role service_role');
  const first = await reconcile(db, sealed);
  assert.equal(validateCompletedAuditRetryReconciliation(first), first);
  assert.equal(first.job.status, 'PAUSED');
  assert.equal(first.job.version, 34);
  assert.equal(first.job.claim, null);
  assert.deepEqual(first.job.outcome, sealed.resulting_outcome);
  assert.deepEqual(first.reconciliation.proof, sealed);
  const { reconciliation_id: ignored, ...receiptBody } = first.reconciliation;
  assert.equal(first.reconciliation.reconciliation_id,
    contentId('ordinary-analysis-completed-audit-retry-reconciliation', receiptBody));
  assert.equal(first.reconciliation.ordinary_analysis_job_id, job.ordinary_analysis_job_id);
  assert.equal(first.reconciliation.prior_job_version, 33);
  assert.equal(first.reconciliation.resulting_job_version, 34);
  assert.equal(first.reconciliation.resulting_status, 'PAUSED');
  assert.deepEqual(first.reconciliation.resulting_outcome, sealed.resulting_outcome);
  assert.equal(first.job.updated_at, first.reconciliation.reconciled_at);
  const after = await savedRow(db, job.ordinary_analysis_job_id);
  assert.equal(after.claim, null);
  assert.deepEqual(await reconcile(db, sealed), first);
  assert.deepEqual(await savedRow(db, job.ordinary_analysis_job_id), after);
  const stored = (await db.query(`select reconciliation_proof_id,reconciliation
    from public.storyline_analysis_completed_audit_retry_reconciliations`)).rows[0];
  assert.equal(stored.reconciliation_proof_id, sealed.reconciliation_proof_id);
  assert.deepEqual(stored.reconciliation, first.reconciliation);

  await db.query(`update public.storyline_analysis_jobs set status='RECOVERY_REQUIRED',version=40,
    claim=null,outcome='{"code":"ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN"}'::jsonb
    where ordinary_analysis_job_id=$1`, [job.ordinary_analysis_job_id]);
  const laterProof = proof(job, { expected_job_version: 40,
    recovery_completion_event_id: `candidate-source-audit-recovery-event:${hex('9')}` });
  const later = await reconcile(db, laterProof);
  assert.equal(later.job.status, 'PAUSED');
  assert.equal(later.job.version, 41);
  assert.equal((await db.query(`select count(*)::int count from
    public.storyline_analysis_completed_audit_retry_reconciliations`)).rows[0].count, 2);
});

test('general positive counts are accepted independently of the recorded runtime counts', async t => {
  const db = await setup(t);
  const job = queued();
  await makeRecoverable(db, job);
  const sealed = proof(job, { completed_batch_count: 2, total_batch_count: 3,
    completed_source_units: 7, total_source_units: 7, expected_durable_reserved_calls: 11,
    resulting_outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE',
      completed_source_units: 7, total_source_units: 7 } });
  await db.exec('set role service_role');
  const result = await reconcile(db, sealed);
  assert.equal(result.job.version, 34);
  assert.deepEqual(result.job.outcome, sealed.resulting_outcome);
});

test('conflicts and every wrong binding refuse without changing the job', async t => {
  const mutations = [
    ['request', ({ expected_job_request: request }) => ({ expected_job_request: { ...request,
      binding: { ...request.binding, provider_settings_digest: hex('0') } } })],
    ['host', () => ({ expected_host_id: 'other-host' })],
    ['version', () => ({ expected_job_version: 32 })],
    ['job id', () => ({ ordinary_analysis_job_id: `ordinary-analysis-job:${hex('0')}` })],
    ['worker hash', () => ({ original_worker_record_sha256: hex('0') })],
    ['batch count', () => ({ completed_batch_count: 11 })],
    ['source count', () => ({ completed_source_units: 228,
      resulting_outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE', completed_source_units: 228,
        total_source_units: 229 } })],
    ['reservation count', () => ({ expected_durable_reserved_calls: 285 })],
    ['audit profile', ({ audit_profile_identity: identity }) => ({ audit_profile_identity:
      { ...identity, digest: hex('0') } })]
  ];
  const sealOnlyBindings = new Set(['worker hash', 'batch count', 'reservation count']);
  for (const [label, mutate] of mutations) {
    await t.test(label, async child => {
      const db = await setup(child);
      const job = queued();
      await makeRecoverable(db, job);
      const before = await savedRow(db, job.ordinary_analysis_job_id);
      await db.exec('set role service_role');
      const base = proof(job);
      const changed = sealOnlyBindings.has(label)
        ? Object.assign(base, mutate(base)) : proof(job, mutate(base));
      await assert.rejects(reconcile(db, changed),
        /COMPLETED_AUDIT_RETRY_RECONCILIATION_(PROOF|STATE)_INVALID/);
      assert.deepEqual(await savedRow(db, job.ordinary_analysis_job_id), before);
      assert.equal((await db.query(`select count(*)::int count from
        public.storyline_analysis_completed_audit_retry_reconciliations`)).rows[0].count, 0);
    });
  }

  await t.test('conflicting proof after success', async child => {
    const db = await setup(child);
    const job = queued();
    await makeRecoverable(db, job);
    await db.exec('set role service_role');
    await reconcile(db, proof(job));
    const before = await savedRow(db, job.ordinary_analysis_job_id);
    await assert.rejects(reconcile(db, proof(job, { expected_durable_reserved_calls: 285 })),
      /COMPLETED_AUDIT_RETRY_RECONCILIATION_STATE_INVALID/);
    assert.deepEqual(await savedRow(db, job.ordinary_analysis_job_id), before);
  });

  await t.test('similar paused row without receipt', async child => {
    const db = await setup(child);
    const job = queued();
    await makeRecoverable(db, job, 34);
    const sealed = proof(job);
    await db.query(`update public.storyline_analysis_jobs set status='PAUSED',claim=null,
      outcome=$2::jsonb where ordinary_analysis_job_id=$1`,
    [job.ordinary_analysis_job_id, JSON.stringify(sealed.resulting_outcome)]);
    const before = await savedRow(db, job.ordinary_analysis_job_id);
    await db.exec('set role service_role');
    await assert.rejects(reconcile(db, sealed), /COMPLETED_AUDIT_RETRY_RECONCILIATION_STATE_INVALID/);
    assert.deepEqual(await savedRow(db, job.ordinary_analysis_job_id), before);
  });
});

test('RPC and receipt table are service-only under RLS', async t => {
  const db = await setup(t);
  const job = queued();
  await makeRecoverable(db, job);
  const sealed = proof(job);
  const security = (await db.query(`select prosecdef,proconfig,
    has_function_privilege('anon',oid,'execute') anon,
    has_function_privilege('authenticated',oid,'execute') authenticated,
    has_function_privilege('service_role',oid,'execute') service from pg_proc where oid=
    'public.storyline_reconcile_completed_analysis_audit_retry(jsonb)'::regprocedure`)).rows[0];
  assert.deepEqual(security, { prosecdef: false, proconfig: ['search_path=""'],
    anon: false, authenticated: false, service: true });
  const tableSecurity = (await db.query(`select c.relrowsecurity,
    has_table_privilege('service_role',c.oid,'select') service_select,
    has_table_privilege('service_role',c.oid,'insert') service_insert,
    has_table_privilege('service_role',c.oid,'update') service_update,
    has_table_privilege('service_role',c.oid,'delete') service_delete,
    has_table_privilege('anon',c.oid,'select') anon_select,
    has_table_privilege('authenticated',c.oid,'select') authenticated_select
    from pg_class c where c.oid=
    'public.storyline_analysis_completed_audit_retry_reconciliations'::regclass`)).rows[0];
  assert.deepEqual(tableSecurity, { relrowsecurity: true, service_select: true,
    service_insert: true, service_update: false, service_delete: false,
    anon_select: false, authenticated_select: false });
  await db.exec('set role anon');
  await assert.rejects(reconcile(db, sealed), /permission denied/);
  await db.exec('reset role; set role authenticated');
  await assert.rejects(reconcile(db, sealed), /permission denied/);
});

test('malformed and contradictory proof shapes are refused without writes', async t => {
  const cases = [
    ['null', () => null],
    ['array', () => []],
    ['extra key', value => reseal({ ...value, extra: true })],
    ['missing key', value => { const copy = { ...value }; delete copy.audit_run_id; return reseal(copy); }],
    ['wrong schema', value => reseal({ ...value, schema: 'wrong' })],
    ['string version', value => reseal({ ...value, expected_job_version: '33' })],
    ['zero count', value => reseal({ ...value, completed_batch_count: 0 })],
    ['negative count', value => reseal({ ...value, expected_durable_reserved_calls: -1 })],
    ['fractional count', value => reseal({ ...value, total_source_units: 229.5 })],
    ['unsafe count', value => reseal({ ...value, total_batch_count: 9007199254740992 })],
    ['completed batches equal total', value => reseal({ ...value, completed_batch_count: 95 })],
    ['same attempt IDs', value => reseal({ ...value, retry_attempt_id: value.original_attempt_id })],
    ['same model IDs', value => reseal({ ...value,
      completed_model_run_id: value.failed_model_run_id })],
    ['same recovery event IDs', value => reseal({ ...value,
      recovery_completion_event_id: value.recovery_reservation_event_id })],
    ['numeric host', value => reseal({ ...value, expected_host_id: 7 })],
    ['digest wrong type', value => reseal({ ...value, provider_request_digest: 7 })],
    ['outcome contradicts counts', value => reseal({ ...value,
      resulting_outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE',
        completed_source_units: 228, total_source_units: 229 } })]
  ];
  for (const [label, mutate] of cases) {
    await t.test(label, async child => {
      const db = await setup(child);
      const job = queued();
      await makeRecoverable(db, job);
      const before = await savedRow(db, job.ordinary_analysis_job_id);
      await db.exec('set role service_role');
      await assert.rejects(reconcile(db, mutate(proof(job))),
        /COMPLETED_AUDIT_RETRY_RECONCILIATION_PROOF_INVALID/);
      assert.deepEqual(await savedRow(db, job.ordinary_analysis_job_id), before);
      assert.equal((await db.query(`select count(*)::int count from
        public.storyline_analysis_completed_audit_retry_reconciliations`)).rows[0].count, 0);
    });
  }
});

test('receipt insertion failure rolls back the preceding job update atomically', async t => {
  const db = await setup(t);
  const job = queued();
  await makeRecoverable(db, job);
  const before = await savedRow(db, job.ordinary_analysis_job_id);
  await db.exec(`revoke insert on table
    public.storyline_analysis_completed_audit_retry_reconciliations from service_role;
    set role service_role;`);
  await assert.rejects(reconcile(db, proof(job)), /permission denied/);
  assert.deepEqual(await savedRow(db, job.ordinary_analysis_job_id), before);
  assert.equal((await db.query(`select count(*)::int count from
    public.storyline_analysis_completed_audit_retry_reconciliations`)).rows[0].count, 0);
});

test('forward and down preserve old functions and job data, and populated rollback refuses', async t => {
  const db = await setup(t, migrations.length - 1);
  const oldDefinition = async signature => (await db.query(
    `select pg_get_functiondef($1::regprocedure) value`, [signature])).rows[0].value;
  const oldSignatures = [
    'public.storyline_claim_analysis_job(text,text,bigint,text,timestamp with time zone,timestamp with time zone)',
    'public.storyline_claim_analysis_job_audit_retry(text,bigint,jsonb,jsonb)',
    'public.storyline_claim_analysis_job_provider_uncertain_audit_retry(text,bigint,jsonb,jsonb)'];
  const definitions = await Promise.all(oldSignatures.map(oldDefinition));
  const job = queued();
  await makeRecoverable(db, job);
  const before = await savedRow(db, job.ordinary_analysis_job_id);
  await db.exec(fs.readFileSync(path.join(directory, migrations.at(-1)), 'utf8'));
  assert.deepEqual(await Promise.all(oldSignatures.map(oldDefinition)), definitions);
  assert.deepEqual(await savedRow(db, job.ordinary_analysis_job_id), before);
  await db.exec(fs.readFileSync(downPath, 'utf8'));
  assert.deepEqual(await Promise.all(oldSignatures.map(oldDefinition)), definitions);
  assert.deepEqual(await savedRow(db, job.ordinary_analysis_job_id), before);
  assert.equal((await db.query(`select to_regprocedure(
    'public.storyline_reconcile_completed_analysis_audit_retry(jsonb)') value`)).rows[0].value, null);

  await db.exec(fs.readFileSync(path.join(directory, migrations.at(-1)), 'utf8'));
  await db.exec('set role service_role');
  await reconcile(db, proof(job));
  await db.exec('reset role');
  const after = await savedRow(db, job.ordinary_analysis_job_id);
  await assert.rejects(db.exec(fs.readFileSync(downPath, 'utf8')),
    /ROLLBACK_REQUIRES_EMPTY_RECEIPTS/);
  assert.deepEqual(await savedRow(db, job.ordinary_analysis_job_id), after);
  assert.notEqual((await db.query(`select to_regprocedure(
    'public.storyline_reconcile_completed_analysis_audit_retry(jsonb)') value`)).rows[0].value, null);
});
