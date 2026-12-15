const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');

const migrationPath = path.join(__dirname, '..', 'supabase', 'migrations',
  '20260906071647_ordinary_analysis_jobs.sql');

async function database() {
  const db = new PGlite();
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  return db;
}

const binding = {
  host_id: 'ben-mac-studio',
  source_bundle_id: `local-source-bundle:${'a'.repeat(64)}`,
  extraction_profile_identity: { profile_id: 'phase2-process', version: '2.1.0',
    contract_version: 'storylines-process-extraction/2.0.0', digest: 'b'.repeat(64) },
  source_audit_profile_identity: { profile_id: 'storylines-candidate-source-audit', version: '2.1.0',
    contract_version: 'storylines-candidate-source-audit/2.1.0', digest: 'c'.repeat(64) },
  runner_version: 'storylines-local-analysis-runner/1.0.0',
  provider_settings_digest: 'd'.repeat(64)
};

function job({ nonce = '11111111-1111-4111-8111-111111111111',
  createdAt = '2026-09-07T12:00:00.000Z', changedBinding = {} } = {}) {
  return createOrdinaryAnalysisJob({ request: { selection_key: 'metsera-process-development',
    request_nonce: nonce }, catalogue: { resolve: () => ({ ...structuredClone(binding), ...changedBinding }) },
  clock: () => createdAt });
}

async function ensure(db, value) {
  return (await db.query('select public.storyline_ensure_analysis_job($1::jsonb) as value',
    [JSON.stringify(value)])).rows[0].value;
}

async function claim(db, { hostId = binding.host_id, workerId, claimToken, claimedAt }) {
  return (await db.query(`select public.storyline_claim_analysis_job(
    $1, $2, $3, $4, $5::timestamptz, $6::timestamptz) as value`, [
    hostId, workerId, 300_000, claimToken, claimedAt,
    new Date(Date.parse(claimedAt) + 360_000).toISOString()
  ])).rows[0].value;
}

async function compareAndSwap(db, { jobId, version, claimToken, checkedAt, patch }) {
  return (await db.query(`select public.storyline_compare_and_swap_analysis_job_claim(
    $1, $2, $3, $4::timestamptz, $5::jsonb) as value`, [
    jobId, version, claimToken, checkedAt, JSON.stringify(patch)
  ])).rows[0].value;
}

test('migration installs idempotently with RLS and service-role-only privileges', async t => {
  const db = await database();
  t.after(() => db.close());
  const sql = fs.readFileSync(migrationPath, 'utf8');
  await db.exec(sql);
  const savedBeforeReinstall = await ensure(db, job());
  await db.exec(sql);
  assert.deepEqual(await ensure(db, job({ createdAt: '2026-09-07T12:01:00.000Z' })),
    savedBeforeReinstall);

  const security = await db.query(`
    select c.relrowsecurity,
      has_table_privilege('anon', 'public.storyline_analysis_jobs', 'select') as anon_select,
      has_table_privilege('authenticated', 'public.storyline_analysis_jobs', 'insert') as authenticated_insert,
      has_table_privilege('service_role', 'public.storyline_analysis_jobs', 'select,insert,update') as service_access,
      (select count(*)::int from pg_policies where schemaname = 'public'
        and tablename = 'storyline_analysis_jobs') as policy_count
    from pg_class c
    where c.oid = 'public.storyline_analysis_jobs'::regclass
  `);
  assert.deepEqual(security.rows[0], { relrowsecurity: true, anon_select: false,
    authenticated_insert: false, service_access: true, policy_count: 0 });

  const functions = await db.query(`
    select p.proname, p.prosecdef, p.proconfig,
      has_function_privilege('anon', p.oid, 'execute') as anon_execute,
      has_function_privilege('authenticated', p.oid, 'execute') as authenticated_execute,
      has_function_privilege('service_role', p.oid, 'execute') as service_execute
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'storyline_ensure_analysis_job',
      'storyline_claim_analysis_job',
      'storyline_compare_and_swap_analysis_job_claim',
      'storyline_recover_expired_analysis_job',
      'storyline_recover_next_expired_analysis_job'
    ) order by p.proname
  `);
  assert.equal(functions.rows.length, 5);
  assert.ok(functions.rows.every(row => row.prosecdef === false
    && row.proconfig.includes('search_path=""')
    && row.anon_execute === false && row.authenticated_execute === false
    && row.service_execute === true));

  const guard = await db.query(`
    select p.prosecdef, p.proconfig,
      has_function_privilege('anon', p.oid, 'execute') as anon_execute,
      has_function_privilege('authenticated', p.oid, 'execute') as authenticated_execute,
      has_function_privilege('service_role', p.oid, 'execute') as service_execute
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'storyline_analysis_job_immutable_guard'
  `);
  assert.deepEqual(guard.rows[0], { prosecdef: false, proconfig: ['search_path=""'],
    anon_execute: false, authenticated_execute: false, service_execute: false });

  await assert.rejects(db.exec('set role anon; select * from public.storyline_analysis_jobs'),
    /permission denied/);
  await db.exec('reset role');
});

test('enqueue is exact-idempotent and refuses catalogue drift for one public request key', async t => {
  const db = await database();
  t.after(() => db.close());
  await db.exec(fs.readFileSync(migrationPath, 'utf8'));
  const original = job();
  const first = await ensure(db, original);
  const repeated = await ensure(db, job({ createdAt: '2026-09-07T12:01:00.000Z' }));
  assert.deepEqual(repeated, first);
  assert.equal(first.ordinary_analysis_job_id, original.ordinary_analysis_job_id);
  assert.equal(first.created_at, original.created_at);

  const changed = job({ changedBinding: { provider_settings_digest: 'e'.repeat(64) } });
  await assert.rejects(ensure(db, changed), /ORDINARY_ANALYSIS_JOB_PUBLIC_KEY_CONFLICT/);
  const malformed = { ...structuredClone(original), unexpected: true };
  await assert.rejects(ensure(db, malformed), /ORDINARY_ANALYSIS_JOB_INPUT_INVALID/);
  const malformedIdentity = structuredClone(original);
  malformedIdentity.request.binding.extraction_profile_identity.unexpected = true;
  await assert.rejects(ensure(db, malformedIdentity), /storyline_analysis_jobs_request_check/);
  const numericIdentity = structuredClone(original);
  numericIdentity.request.binding.extraction_profile_identity.version = 2.1;
  await assert.rejects(ensure(db, numericIdentity), /storyline_analysis_jobs_request_check/);
  const stringVersion = structuredClone(original);
  stringVersion.version = '0';
  await assert.rejects(ensure(db, stringVersion), /ORDINARY_ANALYSIS_JOB_INPUT_INVALID/);
  await assert.rejects(db.query('select public.storyline_ensure_analysis_job(null::jsonb)'),
    /ORDINARY_ANALYSIS_JOB_INPUT_INVALID/);
  const count = await db.query('select count(*)::int as count from public.storyline_analysis_jobs');
  assert.equal(count.rows[0].count, 1);
});

test('expired recovery uses exact prior ownership and never lets the expired owner finalise', async t => {
  const db = await database();
  t.after(() => db.close());
  await db.exec(fs.readFileSync(migrationPath, 'utf8'));
  const queued = await ensure(db, job());
  const databaseNow = new Date((await db.query('select clock_timestamp() as value')).rows[0].value);
  const running = await claim(db, { workerId: 'worker-one',
    claimToken: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', claimedAt: databaseNow.toISOString() });
  const expired = { ...running.claim,
    claimed_at: new Date(databaseNow.getTime() - 700_000).toISOString(),
    lease_expires_at: new Date(databaseNow.getTime() - 340_000).toISOString() };
  await db.query(`update public.storyline_analysis_jobs set claim = $2::jsonb
    where ordinary_analysis_job_id = $1`, [queued.ordinary_analysis_job_id, JSON.stringify(expired)]);
  await assert.rejects(compareAndSwap(db, { jobId: queued.ordinary_analysis_job_id, version: 1,
    claimToken: running.claim.claim_token, checkedAt: databaseNow.toISOString(), patch: {
      status: 'FAILED', updated_at: databaseNow.toISOString(), claim: null,
      outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' }
    } }), /ORDINARY_ANALYSIS_JOB_STALE_OR_EXPIRED_CLAIM/);
  const recovered = (await db.query(`select public.storyline_recover_expired_analysis_job(
    $1, $2, $3) as value`, [queued.ordinary_analysis_job_id, 1, running.claim.claim_token])).rows[0].value;
  assert.equal(recovered.status, 'RECOVERY_REQUIRED');
  assert.equal(recovered.version, 2);
  assert.deepEqual(recovered.outcome, { code: 'ORDINARY_ANALYSIS_LEASE_EXPIRED' });
  await assert.rejects(db.query(`select public.storyline_recover_expired_analysis_job(
    $1, $2, $3)`, [queued.ordinary_analysis_job_id, 1, running.claim.claim_token]),
  /ORDINARY_ANALYSIS_JOB_RECOVERY_NOT_AVAILABLE/);
});

test('host recovery transitions only the oldest expired claim and leaves live claims untouched', async t => {
  const db = await database();
  t.after(() => db.close());
  await db.exec(fs.readFileSync(migrationPath, 'utf8'));
  for (const [nonce, createdAt, host_id] of [
    ['11111111-1111-4111-8111-111111111111', '2026-09-07T12:00:00.000Z', binding.host_id],
    ['22222222-2222-4222-8222-222222222222', '2026-09-07T12:01:00.000Z', binding.host_id],
    ['33333333-3333-4333-8333-333333333333', '2026-09-07T12:02:00.000Z', 'other-host']
  ]) await ensure(db, job({ nonce, createdAt, changedBinding: { host_id } }));
  const databaseNow = new Date((await db.query('select clock_timestamp() as value')).rows[0].value);
  const claims = [];
  for (const [hostId, workerId, claimToken] of [
    [binding.host_id, 'worker-one', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
    [binding.host_id, 'worker-two', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'],
    ['other-host', 'worker-three', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc']
  ]) claims.push(await claim(db, { hostId, workerId, claimToken,
    claimedAt: databaseNow.toISOString() }));
  const expire = async claimed => db.query(`update public.storyline_analysis_jobs
    set claim = $2::jsonb where ordinary_analysis_job_id = $1`, [
    claimed.ordinary_analysis_job_id, JSON.stringify({ ...claimed.claim,
      claimed_at: new Date(databaseNow.getTime() - 700_000).toISOString(),
      lease_expires_at: new Date(databaseNow.getTime() - 340_000).toISOString()
    })
  ]);
  await expire(claims[0]);
  await expire(claims[2]);

  const recover = async hostId => (await db.query(
    'select public.storyline_recover_next_expired_analysis_job($1) as value', [hostId])).rows[0].value;
  const recovered = await recover(binding.host_id);
  assert.equal(recovered.ordinary_analysis_job_id, claims[0].ordinary_analysis_job_id);
  assert.equal(recovered.status, 'RECOVERY_REQUIRED');
  assert.deepEqual(recovered.outcome, { code: 'ORDINARY_ANALYSIS_LEASE_EXPIRED' });
  assert.equal(await recover(binding.host_id), null);
  assert.equal((await db.query(`select status from public.storyline_analysis_jobs
    where ordinary_analysis_job_id = $1`, [claims[1].ordinary_analysis_job_id])).rows[0].status,
  'RUNNING');
  const other = await recover('other-host');
  assert.equal(other.ordinary_analysis_job_id, claims[2].ordinary_analysis_job_id);
  assert.equal(other.status, 'RECOVERY_REQUIRED');
});

test('competing claims take distinct oldest host-bound jobs and never reclaim RUNNING', async t => {
  const db = await database();
  t.after(() => db.close());
  await db.exec(fs.readFileSync(migrationPath, 'utf8'));
  const first = await ensure(db, job({ nonce: '11111111-1111-4111-8111-111111111111',
    createdAt: '2026-09-07T12:00:00.000Z' }));
  const second = await ensure(db, job({ nonce: '22222222-2222-4222-8222-222222222222',
    createdAt: '2026-09-07T12:01:00.000Z' }));
  await ensure(db, job({ nonce: '33333333-3333-4333-8333-333333333333',
    createdAt: '2026-09-07T12:02:00.000Z', changedBinding: { host_id: 'other-host' } }));
  const claimedAt = new Date((await db.query('select clock_timestamp() as value')).rows[0].value)
    .toISOString();
  const [left, right] = await Promise.all([
    claim(db, { workerId: 'worker-one', claimToken: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      claimedAt }),
    claim(db, { workerId: 'worker-two', claimToken: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      claimedAt })
  ]);
  assert.deepEqual(new Set([left.ordinary_analysis_job_id, right.ordinary_analysis_job_id]),
    new Set([first.ordinary_analysis_job_id, second.ordinary_analysis_job_id]));
  assert.ok([left, right].every(row => row.status === 'RUNNING' && row.version === 1));
  assert.equal(await claim(db, { workerId: 'worker-three',
    claimToken: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    claimedAt }), null);
  const other = await claim(db, { hostId: 'other-host', workerId: 'worker-four',
    claimToken: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    claimedAt });
  assert.equal(other.request.binding.host_id, 'other-host');
});

test('claim rejects client clock skew beyond thirty seconds and leaves queued bytes unchanged', async t => {
  for (const offset of [-31_000, 31_000]) {
    const db = await database();
    t.after(() => db.close());
    await db.exec(fs.readFileSync(migrationPath, 'utf8'));
    const queued = await ensure(db, job());
    const before = (await db.query(`select * from public.storyline_analysis_jobs
      where ordinary_analysis_job_id = $1`, [queued.ordinary_analysis_job_id])).rows[0];
    const databaseNow = new Date((await db.query('select clock_timestamp() as value')).rows[0].value);
    const claimedAt = new Date(databaseNow.getTime() + offset).toISOString();
    await assert.rejects(claim(db, { workerId: 'worker-one',
      claimToken: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', claimedAt }),
    /ORDINARY_ANALYSIS_JOB_CLAIM_INVALID/);
    assert.deepEqual((await db.query(`select * from public.storyline_analysis_jobs
      where ordinary_analysis_job_id = $1`, [queued.ordinary_analysis_job_id])).rows[0], before);
  }
});

test('claim CAS rejects stale or expired owners, rolls back invalid patches, and completes exactly once', async t => {
  const db = await database();
  t.after(() => db.close());
  await db.exec(fs.readFileSync(migrationPath, 'utf8'));
  const queued = await ensure(db, job());
  const databaseNow = new Date((await db.query('select clock_timestamp() as value')).rows[0].value);
  const at = offset => new Date(databaseNow.getTime() + offset).toISOString();
  const running = await claim(db, { workerId: 'worker-one',
    claimToken: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    claimedAt: at(0) });
  const before = (await db.query('select * from public.storyline_analysis_jobs where ordinary_analysis_job_id = $1',
    [queued.ordinary_analysis_job_id])).rows[0];
  const renewal = {
    updated_at: at(1_000),
    claim: { ...running.claim, lease_expires_at: at(361_000) }
  };
  for (const input of [
    { version: 2, claimToken: running.claim.claim_token,
      checkedAt: renewal.updated_at, patch: renewal },
    { version: 1, claimToken: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      checkedAt: renewal.updated_at, patch: renewal },
    { version: 1, claimToken: running.claim.claim_token,
      checkedAt: at(359_000), patch: renewal },
    { version: 1, claimToken: running.claim.claim_token,
      checkedAt: renewal.updated_at, patch: { ...renewal, unexpected: true } },
    { version: 1, claimToken: running.claim.claim_token,
      checkedAt: renewal.updated_at, patch: { status: 'PAUSED', updated_at: renewal.updated_at,
        claim: null, outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE',
          completed_source_units: '1', total_source_units: '1' } } }
  ]) {
    await assert.rejects(compareAndSwap(db, { jobId: queued.ordinary_analysis_job_id, ...input }),
      /ORDINARY_ANALYSIS_JOB_(STALE_OR_EXPIRED_CLAIM|PATCH_INVALID)/);
    const unchanged = (await db.query(
      'select * from public.storyline_analysis_jobs where ordinary_analysis_job_id = $1',
      [queued.ordinary_analysis_job_id])).rows[0];
    assert.deepEqual(unchanged, before);
  }

  const renewed = await compareAndSwap(db, { jobId: queued.ordinary_analysis_job_id,
    version: 1, claimToken: running.claim.claim_token,
    checkedAt: renewal.updated_at, patch: renewal });
  assert.equal(renewed.version, 2);
  assert.deepEqual(renewed.claim, renewal.claim);
  const readyOutcome = {
    analysis_run_id: `analysis-run:${'1'.repeat(64)}`,
    analysis_snapshot_id: `analysis-snapshot:${'2'.repeat(64)}`,
    candidate_source_audit_id: `candidate-source-audit:${'3'.repeat(64)}`,
    completed_source_units: 120,
    total_source_units: 120
  };
  const ready = await compareAndSwap(db, { jobId: queued.ordinary_analysis_job_id,
    version: 2, claimToken: running.claim.claim_token,
    checkedAt: at(2_000), patch: {
      status: 'READY', updated_at: at(2_000), claim: null, outcome: readyOutcome
    } });
  assert.equal(ready.status, 'READY');
  assert.deepEqual(ready.outcome, readyOutcome);
  await assert.rejects(compareAndSwap(db, { jobId: queued.ordinary_analysis_job_id,
    version: 2, claimToken: running.claim.claim_token,
    checkedAt: at(3_000), patch: {
      status: 'RECOVERY_REQUIRED', updated_at: at(3_000), claim: null,
      outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' }
    } }), /ORDINARY_ANALYSIS_JOB_STALE_OR_EXPIRED_CLAIM/);
});

test('claim CAS also rejects a lease expired by the database clock', async t => {
  const db = await database();
  t.after(() => db.close());
  await db.exec(fs.readFileSync(migrationPath, 'utf8'));
  const queued = await ensure(db, job());
  const databaseNow = new Date((await db.query('select clock_timestamp() as value')).rows[0].value);
  const running = await claim(db, { workerId: 'worker-one',
    claimToken: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', claimedAt: databaseNow.toISOString() });
  const expiredClaim = { ...running.claim,
    claimed_at: new Date(databaseNow.getTime() - 600_000).toISOString(),
    lease_expires_at: new Date(databaseNow.getTime() - 1_000).toISOString() };
  await db.query('update public.storyline_analysis_jobs set claim = $2::jsonb where ordinary_analysis_job_id = $1',
    [queued.ordinary_analysis_job_id, JSON.stringify(expiredClaim)]);
  const checkedAt = new Date(databaseNow.getTime() - 2_000).toISOString();
  await assert.rejects(compareAndSwap(db, { jobId: queued.ordinary_analysis_job_id,
    version: 1, claimToken: running.claim.claim_token, checkedAt, patch: {
      status: 'RECOVERY_REQUIRED', updated_at: checkedAt, claim: null,
      outcome: { code: 'ORDINARY_ANALYSIS_LEASE_EXPIRED' }
    } }), /ORDINARY_ANALYSIS_JOB_STALE_OR_EXPIRED_CLAIM/);
  const unchanged = await db.query('select status, version, claim from public.storyline_analysis_jobs where ordinary_analysis_job_id = $1',
    [queued.ordinary_analysis_job_id]);
  assert.equal(unchanged.rows[0].status, 'RUNNING');
  assert.equal(unchanged.rows[0].version, 1);
  assert.deepEqual(unchanged.rows[0].claim, expiredClaim);
});

test('table guards immutable requests and rejects invalid state, claim and READY counts', async t => {
  const db = await database();
  t.after(() => db.close());
  await db.exec(fs.readFileSync(migrationPath, 'utf8'));
  const queued = await ensure(db, job());
  const original = (await db.query('select * from public.storyline_analysis_jobs where ordinary_analysis_job_id = $1',
    [queued.ordinary_analysis_job_id])).rows[0];
  const guardNow = new Date((await db.query('select clock_timestamp() as value')).rows[0].value);
  for (const [name, statement] of [
    ['unsafe integer version', { sql: `update public.storyline_analysis_jobs set version = 9007199254740992
        where ordinary_analysis_job_id = $1`, values: [queued.ordinary_analysis_job_id] }],
    ['immutable request', { sql: `update public.storyline_analysis_jobs set request = jsonb_set(request,
        '{binding,provider_settings_digest}', to_jsonb($2::text)) where ordinary_analysis_job_id = $1`,
      values: [queued.ordinary_analysis_job_id, 'e'.repeat(64)] }],
    ['missing claim', { sql: `update public.storyline_analysis_jobs set status = 'RUNNING', claim = null
        where ordinary_analysis_job_id = $1`, values: [queued.ordinary_analysis_job_id] }],
    ['short claim', { sql: `update public.storyline_analysis_jobs set status = 'RUNNING', claim = $2::jsonb
        where ordinary_analysis_job_id = $1`, values: [queued.ordinary_analysis_job_id,
      JSON.stringify({ claim_token: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', worker_id: 'worker-one',
        host_id: binding.host_id, provider_timeout_ms: 300_000,
        claimed_at: guardNow.toISOString(),
        lease_expires_at: new Date(guardNow.getTime() + 300_000).toISOString() })] }],
    ['string timeout', { sql: `update public.storyline_analysis_jobs set status = 'RUNNING', claim = $2::jsonb
        where ordinary_analysis_job_id = $1`, values: [queued.ordinary_analysis_job_id,
      JSON.stringify({ claim_token: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', worker_id: 'worker-one',
        host_id: binding.host_id, provider_timeout_ms: '300000',
        claimed_at: guardNow.toISOString(),
        lease_expires_at: new Date(guardNow.getTime() + 360_000).toISOString() })] }],
    ['incomplete ready', { sql: `update public.storyline_analysis_jobs set status = 'READY', claim = null,
        outcome = $2::jsonb where ordinary_analysis_job_id = $1`, values: [queued.ordinary_analysis_job_id,
      JSON.stringify({ analysis_run_id: `analysis-run:${'1'.repeat(64)}`,
        analysis_snapshot_id: `analysis-snapshot:${'2'.repeat(64)}`,
        candidate_source_audit_id: `candidate-source-audit:${'3'.repeat(64)}`,
        completed_source_units: 119, total_source_units: 120 })] }]
  ]) {
    await assert.rejects(db.query(statement.sql, statement.values), undefined, name);
    assert.deepEqual((await db.query('select * from public.storyline_analysis_jobs where ordinary_analysis_job_id = $1',
      [queued.ordinary_analysis_job_id])).rows[0], original);
  }
});
