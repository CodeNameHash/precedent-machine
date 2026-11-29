'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { EXPECTED_AUDIT_PROFILE_IDENTITY, createOrdinaryNegativeDisclosureJob,
  createOrdinaryNegativeDisclosureRetryJob,
  transitionOrdinaryNegativeDisclosureJob }
  = require('../lib/storylines/ordinary-negative-disclosure-job');
const { createSupabaseOrdinaryNegativeDisclosureJobStore }
  = require('../lib/server/ordinary-negative-disclosure-job-store');

const migrationName = '20260909134437_ordinary_negative_disclosure_jobs.sql';
const retryMigrationName = '20260909165145_ordinary_negative_disclosure_retry.sql';
const hex = value => value.repeat(64);
const token = '11111111-1111-4111-8111-111111111111';
const otherToken = '22222222-2222-4222-8222-222222222222';
const snapshotId = `analysis-snapshot:${hex('e')}`;
const binding = {
  host_id: 'negative-test-host', source_bundle_id: `local-source-bundle:${hex('a')}`,
  extraction_profile_identity: { profile_id: 'phase2-process', version: '2.1.0',
    contract_version: 'storylines-process-extraction/2.0.0', digest: hex('b') },
  source_audit_profile_identity: { profile_id: 'storylines-candidate-source-audit', version: '2.1.0',
    contract_version: 'storylines-candidate-source-audit/2.1.0', digest: hex('c') },
  runner_version: 'storylines-local-analysis-runner/1.0.0',
  provider_settings_digest: hex('d'), assessment_partition: 'DEVELOPMENT'
};

async function setup(t, { partition = 'DEVELOPMENT', ready = true, retry = false } = {}) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  const migrations = ['20260906071647_ordinary_analysis_jobs.sql',
    '20260906103108_shared_source_registry.sql', '20260906111207_ordinary_source_intakes.sql',
    '20260906153142_bind_ordinary_analysis_assessment_partition.sql', migrationName];
  if (retry) migrations.push(retryMigrationName);
  for (const name of migrations) {
    await db.exec(fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', name), 'utf8'));
  }
  const parent = structuredClone(createOrdinaryAnalysisJob({ request: { selection_key: 'negative-fixture',
    request_nonce: token }, catalogue: { resolve: () => ({ ...binding, assessment_partition: partition }) } }));
  if (ready) {
    parent.status = 'READY'; parent.version = 2;
    parent.outcome = { analysis_run_id: `analysis-run:${hex('f')}`,
      analysis_snapshot_id: snapshotId, candidate_source_audit_id: `candidate-source-audit:${hex('1')}`,
      completed_source_units: 2, total_source_units: 2 };
  }
  await db.query(`insert into public.storyline_analysis_jobs
    (ordinary_analysis_job_id,schema_version,selection_key,request_nonce,host_id,request,
      status,version,created_at,updated_at,claim,outcome)
    values($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,null,$11::jsonb)`,
  [parent.ordinary_analysis_job_id, parent.schema, parent.request.public.selection_key,
    parent.request.public.request_nonce, binding.host_id, JSON.stringify(parent.request),
    parent.status, parent.version, parent.created_at, parent.updated_at,
    parent.outcome === null ? null : JSON.stringify(parent.outcome)]);
  const request = { ordinary_analysis_job_id: parent.ordinary_analysis_job_id,
    analysis_snapshot_id: snapshotId, source_bundle_id: binding.source_bundle_id,
    background_examination_scope_id: `background-examination-scope:${hex('2')}`,
    audit_profile_identity: EXPECTED_AUDIT_PROFILE_IDENTITY,
    ordinary_result_receipt_id: `ordinary-analysis-result-package-receipt:${hex('4')}`,
    host_id: binding.host_id, provider_settings_digest: binding.provider_settings_digest };
  const queued = { schema: 'storylines-ordinary-negative-disclosure-job/1.0.0',
    negative_disclosure_job_id: contentId('ordinary-negative-disclosure-job', request),
    request, status: 'QUEUED', version: 0, created_at: parent.created_at,
    updated_at: parent.created_at, claim: null, outcome: null };
  await db.exec('set role service_role');
  return { db, parent, queued };
}

async function save(db, state, expectedVersion = null, claimToken = null) {
  return (await db.query(`select public.storyline_save_negative_disclosure_job(
    $1::text,$2::bigint,$3::jsonb,$4::text) as value`,
  [state.negative_disclosure_job_id, expectedVersion, JSON.stringify(state), claimToken])).rows[0].value;
}

function running(queued, claimToken = token) {
  const now = new Date().toISOString();
  return { ...structuredClone(queued), status: 'RUNNING', version: queued.version + 1,
    updated_at: now, outcome: null, claim: { claim_token: claimToken, worker_id: 'negative-worker',
      host_id: queued.request.host_id, provider_timeout_ms: 600000, claimed_at: now,
      lease_expires_at: new Date(Date.parse(now) + 660000).toISOString() } };
}

function paused(active) {
  return { ...structuredClone(active), status: 'PAUSED', version: active.version + 1,
    updated_at: new Date().toISOString(), claim: null,
    outcome: { audit_run_id: `candidate-source-audit-run:${hex('5')}` } };
}

function failed(active) {
  return { ...paused(active), status: 'FAILED',
    outcome: { code: 'ORDINARY_NEGATIVE_DISCLOSURE_BINDING_DRIFT' } };
}

function retryState(predecessor, changes = {}) {
  const { request: requestChanges = {}, created_at: providedCreatedAt,
    updated_at: providedUpdatedAt, ...jobChanges } = changes;
  const baseRequest = Object.fromEntries(Object.entries(predecessor.request)
    .filter(([key]) => key !== 'retry_of_negative_disclosure_job_id'));
  const request = { ...baseRequest,
    retry_of_negative_disclosure_job_id: predecessor.negative_disclosure_job_id,
    ...requestChanges };
  const createdAt = providedCreatedAt || new Date(
    Date.parse(predecessor.updated_at) + 1).toISOString();
  return { schema: 'storylines-ordinary-negative-disclosure-job/1.1.0',
    negative_disclosure_job_id: contentId('ordinary-negative-disclosure-job', request),
    request, status: 'QUEUED', version: 0, created_at: createdAt,
    updated_at: providedUpdatedAt || createdAt, claim: null, outcome: null, ...jobChanges };
}

function readyMetadata(active, aggregate = 'NOT_DISCLOSED_IN_EXAMINED_BACKGROUND_SECTION') {
  const request = active.request;
  const source = { background_examination_scope_id: request.background_examination_scope_id,
    source_bundle_id: request.source_bundle_id, analysis_snapshot_id: request.analysis_snapshot_id };
  const claim = { claim_id: 'exclusivity.arrangement_disclosed_in_background',
    statement: 'No exclusivity arrangement is disclosed in the examined Background section.' };
  const audit = { schema: 'storylines-candidate-source-audit/2.4.0',
    candidate_source_audit_id: `candidate-source-audit:${hex('6')}`,
    base_analysis_snapshot_id: request.analysis_snapshot_id,
    audit_profile: request.audit_profile_identity,
    negative_disclosure_examination: { schema: 'storylines-negative-disclosure-examination/1.0.0',
      source_scope: source, examiner: { origin: 'MACHINE' }, claim, aggregate_state: aggregate } };
  const inventory = aggregate === 'NOT_DISCLOSED_IN_EXAMINED_BACKGROUND_SECTION'
    ? { schema: 'storylines-ordinary-negative-disclosure-inventory/1.0.0',
      ordinary_negative_disclosure_inventory_id: `ordinary-negative-disclosure-inventory:${hex('7')}`,
      candidate_source_audit_id: audit.candidate_source_audit_id,
      analysis_snapshot_id: request.analysis_snapshot_id, source_scope: source, claim,
      aggregate_state: aggregate, fact_state: 'ABSENT', eligibility_state: 'PROPOSED',
      examiner_origin: 'MACHINE' } : null;
  const body = { schema: 'storylines-ordinary-negative-disclosure-receipt/1.0.0',
    negative_disclosure_job_id: active.negative_disclosure_job_id, request, audit, inventory };
  return { ...paused(active), status: 'READY', outcome: {
    receipt: { receipt_id: contentId('ordinary-negative-disclosure-receipt', body), ...body } } };
}

test('supplementary queue is private, service-only and does not give service delete access', async t => {
  const { db } = await setup(t);
  const { rows } = await db.query(`select relrowsecurity,
    has_table_privilege('anon',oid,'select,insert,update,delete') as anonymous,
    has_table_privilege('authenticated',oid,'select,insert,update,delete') as authenticated,
    has_table_privilege('service_role',oid,'select,insert,update') as service,
    has_table_privilege('service_role',oid,'delete') as can_delete
    from pg_class where oid='public.storyline_negative_disclosure_jobs'::regclass`);
  assert.deepEqual(rows[0], { relrowsecurity: true, anonymous: false,
    authenticated: false, service: true, can_delete: false });
  const functions = await db.query(`select proname,prosecdef,proconfig,
    has_function_privilege('anon',oid,'execute') as anonymous,
    has_function_privilege('authenticated',oid,'execute') as authenticated
    from pg_proc where proname in ('storyline_negative_disclosure_state_valid',
      'storyline_negative_disclosure_job_guard','storyline_save_negative_disclosure_job')`);
  assert.equal(functions.rows.length, 3);
  assert.ok(functions.rows.every(row => !row.prosecdef && !row.anonymous
    && !row.authenticated && row.proconfig.includes('search_path=""')));
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`reset role; set role ${role}`);
    await assert.rejects(db.query('select * from public.storyline_negative_disclosure_jobs'), /permission denied/);
    await assert.rejects(db.query(`select public.storyline_save_negative_disclosure_job(null,null,null,null)`), /permission denied/);
  }
});

test('create, claim, pause and exact retries leave the primary READY job unchanged', async t => {
  const { db, queued } = await setup(t);
  const original = (await db.query('select to_jsonb(j) as value from public.storyline_analysis_jobs j')).rows[0].value;
  assert.deepEqual(await save(db, queued), queued);
  assert.deepEqual(await save(db, { ...queued, created_at: new Date().toISOString(),
    updated_at: new Date().toISOString() }), queued);
  const active = running(queued);
  assert.deepEqual(await save(db, active, 0), active);
  assert.deepEqual(await save(db, active, 0), active);
  const next = paused(active);
  assert.deepEqual(await save(db, next, 1, token), next);
  assert.deepEqual(await save(db, next, 1, token), next);
  assert.equal(await save(db, next, 1, otherToken), null);
  assert.equal(await save(db, next, 1, null), null);
  assert.deepEqual(await save(db, queued), next);
  assert.deepEqual((await db.query('select to_jsonb(j) as value from public.storyline_analysis_jobs j')).rows[0].value, original);
});

test('stale claims, wrong tokens and missing jobs cannot advance the queue', async t => {
  const { db, queued } = await setup(t);
  await save(db, queued);
  const active = running(queued);
  await save(db, active, 0);
  assert.equal(await save(db, running(queued, otherToken), 0), null);
  assert.equal(await save(db, paused(active), 1, otherToken), null);
  assert.equal(await save(db, paused(active), 0, token), null);
  assert.equal(await save(db, { ...paused(active),
    negative_disclosure_job_id: `ordinary-negative-disclosure-job:${hex('9')}` }, 1, token), null);
});

test('a queue request cannot substitute a different source, host, provider or snapshot', async t => {
  const { db, queued } = await setup(t);
  for (const [field, value] of [
    ['analysis_snapshot_id', `analysis-snapshot:${hex('9')}`],
    ['source_bundle_id', `local-source-bundle:${hex('9')}`],
    ['host_id', 'other-host'], ['provider_settings_digest', hex('9')]
  ]) {
    const changed = structuredClone(queued);
    changed.request[field] = value;
    changed.negative_disclosure_job_id = contentId('ordinary-negative-disclosure-job', changed.request);
    await assert.rejects(save(db, changed), /PARENT_BINDING_INVALID/);
  }
});

test('only a READY development result can have this examination queued', async t => {
  for (const options of [{ partition: 'EVALUATION' }, { ready: false }]) {
    const { db, queued } = await setup(t, options);
    await assert.rejects(save(db, queued), /PARENT_BINDING_INVALID/);
  }
});

test('saved scope and creation time are immutable and direct terminal jumps are refused', async t => {
  const { db, queued } = await setup(t);
  await save(db, queued);
  for (const mutate of [
    value => { value.request.background_examination_scope_id = `background-examination-scope:${hex('9')}`; },
    value => { value.created_at = '2026-09-01T00:00:00.000Z'; },
    value => { value.version = 3; }
  ]) {
    const changed = running(queued); mutate(changed);
    await assert.rejects(save(db, changed, 0), /TRANSITION_INVALID/);
  }
  const invalidTerminal = { ...paused(running(queued)), version: 2 };
  await assert.rejects(save(db, invalidTerminal, 0), /TRANSITION_INVALID/);
});

test('closed state grammar refuses untrusted fields, malformed leases and old audit profiles', async t => {
  const { db, queued } = await setup(t);
  for (const mutate of [
    value => { value.reviewer_id = 'smuggled'; },
    value => { delete value.outcome; },
    value => { value.version = null; },
    value => { value.request.audit_profile_identity.version = '2.3.0'; },
    value => { value.request.audit_profile_identity.extra = true; },
    value => { value.request.host_id = 123; },
    value => { value.request.provider_settings_digest = 1; }
  ]) {
    const changed = structuredClone(queued); mutate(changed);
    await assert.rejects(save(db, changed), /SAVE_INPUT_INVALID/);
  }
  await save(db, queued);
  const active = running(queued);
  active.claim.lease_expires_at = active.claim.claimed_at;
  await assert.rejects(save(db, active, 0), /SAVE_INPUT_INVALID/);
});

test('completed supplementary jobs cannot be overwritten or restarted', async t => {
  const { db, queued } = await setup(t);
  await save(db, queued);
  const active = running(queued); await save(db, active, 0);
  const failed = { ...paused(active), status: 'FAILED', outcome: { code: 'EXAMINATION_FAILED' } };
  await save(db, failed, 1, token);
  assert.equal(await save(db, failed, 1, otherToken), null);
  assert.equal(await save(db, failed, 1, null), null);
  await assert.rejects(save(db, running(failed), 2), /TRANSITION_INVALID/);
  assert.deepEqual(await save(db, failed, 1, token), failed);
});

test('READY receipt metadata binds the original request and keeps a negative inventory proposed', async t => {
  const { db, queued } = await setup(t);
  await save(db, queued);
  const active = running(queued); await save(db, active, 0);
  for (const mutate of [
    receipt => { receipt.request = { ...receipt.request, host_id: 'other-host' }; },
    receipt => { receipt.negative_disclosure_job_id = `ordinary-negative-disclosure-job:${hex('9')}`; },
    receipt => { receipt.audit.base_analysis_snapshot_id = `analysis-snapshot:${hex('9')}`; },
    receipt => { receipt.inventory.eligibility_state = 'AUTO_CHECKED'; },
    receipt => { receipt.inventory.examiner_origin = 'HUMAN'; },
    receipt => { receipt.inventory = null; },
    receipt => { receipt.reviewer_id = 'not-allowed'; }
  ]) {
    const changed = structuredClone(readyMetadata(active)); mutate(changed.outcome.receipt);
    await assert.rejects(save(db, changed, 1, token), /SAVE_INPUT_INVALID/);
  }
  const ready = readyMetadata(active);
  assert.deepEqual(await save(db, ready, 1, token), ready);
  assert.equal(await save(db, ready, 1, otherToken), null);
});

test('completed non-negative examinations can be saved without claiming absence', async t => {
  const { db, queued } = await setup(t);
  for (const [index, aggregate] of ['DISCLOSED', 'AMBIGUOUS', 'FAILED'].entries()) {
    const selected = structuredClone(queued);
    selected.request.background_examination_scope_id = `background-examination-scope:${hex(String(index + 6))}`;
    selected.negative_disclosure_job_id = contentId('ordinary-negative-disclosure-job', selected.request);
    await save(db, selected);
    const active = running(selected); await save(db, active, 0);
    const ready = readyMetadata(active, aggregate);
    assert.equal(ready.outcome.receipt.inventory, null);
    const falseAbsence = structuredClone(ready);
    falseAbsence.outcome.receipt.inventory = readyMetadata(active).outcome.receipt.inventory;
    await assert.rejects(save(db, falseAbsence, 1, token), /SAVE_INPUT_INVALID/);
    assert.deepEqual(await save(db, ready, 1, token), ready);
  }
});

test('a paused examination gets a fresh claim but an active claim cannot renew itself', async t => {
  const { db, queued } = await setup(t);
  await save(db, queued);
  const active = running(queued); await save(db, active, 0);
  await assert.rejects(save(db, running(active), 1, token), /TRANSITION_INVALID/);
  const pause = paused(active); await save(db, pause, 1, token);
  const next = running(pause, otherToken);
  assert.deepEqual(await save(db, next, pause.version), next);
  assert.equal(await save(db, paused(next), next.version, token), null);
});

test('an expired worker claim cannot publish or requeue and only its exact token can record recovery', async t => {
  const { db, queued } = await setup(t);
  await save(db, queued);
  const active = running(queued); await save(db, active, 0);
  const expired = structuredClone(active);
  expired.claim.claimed_at = new Date(Date.now() - 700000).toISOString();
  expired.claim.lease_expires_at = new Date(Date.parse(expired.claim.claimed_at) + 660000).toISOString();
  await db.exec('reset role; alter table public.storyline_negative_disclosure_jobs disable trigger storyline_negative_disclosure_job_guard');
  await db.query('update public.storyline_negative_disclosure_jobs set state=$1::jsonb where negative_disclosure_job_id=$2',
    [JSON.stringify(expired), queued.negative_disclosure_job_id]);
  await db.exec('alter table public.storyline_negative_disclosure_jobs enable trigger storyline_negative_disclosure_job_guard; set role service_role');
  assert.equal(await save(db, paused(expired), 1, token), null);
  const recovery = { ...paused(expired), status: 'RECOVERY_REQUIRED', outcome: { code: 'LEASE_EXPIRED' } };
  assert.equal(await save(db, recovery, 1, otherToken), null);
  assert.deepEqual(await save(db, recovery, 1, token), recovery);
  await assert.rejects(save(db, running(recovery), 2), /TRANSITION_INVALID/);
});

test('retry migration preserves a failed row and saves one idempotent linked child', async t => {
  const { db, queued } = await setup(t, { retry: true });
  await save(db, queued);
  const active = running(queued); await save(db, active, 0);
  const predecessor = failed(active); await save(db, predecessor, 1, token);
  const retry = createOrdinaryNegativeDisclosureRetryJob({ predecessor,
    clock: () => new Date(Date.parse(predecessor.updated_at) + 1).toISOString() });

  assert.deepEqual(await save(db, retry), retry);
  assert.deepEqual(await save(db, retry), retry);
  const retryRunning = running(retry, otherToken); await save(db, retryRunning, 0);
  const readyRetry = readyMetadata(retryRunning);
  for (const mutate of [
    receipt => { receipt.request.retry_of_negative_disclosure_job_id
      = `ordinary-negative-disclosure-job:${hex('8')}`; },
    receipt => { delete receipt.request.retry_of_negative_disclosure_job_id; }
  ]) {
    const invalid = structuredClone(readyRetry); mutate(invalid.outcome.receipt);
    await assert.rejects(save(db, invalid, 1, otherToken), /SAVE_INPUT_INVALID/);
  }
  assert.deepEqual(await save(db, readyRetry, 1, otherToken), readyRetry);
  const rows = (await db.query(`select state from public.storyline_negative_disclosure_jobs
    order by negative_disclosure_job_id`)).rows.map(row => row.state);
  assert.equal(rows.length, 2);
  assert.equal(rows.find(row => row.negative_disclosure_job_id
    === predecessor.negative_disclosure_job_id).status, 'FAILED');
  const forgedIdentity = { ...structuredClone(retry),
    negative_disclosure_job_id: `ordinary-negative-disclosure-job:${hex('9')}` };
  await assert.rejects(save(db, forgedIdentity), /duplicate key|unique constraint/i);
});

test('retry migration refuses every non-failed state and fabricated or altered links', async t => {
  const { db, queued } = await setup(t, { retry: true });
  for (const [index, status] of ['QUEUED', 'RUNNING', 'PAUSED', 'READY',
    'RECOVERY_REQUIRED'].entries()) {
    const initial = structuredClone(queued);
    initial.request.background_examination_scope_id
      = `background-examination-scope:${String(index + 3).repeat(64)}`;
    initial.negative_disclosure_job_id = contentId('ordinary-negative-disclosure-job', initial.request);
    await save(db, initial);
    let predecessor = initial;
    if (status !== 'QUEUED') {
      const active = running(initial); await save(db, active, 0); predecessor = active;
      if (status === 'PAUSED') {
        predecessor = paused(active); await save(db, predecessor, 1, token);
      } else if (status === 'READY') {
        predecessor = readyMetadata(active); await save(db, predecessor, 1, token);
      } else if (status === 'RECOVERY_REQUIRED') {
        predecessor = { ...paused(active), status, outcome: {
          code: 'ORDINARY_NEGATIVE_DISCLOSURE_PROVIDER_STATE_UNCERTAIN' } };
        await save(db, predecessor, 1, token);
      }
    }
    await assert.rejects(save(db, retryState(predecessor)), /RETRY_PREDECESSOR_INVALID/);
  }

  const separate = structuredClone(queued);
  separate.request.background_examination_scope_id = `background-examination-scope:${hex('a')}`;
  separate.negative_disclosure_job_id = contentId('ordinary-negative-disclosure-job', separate.request);
  await save(db, separate);
  const active = running(separate); await save(db, active, 0);
  const predecessor = failed(active); await save(db, predecessor, 1, token);
  for (const change of [
    { request: { retry_of_negative_disclosure_job_id:
      `ordinary-negative-disclosure-job:${hex('f')}` } },
    { request: { background_examination_scope_id:
      `background-examination-scope:${hex('b')}` } },
    { created_at: new Date(Date.parse(predecessor.updated_at) - 1).toISOString() },
    { request: { ordinary_analysis_job_id: `ordinary-analysis-job:${hex('c')}` } }
  ]) await assert.rejects(save(db, retryState(predecessor, change)),
    /RETRY_PREDECESSOR_INVALID|PARENT_BINDING_INVALID/);
  const extra = retryState(predecessor);
  extra.request.extra = true;
  extra.negative_disclosure_job_id = contentId('ordinary-negative-disclosure-job', extra.request);
  await assert.rejects(save(db, extra), /SAVE_INPUT_INVALID/);
  for (const mutate of [
    value => { delete value.schema; },
    value => { value.schema = null; },
    value => { value.request.retry_of_negative_disclosure_job_id = null; }
  ]) {
    const invalid = retryState(predecessor); mutate(invalid);
    await assert.rejects(save(db, invalid), /SAVE_INPUT_INVALID/);
  }
});

test('a failed retry can produce one immediate child with the original source bindings', async t => {
  const { db, queued } = await setup(t, { retry: true });
  await save(db, queued);
  const firstRunning = running(queued); await save(db, firstRunning, 0);
  const firstFailed = failed(firstRunning); await save(db, firstFailed, 1, token);
  const firstRetry = createOrdinaryNegativeDisclosureRetryJob({ predecessor: firstFailed,
    clock: () => new Date(Date.parse(firstFailed.updated_at) + 1).toISOString() });
  await save(db, firstRetry);
  const retryRunning = running(firstRetry, otherToken); await save(db, retryRunning, 0);
  const retryFailed = failed(retryRunning); await save(db, retryFailed, 1, otherToken);
  const secondRetry = createOrdinaryNegativeDisclosureRetryJob({ predecessor: retryFailed,
    clock: () => new Date(Date.parse(retryFailed.updated_at) + 1).toISOString() });
  assert.deepEqual(await save(db, secondRetry), secondRetry);
  assert.equal(secondRetry.request.retry_of_negative_disclosure_job_id,
    retryFailed.negative_disclosure_job_id);
  assert.equal(secondRetry.request.source_bundle_id, queued.request.source_bundle_id);
  assert.equal((await db.query('select count(*)::int as count from public.storyline_negative_disclosure_jobs')).rows[0].count, 3);
});

test('retry rollback refuses linked rows and restores the original v1 validator when unused', async t => {
  const populated = await setup(t, { retry: true });
  await save(populated.db, populated.queued);
  const active = running(populated.queued); await save(populated.db, active, 0);
  const predecessor = failed(active); await save(populated.db, predecessor, 1, token);
  await save(populated.db, retryState(predecessor));
  await populated.db.exec('reset role');
  const down = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations',
    retryMigrationName.replace('.sql', '_down')), 'utf8');
  await assert.rejects(populated.db.exec(down), /RETRY_ROLLBACK_REFUSED_NONEMPTY/);
  await populated.db.exec('rollback');

  const unused = await setup(t, { retry: true });
  await unused.db.exec('reset role');
  await unused.db.exec(down);
  const functions = (await unused.db.query(`select proname from pg_proc where proname like
    'storyline_negative_disclosure_state%valid' order by proname`)).rows;
  assert.deepEqual(functions, [{ proname: 'storyline_negative_disclosure_state_valid' }]);
  await unused.db.exec('set role service_role');
  assert.deepEqual(await save(unused.db, unused.queued), unused.queued);
});

test('rollback removes an unused supplementary queue and leaves the primary table intact', async t => {
  const { db } = await setup(t);
  const before = (await db.query('select to_jsonb(j) as value from public.storyline_analysis_jobs j')).rows;
  await db.exec('reset role');
  await db.exec(fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations',
    migrationName.replace('.sql', '_down')), 'utf8'));
  assert.equal((await db.query("select to_regclass('public.storyline_negative_disclosure_jobs') as value")).rows[0].value, null);
  assert.deepEqual((await db.query('select to_jsonb(j) as value from public.storyline_analysis_jobs j')).rows, before);
});

test('rollback refuses to delete any saved examination and preserves its row', async t => {
  const { db, queued } = await setup(t);
  await save(db, queued);
  await db.exec('reset role');
  await assert.rejects(db.exec(fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations',
    migrationName.replace('.sql', '_down')), 'utf8')), /ROLLBACK_REFUSED_NONEMPTY/);
  await db.exec('rollback');
  assert.deepEqual((await db.query('select state from public.storyline_negative_disclosure_jobs')).rows[0].state, queued);
});

test('real job and store preserve SQL ownership across a lost committed response', async t => {
  const { db, queued: metadata } = await setup(t);
  const initial = createOrdinaryNegativeDisclosureJob({ request: {
    ...metadata.request, audit_profile_identity: EXPECTED_AUDIT_PROFILE_IDENTITY
  } });
  const original = (await db.query('select to_jsonb(j) as value from public.storyline_analysis_jobs j')).rows;
  const calls = [];
  let loseNextResponse = false;
  const store = createSupabaseOrdinaryNegativeDisclosureJobStore({ client: {
    from() { throw new Error('Unexpected table query'); },
    async rpc(name, args) {
      assert.equal(name, 'storyline_save_negative_disclosure_job');
      calls.push(structuredClone(args));
      const value = await save(db, args.p_next_state, args.p_expected_version, args.p_claim_token);
      if (loseNextResponse) {
        loseNextResponse = false;
        throw new Error('Simulated lost response after commit');
      }
      return { data: value, error: null };
    }
  } });
  assert.deepEqual(await store.create(initial), initial);
  const now = new Date().toISOString();
  const active = transitionOrdinaryNegativeDisclosureJob({ job: initial,
    status: 'RUNNING', claim: running(initial).claim, clock: () => now });
  assert.deepEqual(await store.compareAndSwap({ jobId: initial.negative_disclosure_job_id,
    expectedVersion: 0, nextState: active }), active);
  const next = transitionOrdinaryNegativeDisclosureJob({ job: active, status: 'PAUSED',
    outcome: { audit_run_id: `candidate-source-audit-run:${hex('5')}` } });
  loseNextResponse = true;
  assert.deepEqual(await store.compareAndSwap({ jobId: initial.negative_disclosure_job_id,
    expectedVersion: active.version, nextState: next, claimToken: token }), next);
  assert.deepEqual(calls.at(-1), calls.at(-2));
  assert.equal(await store.compareAndSwap({ jobId: initial.negative_disclosure_job_id,
    expectedVersion: active.version, nextState: next, claimToken: otherToken }), null);
  assert.deepEqual(await store.create(initial), next);
  assert.deepEqual((await db.query('select state from public.storyline_negative_disclosure_jobs')).rows,
    [{ state: next }]);
  assert.deepEqual((await db.query('select to_jsonb(j) as value from public.storyline_analysis_jobs j')).rows,
    original);
});
