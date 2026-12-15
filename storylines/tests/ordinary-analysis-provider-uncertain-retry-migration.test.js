'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');

const migrations = ['20260906071647_ordinary_analysis_jobs.sql',
  '20260906103108_shared_source_registry.sql',
  '20260906111207_ordinary_source_intakes.sql',
  '20260906153142_bind_ordinary_analysis_assessment_partition.sql',
  '20260908000008_ordinary_analysis_audit_retry_claim.sql',
  '20260908074939_ordinary_analysis_provider_uncertain_audit_retry.sql'];
const migrationDirectory = path.join(__dirname, '..', 'supabase', 'migrations');
const downPath = path.join(migrationDirectory,
  '20260908074939_ordinary_analysis_provider_uncertain_audit_retry_down');
const binding = { host_id: 'test-host',
  source_bundle_id: `local-source-bundle:${'a'.repeat(64)}`,
  extraction_profile_identity: { profile_id: 'phase2-process', version: '2.1.0',
    contract_version: 'storylines-process-extraction/2.1.0', digest: 'b'.repeat(64) },
  source_audit_profile_identity: { profile_id: 'candidate-source-audit', version: '2.1.0',
    contract_version: 'storylines-candidate-source-audit/2.1.0', digest: 'c'.repeat(64) },
  runner_version: 'storylines-local-analysis-runner/1.0.0',
  provider_settings_digest: 'd'.repeat(64), assessment_partition: 'DEVELOPMENT' };

function queued(nonce = '11111111-1111-4111-8111-111111111111') {
  return createOrdinaryAnalysisJob({ request: { selection_key: 'audit-retry-development',
    request_nonce: nonce }, catalogue: { resolve: () => structuredClone(binding) },
  clock: () => '2026-09-07T12:00:00.000Z' });
}

function legacyQueued() {
  const legacyBinding = structuredClone(binding);
  delete legacyBinding.assessment_partition;
  return createOrdinaryAnalysisJob({ request: { selection_key: 'legacy-audit-retry',
    request_nonce: '22222222-2222-4222-8222-222222222222' },
  catalogue: { resolve: () => legacyBinding }, clock: () => '2026-09-07T12:00:00.000Z' });
}

async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  for (const name of migrations) {
    await db.exec(fs.readFileSync(path.join(migrationDirectory, name), 'utf8'));
  }
  return db;
}

test('new recovery function does not alter the old function or job data, including rollback', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  for (const name of migrations.slice(0, -1)) {
    await db.exec(fs.readFileSync(path.join(migrationDirectory, name), 'utf8'));
  }
  const oldDefinition = async () => (await db.query(`select pg_get_functiondef(
    'public.storyline_claim_analysis_job_audit_retry(text,bigint,jsonb,jsonb)'::regprocedure) value`)).rows[0].value;
  const old = await oldDefinition();
  const job = queued();
  await makeRecoverable(db, job);
  const before = await savedRow(db, job.ordinary_analysis_job_id);
  await db.exec(fs.readFileSync(path.join(migrationDirectory, migrations.at(-1)), 'utf8'));
  assert.equal(await oldDefinition(), old);
  assert.deepEqual(await savedRow(db, job.ordinary_analysis_job_id), before);
  await db.exec(fs.readFileSync(downPath, 'utf8'));
  assert.equal(await oldDefinition(), old);
  assert.deepEqual(await savedRow(db, job.ordinary_analysis_job_id), before);
});

test('old and new recovery functions refuse each other’s outcome without writes', async t => {
  const db = await setup(t);
  const job = queued();
  const request = await makeRecoverable(db, job);
  const intent = claim(await databaseNow(db));
  const before = await savedRow(db, job.ordinary_analysis_job_id);
  await assert.rejects(db.query(`select public.storyline_claim_analysis_job_audit_retry(
    $1,30,$2::jsonb,$3::jsonb)`, [job.ordinary_analysis_job_id,
    JSON.stringify(request), JSON.stringify(intent)]), /AUDIT_RETRY_CLAIM_STATE_INVALID/);
  assert.deepEqual(await savedRow(db, job.ordinary_analysis_job_id), before);
  for (const outcome of [{ code: 'ORDINARY_ANALYSIS_LEASE_EXPIRED' }]) {
    await db.query('update public.storyline_analysis_jobs set outcome=$2::jsonb where ordinary_analysis_job_id=$1',
      [job.ordinary_analysis_job_id, JSON.stringify(outcome)]);
    const unchanged = await savedRow(db, job.ordinary_analysis_job_id);
    await assert.rejects(claimAuditRetry(db, job.ordinary_analysis_job_id, 30, request,
      claim(await databaseNow(db))), /AUDIT_RETRY_CLAIM_STATE_INVALID/);
    assert.deepEqual(await savedRow(db, job.ordinary_analysis_job_id), unchanged);
  }
  const unchanged = await savedRow(db, job.ordinary_analysis_job_id);
  await assert.rejects(db.query(
    'update public.storyline_analysis_jobs set outcome=$2::jsonb where ordinary_analysis_job_id=$1',
    [job.ordinary_analysis_job_id, JSON.stringify({
      code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN', extra: true })]),
  /storyline_analysis_jobs_state_check/);
  assert.deepEqual(await savedRow(db, job.ordinary_analysis_job_id), unchanged);
});

async function ensure(db, job) {
  return (await db.query('select public.storyline_ensure_analysis_job($1::jsonb) value',
    [JSON.stringify(job)])).rows[0].value;
}

async function makeRecoverable(db, job, version = 30) {
  await ensure(db, job);
  await db.query(`update public.storyline_analysis_jobs
    set status='RECOVERY_REQUIRED',version=$2,claim=null,
      outcome='{"code":"ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN"}'::jsonb,
      updated_at=clock_timestamp() where ordinary_analysis_job_id=$1`,
  [job.ordinary_analysis_job_id, version]);
  return (await db.query(`select request from public.storyline_analysis_jobs
    where ordinary_analysis_job_id=$1`, [job.ordinary_analysis_job_id])).rows[0].request;
}

async function databaseNow(db) {
  return new Date((await db.query("select date_trunc('milliseconds',clock_timestamp()) value"))
    .rows[0].value);
}

function claim(now, overrides = {}) {
  return { claim_token: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    worker_id: 'audit-recovery-worker', host_id: binding.host_id,
    provider_timeout_ms: 600_000, claimed_at: now.toISOString(),
    lease_expires_at: new Date(now.getTime() + 660_000).toISOString(), ...overrides };
}

async function claimAuditRetry(db, jobId, version, request, value) {
  return (await db.query(`select public.storyline_claim_analysis_job_provider_uncertain_audit_retry(
    $1,$2,$3::jsonb,$4::jsonb) value`, [jobId, version, JSON.stringify(request),
    JSON.stringify(value)])).rows[0].value;
}

async function savedRow(db, jobId) {
  return (await db.query(`select status,version,request,claim,outcome
    from public.storyline_analysis_jobs where ordinary_analysis_job_id=$1`, [jobId])).rows[0];
}

test('provider-uncertain audit retry claim is exact, idempotent and service-role only', async t => {
  const db = await setup(t);
  const job = queued();
  const request = await makeRecoverable(db, job);
  const now = await databaseNow(db);
  const intent = claim(now);
  await db.exec('set role service_role');
  const first = await claimAuditRetry(db, job.ordinary_analysis_job_id, 30, request, intent);
  assert.equal(first.status, 'RUNNING');
  assert.equal(first.version, 31);
  assert.deepEqual(first.request, request);
  assert.deepEqual(first.claim, intent);
  assert.equal(first.outcome, null);
  assert.deepEqual(await claimAuditRetry(db, job.ordinary_analysis_job_id, 30, request, intent), first);
  assert.deepEqual(await savedRow(db, job.ordinary_analysis_job_id), {
    status: 'RUNNING', version: 31, request, claim: intent, outcome: null });

  const security = (await db.query(`select prosecdef,proconfig,
    has_function_privilege('anon',oid,'execute') anon,
    has_function_privilege('authenticated',oid,'execute') authenticated,
    has_function_privilege('service_role',oid,'execute') service
    from pg_proc where oid=
      'public.storyline_claim_analysis_job_provider_uncertain_audit_retry(text,bigint,jsonb,jsonb)'::regprocedure`))
    .rows[0];
  assert.deepEqual(security, { prosecdef: false, proconfig: ['search_path=""'],
    anon: false, authenticated: false, service: true });
  const differentToken = { ...intent,
    claim_token: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' };
  await assert.rejects(claimAuditRetry(db, job.ordinary_analysis_job_id, 30,
    request, differentToken), /AUDIT_RETRY_CLAIM_STATE_INVALID/);
  assert.deepEqual(await savedRow(db, job.ordinary_analysis_job_id), {
    status: 'RUNNING', version: 31, request, claim: intent, outcome: null });
  await db.exec('reset role; set role anon');
  await assert.rejects(claimAuditRetry(db, job.ordinary_analysis_job_id, 30, request, intent),
    /permission denied/);
  await db.exec('reset role; set role authenticated');
  await assert.rejects(claimAuditRetry(db, job.ordinary_analysis_job_id, 30, request, intent),
    /permission denied/);
});

test('exact lost-reply readback remains available after the claim freshness window', async t => {
  const db = await setup(t);
  const job = queued();
  const request = await makeRecoverable(db, job);
  const now = await databaseNow(db);
  const oldClaim = claim(new Date(now.getTime() - 1_200_000));
  await db.query(`update public.storyline_analysis_jobs
    set status='RUNNING',version=31,claim=$2::jsonb,outcome=null,
      updated_at=($2::jsonb ->> 'claimed_at')::timestamptz
    where ordinary_analysis_job_id=$1`,
  [job.ordinary_analysis_job_id, JSON.stringify(oldClaim)]);
  await db.exec('set role service_role');
  const recovered = await claimAuditRetry(db, job.ordinary_analysis_job_id, 30,
    request, oldClaim);
  assert.equal(recovered.status, 'RUNNING');
  assert.equal(recovered.version, 31);
  assert.deepEqual(recovered.claim, oldClaim);
});

test('provider-uncertain audit retry preserves an earlier request and public job schema', async t => {
  const db = await setup(t);
  const job = legacyQueued();
  const request = await makeRecoverable(db, job);
  const intent = claim(await databaseNow(db));
  await db.exec('set role service_role');
  const result = await claimAuditRetry(db, job.ordinary_analysis_job_id, 30, request, intent);
  assert.equal(result.schema, 'storylines-ordinary-analysis-job/1.0.0');
  assert.equal(result.request.schema, 'storylines-ordinary-analysis-job-request/1.0.0');
  assert.deepEqual(result.request, job.request);
});

test('provider-uncertain audit retry claim refuses every wrong binding without changing a row', async t => {
  const mutations = [
    { label: 'unknown job', mutate: () => ({
      jobId: `ordinary-analysis-job:${'f'.repeat(64)}` }) },
    { label: 'stale version', mutate: () => ({ version: 29 }) },
    { label: 'request drift', mutate: ({ request }) => ({ request: {
      ...request, binding: { ...request.binding, provider_settings_digest: 'e'.repeat(64) } } }) },
    { label: 'host drift', mutate: ({ intent }) => ({ intent: { ...intent, host_id: 'other-host' } }) },
    { label: 'wrong timeout', mutate: ({ intent }) => ({ intent: {
      ...intent, provider_timeout_ms: 300_000 } }) },
    { label: 'string timeout', mutate: ({ intent }) => ({ intent: {
      ...intent, provider_timeout_ms: '600000' } }) },
    { label: 'null claim', mutate: () => ({ intent: null }) },
    { label: 'missing host', mutate: ({ intent }) => {
      const { host_id, ...remaining } = intent;
      return { intent: remaining };
    } },
    { label: 'null request', mutate: () => ({ request: null }) },
    { label: 'null version', mutate: () => ({ version: null }) },
    { label: 'wrong lease', mutate: ({ intent, now }) => ({ intent: {
      ...intent, lease_expires_at: new Date(now.getTime() + 659_999).toISOString() } }) },
    { label: 'future intent', mutate: ({ intent, now }) => ({ intent: { ...intent,
      claimed_at: new Date(now.getTime() + 31_000).toISOString(),
      lease_expires_at: new Date(now.getTime() + 691_000).toISOString() } }) },
    { label: 'stale intent', mutate: ({ now }) => ({
      intent: claim(new Date(now.getTime() - 31_000)) }) },
    { label: 'extra claim key', mutate: ({ intent }) => ({ intent: { ...intent, extra: true } }) },
    { label: 'wrong token', mutate: ({ intent }) => ({ intent: {
      ...intent, claim_token: 'not-a-token' } }) }
  ];
  for (const row of mutations) {
    await t.test(row.label, async child => {
      const db = await setup(child);
      const job = queued();
      const request = await makeRecoverable(db, job);
      const before = await savedRow(db, job.ordinary_analysis_job_id);
      const now = await databaseNow(db);
      const base = { jobId: job.ordinary_analysis_job_id, version: 30, request,
        intent: claim(now), now };
      const selected = { ...base, ...row.mutate(base) };
      await db.exec('set role service_role');
      await assert.rejects(claimAuditRetry(db, selected.jobId, selected.version,
        selected.request, selected.intent), /AUDIT_RETRY_CLAIM_/);
      assert.deepEqual(await savedRow(db, job.ordinary_analysis_job_id), before);
    });
  }

  await t.test('wrong current state and non-expired claim', async child => {
    const db = await setup(child);
    const job = queued();
    const request = await makeRecoverable(db, job);
    const now = await databaseNow(db);
    const active = claim(now, { provider_timeout_ms: 300_000,
      lease_expires_at: new Date(now.getTime() + 360_000).toISOString() });
    await db.query(`update public.storyline_analysis_jobs set status='RUNNING',claim=$2::jsonb,
      outcome=null where ordinary_analysis_job_id=$1`,
    [job.ordinary_analysis_job_id, JSON.stringify(active)]);
    const before = await savedRow(db, job.ordinary_analysis_job_id);
    await db.exec('set role service_role');
    await assert.rejects(claimAuditRetry(db, job.ordinary_analysis_job_id, 30,
      request, claim(now)), /AUDIT_RETRY_CLAIM_STATE_INVALID/);
    assert.deepEqual(await savedRow(db, job.ordinary_analysis_job_id), before);
  });
});

test('migration leaves generic claims unchanged and rollback removes only the provider-uncertain audit retry RPC', async t => {
  const db = await setup(t);
  const job = queued();
  await ensure(db, job);
  const now = await databaseNow(db);
  await db.exec('set role service_role');
  const generic = (await db.query(`select public.storyline_claim_analysis_job(
    $1,$2,$3,$4,$5::timestamptz,$6::timestamptz) value`, [binding.host_id, 'ordinary-worker',
    300_000, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', now.toISOString(),
    new Date(now.getTime() + 360_000).toISOString()])).rows[0].value;
  assert.equal(generic.ordinary_analysis_job_id, job.ordinary_analysis_job_id);
  assert.equal(generic.claim.provider_timeout_ms, 300_000);
  await db.exec('reset role');
  await db.exec(fs.readFileSync(downPath, 'utf8'));
  assert.equal(Number((await db.query(`select count(*) value from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
      and p.proname='storyline_claim_analysis_job_provider_uncertain_audit_retry'`)).rows[0].value), 0);
  assert.equal(Number((await db.query(`select count(*) value from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
      and p.proname='storyline_claim_analysis_job'`)).rows[0].value), 1);
});
