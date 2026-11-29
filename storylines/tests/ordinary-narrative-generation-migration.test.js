'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { createOrdinaryNarrativeGenerationJob, transitionOrdinaryNarrativeGenerationJob }
  = require('../lib/storylines/ordinary-narrative-generation-job');

const migration = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations',
  '20260913063206_ordinary_narrative_generation_jobs.sql'), 'utf8');
const rollback = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations',
  '20260913063206_ordinary_narrative_generation_jobs_down'), 'utf8');
const migrations = ['20260906071647_ordinary_analysis_jobs.sql',
  '20260906103108_shared_source_registry.sql',
  '20260906111207_ordinary_source_intakes.sql',
  '20260906153142_bind_ordinary_analysis_assessment_partition.sql',
  '20260913063206_ordinary_narrative_generation_jobs.sql'];
const id = (prefix, digit) => `${prefix}:${digit.repeat(64)}`;
const claimToken = '11111111-1111-4111-8111-111111111111';
const otherToken = '22222222-2222-4222-8222-222222222222';
const binding = { host_id: 'local', source_bundle_id: id('local-source-bundle', '1'),
  extraction_profile_identity: { profile_id: 'phase2-process', version: '2.1.0',
    contract_version: 'storylines-process-extraction/2.0.0', digest: '2'.repeat(64) },
  source_audit_profile_identity: { profile_id: 'storylines-candidate-source-audit',
    version: '2.1.0', contract_version: 'storylines-candidate-source-audit/2.1.0',
    digest: '3'.repeat(64) }, runner_version: 'storylines-local-analysis-runner/1.0.0',
  provider_settings_digest: '4'.repeat(64), assessment_partition: 'DEVELOPMENT' };

async function setup(t, directory) {
  const db = directory ? new PGlite(directory) : new PGlite();
  if (!directory) t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  for (const name of migrations) await db.exec(fs.readFileSync(path.join(__dirname, '..',
    'supabase', 'migrations', name), 'utf8'));
  const parentCreatedAt = new Date(Date.now() - 120000).toISOString();
  const parent = structuredClone(createOrdinaryAnalysisJob({ request: { selection_key: 'narrative-fixture',
    request_nonce: claimToken }, catalogue: { resolve: () => binding },
  clock: () => parentCreatedAt }));
  parent.status = 'READY'; parent.version = 2;
  parent.outcome = { analysis_run_id: id('analysis-run', '5'),
    analysis_snapshot_id: id('analysis-snapshot', '6'),
    candidate_source_audit_id: id('candidate-source-audit', '7'),
    completed_source_units: 2, total_source_units: 2 };
  await db.query(`insert into public.storyline_analysis_jobs
    (ordinary_analysis_job_id,schema_version,selection_key,request_nonce,host_id,request,
      status,version,created_at,updated_at,claim,outcome)
    values($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,null,$11::jsonb)`,
  [parent.ordinary_analysis_job_id, parent.schema, parent.request.public.selection_key,
    parent.request.public.request_nonce, binding.host_id, JSON.stringify(parent.request),
    parent.status, parent.version, parent.created_at, parent.updated_at,
    JSON.stringify(parent.outcome)]);
  const queued = createOrdinaryNarrativeGenerationJob({
    clock: () => new Date(Date.now() - 60000).toISOString(), request: {
      ordinary_analysis_job_id: parent.ordinary_analysis_job_id,
      analysis_snapshot_id: parent.outcome.analysis_snapshot_id,
      source_bundle_id: binding.source_bundle_id,
      ordinary_result_receipt_id: id('ordinary-analysis-result-package-receipt', '8'),
      storyline_release_id: id('storyline-release', '9'),
      reviewed_snapshot_id: id('reviewed-snapshot', 'a'),
      narrative_input_id: id('narrative-input', 'b'), expected_narrative_head_id: null,
      operation_id: otherToken, host_id: binding.host_id,
      provider_settings_digest: binding.provider_settings_digest } });
  await db.exec('set role service_role');
  return { db, queued };
}

async function save(db, state, version = null, token = null) {
  return (await db.query(`select public.storyline_save_narrative_generation_job(
    $1::text,$2::bigint,$3::jsonb,$4::text) as value`,
  [state.narrative_generation_job_id, version, JSON.stringify(state), token])).rows[0].value;
}

test('narrative queue is private, typed and binds an exact READY development parent', () => {
  assert.match(migration, /enable row level security/);
  assert.match(migration, /revoke all on table public\.storyline_narrative_generation_jobs from public, anon, authenticated/);
  assert.match(migration, /grant select, insert, update on table public\.storyline_narrative_generation_jobs to service_role/);
  assert.match(migration, /parent\.status <> 'READY'/);
  assert.match(migration, /assessment_partition.*'DEVELOPMENT'/s);
  for (const field of ['analysis_snapshot_id', 'source_bundle_id', 'provider_settings_digest',
    'storyline_release_id', 'reviewed_snapshot_id', 'narrative_input_id',
    'expected_narrative_head_id', 'operation_id']) assert.match(migration, new RegExp(field));
  assert.doesNotMatch(migration, /security definer/i);
});

test('narrative CAS checks the prior claim and rollback refuses retained jobs', () => {
  assert.match(migration, /saved\.last_transition_claim_token is distinct from p_claim_token/);
  assert.match(migration, /p_claim_token is distinct from saved\.state #>> '\{claim,claim_token\}'/);
  assert.match(migration, /new\.narrative_generation_job_id is distinct from old\.narrative_generation_job_id/);
  assert.match(migration, /new\.last_transition_claim_token is not null/);
  assert.match(migration, /p_claim_token is not null or p_next_state ->> 'status' <> 'QUEUED'/);
  assert.match(rollback, /if exists\(select 1 from public\.storyline_narrative_generation_jobs limit 1\)/);
  assert.match(rollback, /NARRATIVE_GENERATION_ROLLBACK_NONEMPTY/);
});

test('narrative migration persists exact owned transitions and enforces private access', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'narrative-migration-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let { db, queued } = await setup(t, directory);
  const access = (await db.query(`select relrowsecurity,
    has_table_privilege('anon',oid,'select,insert,update,delete') as anonymous,
    has_table_privilege('authenticated',oid,'select,insert,update,delete') as authenticated,
    has_table_privilege('service_role',oid,'select,insert,update') as service,
    has_table_privilege('service_role',oid,'delete') as can_delete
    from pg_class where oid='public.storyline_narrative_generation_jobs'::regclass`)).rows[0];
  assert.deepEqual(access, { relrowsecurity: true, anonymous: false,
    authenticated: false, service: true, can_delete: false });
  const functions = await db.query(`select proname,prosecdef,proconfig,
    has_function_privilege('anon',oid,'execute') as anonymous,
    has_function_privilege('authenticated',oid,'execute') as authenticated,
    has_function_privilege('service_role',oid,'execute') as service
    from pg_proc where proname in ('storyline_narrative_generation_state_valid',
      'storyline_narrative_generation_job_guard',
      'storyline_save_narrative_generation_job',
      'storyline_list_claimable_narrative_generation_jobs') order by proname`);
  assert.equal(functions.rows.length, 4);
  assert.ok(functions.rows.every(row => !row.prosecdef && !row.anonymous
    && !row.authenticated && row.proconfig.includes('search_path=""')));
  assert.equal(functions.rows.filter(row => row.proname !==
    'storyline_narrative_generation_job_guard').every(row => row.service), true);
  for (const mutate of [
    state => { state.schema = null; },
    state => { state.request.host_id = null; },
    state => { state.request.operation_id = null; }
  ]) {
    const invalid = structuredClone(queued); mutate(invalid);
    const valid = (await db.query(`select public.storyline_narrative_generation_state_valid(
      $1::jsonb) as value`, [JSON.stringify(invalid)])).rows[0].value;
    assert.equal(valid, false);
    await assert.rejects(save(db, invalid), /NARRATIVE_GENERATION_SAVE_INPUT_INVALID/);
  }
  assert.deepEqual(await save(db, queued), queued);
  const claimedAt = new Date().toISOString();
  const running = transitionOrdinaryNarrativeGenerationJob({ job: queued, status: 'RUNNING',
    claim: { claim_token: claimToken, worker_id: 'worker', host_id: 'local',
      provider_timeout_ms: 600000, claimed_at: claimedAt,
      lease_expires_at: new Date(Date.parse(claimedAt) + 660000).toISOString() },
    clock: () => claimedAt });
  assert.deepEqual(await save(db, running, 0), running);
  assert.equal(await save(db, running, 0, otherToken), null);
  const ready = transitionOrdinaryNarrativeGenerationJob({ job: running, status: 'READY',
    outcome: { narrative_revision_id: id('narrative-revision', 'c'),
      narrative_model_run_id: id('narrative-model-run', 'd'),
      narrative_input_id: queued.request.narrative_input_id }, clock: () => claimedAt });
  assert.deepEqual(await save(db, ready, 1, claimToken), ready);
  assert.deepEqual(await save(db, ready, 1, claimToken), ready);
  assert.equal(await save(db, ready, 1, otherToken), null);
  assert.equal(await save(db, ready, 1, null), null);
  await db.close();
  db = new PGlite(directory); await db.waitReady;
  t.after(() => db.close());
  const persisted = (await db.query(`select state from public.storyline_narrative_generation_jobs
    where narrative_generation_job_id=$1`, [queued.narrative_generation_job_id])).rows[0].state;
  assert.deepEqual(persisted, ready);
});

test('rollback preserves a nonempty queue and succeeds only after exact removal', async t => {
  const { db, queued } = await setup(t);
  await save(db, queued);
  await db.exec('reset role');
  await assert.rejects(db.exec(rollback), /NARRATIVE_GENERATION_ROLLBACK_NONEMPTY/);
  await db.exec('rollback');
  assert.equal((await db.query('select count(*)::int as count from public.storyline_narrative_generation_jobs')).rows[0].count, 1);
  await db.query('delete from public.storyline_narrative_generation_jobs');
  await db.exec(rollback);
  const table = await db.query(`select to_regclass('public.storyline_narrative_generation_jobs') as value`);
  assert.equal(table.rows[0].value, null);
});

test('only the exact expired owner can replace a claim for zero-call recovery', async t => {
  const { db, queued } = await setup(t);
  await save(db, queued);
  const now = new Date().toISOString();
  const active = transitionOrdinaryNarrativeGenerationJob({ job: queued, status: 'RUNNING',
    claim: { claim_token: claimToken, worker_id: 'worker', host_id: 'local',
      provider_timeout_ms: 600000, claimed_at: now,
      lease_expires_at: new Date(Date.parse(now) + 660000).toISOString() }, clock: () => now });
  await save(db, active, 0);
  const premature = transitionOrdinaryNarrativeGenerationJob({ job: active, status: 'RUNNING',
    claim: { ...active.claim, claim_token: otherToken }, clock: () => now });
  assert.equal(await save(db, premature, 1, claimToken), null);
  const expired = structuredClone(active);
  expired.claim.claimed_at = new Date(Date.now() - 700000).toISOString();
  expired.claim.lease_expires_at = new Date(
    Date.parse(expired.claim.claimed_at) + 660000).toISOString();
  await db.exec('reset role; alter table public.storyline_narrative_generation_jobs disable trigger storyline_narrative_generation_job_guard');
  await db.query(`update public.storyline_narrative_generation_jobs set state=$1::jsonb
    where narrative_generation_job_id=$2`,
  [JSON.stringify(expired), queued.narrative_generation_job_id]);
  await db.exec('alter table public.storyline_narrative_generation_jobs enable trigger storyline_narrative_generation_job_guard; set role service_role');
  const reclaimedAt = new Date().toISOString();
  const reclaimed = transitionOrdinaryNarrativeGenerationJob({ job: expired, status: 'RUNNING',
    claim: { claim_token: otherToken, worker_id: 'worker', host_id: 'local',
      provider_timeout_ms: 600000, claimed_at: reclaimedAt,
      lease_expires_at: new Date(Date.parse(reclaimedAt) + 660000).toISOString() },
    clock: () => reclaimedAt });
  assert.equal(await save(db, reclaimed, 1, otherToken), null);
  assert.deepEqual(await save(db, reclaimed, 1, claimToken), reclaimed);
  assert.deepEqual(await save(db, reclaimed, 1, claimToken), reclaimed);
  const ready = transitionOrdinaryNarrativeGenerationJob({ job: reclaimed, status: 'READY',
    outcome: { narrative_revision_id: id('narrative-revision', 'c'),
      narrative_model_run_id: id('narrative-model-run', 'd'),
      narrative_input_id: queued.request.narrative_input_id }, clock: () => reclaimedAt });
  assert.equal(await save(db, ready, 2, claimToken), null);
  assert.deepEqual(await save(db, ready, 2, otherToken), ready);
});
