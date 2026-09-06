const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const {
  PREVIEW_PROJECT_REF,
  PRODUCTION_PROJECT_REF,
  createSupabaseOrdinaryAnalysisJobStore,
  loadOrdinaryAnalysisJobStoreConfig
} = require('../lib/server/ordinary-analysis-job-store');
const { createOrdinaryAnalysisCoordinator }
  = require('../lib/storylines/ordinary-analysis-coordinator');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');

const migrationPath = path.join(__dirname, '..', 'supabase', 'migrations',
  '20260906071647_ordinary_analysis_jobs.sql');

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

function pgliteClient(db) {
  return {
    async rpc(name, args) {
      const calls = {
        storyline_ensure_analysis_job: {
          sql: 'select public.storyline_ensure_analysis_job($1::jsonb) as value',
          values: [JSON.stringify(args.p_job)]
        },
        storyline_claim_analysis_job: {
          sql: `select public.storyline_claim_analysis_job(
            $1, $2, $3, $4, $5::timestamptz, $6::timestamptz) as value`,
          values: [args.p_host_id, args.p_worker_id, args.p_provider_timeout_ms,
            args.p_claim_token, args.p_claimed_at, args.p_lease_expires_at]
        },
        storyline_compare_and_swap_analysis_job_claim: {
          sql: `select public.storyline_compare_and_swap_analysis_job_claim(
            $1, $2, $3, $4::timestamptz, $5::jsonb) as value`,
          values: [args.p_ordinary_analysis_job_id, args.p_expected_version, args.p_claim_token,
            args.p_must_be_unexpired_at, JSON.stringify(args.p_patch)]
        },
        storyline_recover_expired_analysis_job: {
          sql: 'select public.storyline_recover_expired_analysis_job($1, $2, $3) as value',
          values: [args.p_ordinary_analysis_job_id, args.p_expected_version, args.p_claim_token]
        },
        storyline_recover_next_expired_analysis_job: {
          sql: 'select public.storyline_recover_next_expired_analysis_job($1) as value',
          values: [args.p_host_id]
        }
      };
      try {
        const call = calls[name];
        if (!call) throw new Error('UNKNOWN_RPC');
        return { data: (await db.query(call.sql, call.values)).rows[0].value, error: null };
      } catch (error) {
        return { data: null, error };
      }
    },
    from(table) {
      if (table !== 'storyline_analysis_jobs') throw new Error('UNKNOWN_TABLE');
      const filters = {};
      return {
        select() { return this; },
        eq(column, value) {
          filters[column] = value;
          return this;
        },
        contains(column, value) {
          filters[column] = value;
          return this;
        },
        async maybeSingle() {
          try {
            const result = await db.query(`select schema_version, ordinary_analysis_job_id,
              request, status, version, created_at, updated_at, claim, outcome
              from public.storyline_analysis_jobs`);
            const matches = result.rows.filter(row => Object.entries(filters).every(([key, value]) =>
              key === 'claim' ? Object.entries(value).every(([field, expected]) =>
                row.claim?.[field] === expected) : row[key] === value));
            if (matches.length === 0) return { data: null, error: null };
            if (matches.length > 1) return { data: null, error: new Error('MULTIPLE_ROWS') };
            const row = matches[0];
            row.created_at = new Date(row.created_at).toISOString();
            row.updated_at = new Date(row.updated_at).toISOString();
            return { data: row, error: null };
          } catch (error) {
            return { data: null, error };
          }
        }
      };
    }
  };
}

test('job store config accepts only the dedicated Preview project', () => {
  const config = loadOrdinaryAnalysisJobStoreConfig({
    STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
    STORYLINES_ANALYSIS_JOB_SUPABASE_URL: `https://${PREVIEW_PROJECT_REF}.supabase.co`,
    STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'preview-service-secret'
  });
  assert.deepEqual(config, {
    url: `https://${PREVIEW_PROJECT_REF}.supabase.co`,
    serviceKey: 'preview-service-secret'
  });
  for (const env of [
    {},
    { STORYLINES_ANALYSIS_JOB_STORE_ENV: 'production',
      STORYLINES_ANALYSIS_JOB_SUPABASE_URL: `https://${PREVIEW_PROJECT_REF}.supabase.co`,
      STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'preview-service-secret' },
    { STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
      STORYLINES_ANALYSIS_JOB_SUPABASE_URL: `https://${PRODUCTION_PROJECT_REF}.supabase.co`,
      STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'production-service-secret' },
    { STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
      STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://wrong-project.supabase.co',
      STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'preview-service-secret' },
    { STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
      STORYLINES_ANALYSIS_JOB_SUPABASE_URL: `https://${PREVIEW_PROJECT_REF}.supabase.co:444`,
      STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'preview-service-secret' },
    { VERCEL_ENV: 'production', STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
      STORYLINES_ANALYSIS_JOB_SUPABASE_URL: `https://${PREVIEW_PROJECT_REF}.supabase.co`,
      STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'preview-service-secret' }
  ]) assert.throws(() => loadOrdinaryAnalysisJobStoreConfig(env),
    /ORDINARY_ANALYSIS_JOB_STORE_(PREVIEW_REQUIRED|PROJECT_REF_INVALID|CREDENTIALS_REQUIRED|PRODUCTION_FORBIDDEN)/);
  global.window = {};
  try {
    assert.throws(() => loadOrdinaryAnalysisJobStoreConfig({}),
      /ORDINARY_ANALYSIS_JOB_STORE_SERVER_ONLY/);
  } finally {
    delete global.window;
  }
});

test('Supabase adapter completes the coordinator lifecycle through the real SQL contract', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.exec(fs.readFileSync(migrationPath, 'utf8'));
  const databaseNow = new Date((await db.query('select clock_timestamp() as value')).rows[0].value);
  let clockOffset = 0;
  const coordinator = createOrdinaryAnalysisCoordinator({
    store: createSupabaseOrdinaryAnalysisJobStore({ client: pgliteClient(db) }),
    catalogue: { resolve: key => key === 'metsera-process-development'
      ? structuredClone(binding) : null },
    clock: () => new Date(databaseNow.getTime() + clockOffset).toISOString(),
    randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  });
  const request = { selection_key: 'metsera-process-development',
    request_nonce: '11111111-1111-4111-8111-111111111111' };
  const queued = await coordinator.enqueue(request);
  clockOffset = 1_000;
  assert.deepEqual(await coordinator.enqueue(request), queued);
  assert.deepEqual(await coordinator.read(queued.ordinary_analysis_job_id), queued);

  const claimed = await coordinator.claimNext({ host_id: binding.host_id,
    worker_id: 'worker-one', provider_timeout_ms: 300_000, lease_ms: 360_000 });
  assert.equal(claimed.job.status, 'RUNNING');
  assert.equal(claimed.job.version, 1);
  clockOffset = 2_000;
  const renewed = await coordinator.renew({
    ordinary_analysis_job_id: queued.ordinary_analysis_job_id,
    version: 1,
    claim_token: claimed.claim_token,
    lease_ms: 360_000
  });
  assert.equal(renewed.job.version, 2);

  clockOffset = 3_000;
  const outcome = {
    analysis_run_id: `analysis-run:${'1'.repeat(64)}`,
    analysis_snapshot_id: `analysis-snapshot:${'2'.repeat(64)}`,
    candidate_source_audit_id: `candidate-source-audit:${'3'.repeat(64)}`,
    completed_source_units: 120,
    total_source_units: 120
  };
  const ready = await coordinator.finalise({
    ordinary_analysis_job_id: queued.ordinary_analysis_job_id,
    version: 2,
    claim_token: claimed.claim_token,
    status: 'READY',
    outcome
  });
  assert.equal(ready.status, 'READY');
  assert.equal(ready.version, 3);
  assert.deepEqual(ready.outcome, outcome);
  assert.equal(await coordinator.claimNext({ host_id: binding.host_id,
    worker_id: 'worker-two', provider_timeout_ms: 300_000, lease_ms: 360_000 }), null);
});

test('Supabase adapter fails closed on transport errors and invalid returned jobs', async () => {
  const broken = createSupabaseOrdinaryAnalysisJobStore({ client: {
    rpc: async () => ({ data: { status: 'QUEUED' }, error: null }),
    from: () => ({ select() { return this; }, eq() { return this; },
      contains() { return this; },
      maybeSingle: async () => ({ data: null, error: new Error('database unavailable') }) })
  } });
  await assert.rejects(broken.readJob(`ordinary-analysis-job:${'a'.repeat(64)}`),
    /ORDINARY_ANALYSIS_JOB_STORE_READ_FAILED/);
  await assert.rejects(broken.ensureJob({}), /ORDINARY_ANALYSIS_JOB_INVALID/);
  await assert.rejects(broken.claimNext({}),
    /ORDINARY_ANALYSIS_JOB_STORE_CLAIM_READBACK_FAILED/);
  assert.equal((await broken.readJob(`ordinary-analysis-job:${'a'.repeat(64)}`)
    .catch(error => error)).message.includes('database unavailable'), false);
  assert.throws(() => createSupabaseOrdinaryAnalysisJobStore(),
    /ORDINARY_ANALYSIS_JOB_STORE_CLIENT_REQUIRED/);
  const nullStore = createSupabaseOrdinaryAnalysisJobStore({ client: {
    rpc: async () => ({ data: null, error: null }),
    from: () => ({ select() { return this; }, eq() { return this; }, contains() { return this; },
      maybeSingle: async () => ({ data: null, error: null }) })
  } });
  assert.equal(await nullStore.claimNext({}), null);
  await assert.rejects(nullStore.compareAndSwapClaim({}),
    /ORDINARY_ANALYSIS_JOB_STORE_COMPARE_AND_SWAP_RESULT_INVALID/);
});

test('a lost claim response reads back only its generated claim token', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.exec(fs.readFileSync(migrationPath, 'utf8'));
  const base = pgliteClient(db);
  const store = createSupabaseOrdinaryAnalysisJobStore({ client: {
    from: base.from,
    async rpc(name, args) {
      const result = await base.rpc(name, args);
      return name === 'storyline_claim_analysis_job'
        ? { data: null, error: new Error('lost response secret') } : result;
    }
  } });
  const now = new Date((await db.query('select clock_timestamp() as value')).rows[0].value);
  const coordinator = createOrdinaryAnalysisCoordinator({ store,
    catalogue: { resolve: () => structuredClone(binding) }, clock: () => now.toISOString(),
    randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
  await coordinator.enqueue({ selection_key: 'metsera-process-development',
    request_nonce: '11111111-1111-4111-8111-111111111111' });
  await coordinator.enqueue({ selection_key: 'metsera-process-development',
    request_nonce: '22222222-2222-4222-8222-222222222222' });
  const claimed = await coordinator.claimNext({ host_id: binding.host_id, worker_id: 'worker-one',
    provider_timeout_ms: 300_000, lease_ms: 360_000 });
  assert.equal(claimed.job.status, 'RUNNING');
  assert.equal(claimed.job.claim.claim_token, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  assert.equal((await db.query(`select count(*)::int as count from public.storyline_analysis_jobs
    where status = 'RUNNING'`)).rows[0].count, 1);
  assert.equal((await db.query(`select count(*)::int as count from public.storyline_analysis_jobs
    where status = 'QUEUED'`)).rows[0].count, 1);
});

test('claim-token lookup returns only its exact validated RUNNING job', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.exec(fs.readFileSync(migrationPath, 'utf8'));
  const store = createSupabaseOrdinaryAnalysisJobStore({ client: pgliteClient(db) });
  const now = new Date((await db.query('select clock_timestamp() as value')).rows[0].value);
  const coordinator = createOrdinaryAnalysisCoordinator({ store,
    catalogue: { resolve: () => structuredClone(binding) }, clock: () => now.toISOString(),
    randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
  await coordinator.enqueue({ selection_key: 'metsera-process-development',
    request_nonce: '11111111-1111-4111-8111-111111111111' });
  const claimed = await coordinator.claimNext({ host_id: binding.host_id, worker_id: 'worker-one',
    provider_timeout_ms: 300_000, lease_ms: 360_000 });
  assert.deepEqual(await store.readJobByClaimToken(claimed.claim_token), claimed.job);
  assert.equal(await store.readJobByClaimToken('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), null);
  await assert.rejects(store.readJobByClaimToken('not-a-token'),
    /ORDINARY_ANALYSIS_JOB_STORE_CLAIM_TOKEN_INVALID/);
});

test('claim-token lookup refuses duplicate, mismatched, malformed and missing database results', async () => {
  const claimToken = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const otherToken = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const queued = createOrdinaryAnalysisJob({ request: {
    selection_key: 'metsera-process-development',
    request_nonce: '11111111-1111-4111-8111-111111111111'
  }, catalogue: { resolve: () => structuredClone(binding) },
  clock: () => '2026-09-07T12:00:00.000Z' });
  const running = { ...structuredClone(queued), status: 'RUNNING', version: 1,
    updated_at: '2026-09-07T12:00:01.000Z', claim: { claim_token: claimToken,
      worker_id: 'worker-one', host_id: binding.host_id, provider_timeout_ms: 300_000,
      claimed_at: '2026-09-07T12:00:01.000Z', lease_expires_at: '2026-09-07T12:06:01.000Z' } };
  const tableRow = job => {
    const { schema, ...row } = structuredClone(job);
    return { schema_version: schema, ...row };
  };
  const storeFor = result => createSupabaseOrdinaryAnalysisJobStore({ client: {
    rpc: async () => ({ data: null, error: null }),
    from: () => ({ select() { return this; }, eq() { return this; }, contains() { return this; },
      maybeSingle: async () => result })
  } });

  const duplicate = storeFor({ data: null, error: new Error('duplicate row secret') });
  const duplicateError = await duplicate.readJobByClaimToken(claimToken).catch(error => error);
  assert.match(duplicateError.message, /ORDINARY_ANALYSIS_JOB_STORE_READ_CLAIM_FAILED/);
  assert.equal(duplicateError.message.includes('duplicate row secret'), false);

  const wrongToken = { ...running, claim: { ...running.claim, claim_token: otherToken } };
  await assert.rejects(storeFor({ data: tableRow(wrongToken), error: null })
    .readJobByClaimToken(claimToken), /ORDINARY_ANALYSIS_JOB_STORE_READ_CLAIM_RESULT_INVALID/);
  await assert.rejects(storeFor({ data: tableRow(queued), error: null })
    .readJobByClaimToken(claimToken), /ORDINARY_ANALYSIS_JOB_STORE_READ_CLAIM_RESULT_INVALID/);
  await assert.rejects(storeFor({ data: { status: 'RUNNING' }, error: null })
    .readJobByClaimToken(claimToken), /ORDINARY_ANALYSIS_JOB_STORE_READ_CLAIM_RESULT_INVALID/);

  for (const result of [undefined, null, {}, [], { data: null }, { error: null },
    { data: undefined, error: null }, { data: null, error: undefined }]) {
    await assert.rejects(storeFor(result).readJobByClaimToken(claimToken),
      /ORDINARY_ANALYSIS_JOB_STORE_READ_CLAIM_RESULT_INVALID/);
  }
});

test('host recovery discovers an expired claim without its lost claim identity', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.exec(fs.readFileSync(migrationPath, 'utf8'));
  const store = createSupabaseOrdinaryAnalysisJobStore({ client: pgliteClient(db) });
  const databaseNow = new Date((await db.query('select clock_timestamp() as value')).rows[0].value);
  const coordinator = createOrdinaryAnalysisCoordinator({ store,
    catalogue: { resolve: () => structuredClone(binding) },
    clock: () => databaseNow.toISOString(),
    randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
  await coordinator.enqueue({ selection_key: 'metsera-process-development',
    request_nonce: '11111111-1111-4111-8111-111111111111' });
  const claimed = await coordinator.claimNext({ host_id: binding.host_id,
    worker_id: 'worker-one', provider_timeout_ms: 300_000, lease_ms: 360_000 });
  await db.query(`update public.storyline_analysis_jobs set claim = $2::jsonb
    where ordinary_analysis_job_id = $1`, [claimed.job.ordinary_analysis_job_id,
    JSON.stringify({ ...claimed.job.claim,
      claimed_at: new Date(databaseNow.getTime() - 700_000).toISOString(),
      lease_expires_at: new Date(databaseNow.getTime() - 340_000).toISOString()
    })]);

  const recovered = await store.recoverNextExpired({ host_id: binding.host_id });
  assert.equal(recovered.ordinary_analysis_job_id, claimed.job.ordinary_analysis_job_id);
  assert.equal(recovered.status, 'RECOVERY_REQUIRED');
  assert.deepEqual(recovered.outcome, { code: 'ORDINARY_ANALYSIS_LEASE_EXPIRED' });
  assert.equal(await store.recoverNextExpired({ host_id: binding.host_id }), null);
});

test('missing database response fields never mean an empty queue or a missing job', async () => {
  const malformed = [undefined, null, {}, [], { data: null }, { error: null },
    { data: undefined, error: null }, { data: null, error: undefined }];
  for (const result of malformed) {
    const client = {
      rpc: async () => result,
      from: () => ({ select() { return this; }, eq() { return this; },
        contains() { return this; }, maybeSingle: async () => ({ data: null, error: null }) })
    };
    const store = createSupabaseOrdinaryAnalysisJobStore({ client });
    await assert.rejects(store.claimNext({}), /ORDINARY_ANALYSIS_JOB_STORE_CLAIM_RESULT_INVALID/);
    await assert.rejects(store.compareAndSwapClaim({}),
      /ORDINARY_ANALYSIS_JOB_STORE_COMPARE_AND_SWAP_RESULT_INVALID/);
    client.from = () => ({ select() { return this; }, eq() { return this; },
      contains() { return this; }, maybeSingle: async () => result });
    await assert.rejects(store.readJob(`ordinary-analysis-job:${'a'.repeat(64)}`),
      /ORDINARY_ANALYSIS_JOB_STORE_READ_RESULT_INVALID/);
    await assert.rejects(store.claimNext({}),
      /ORDINARY_ANALYSIS_JOB_STORE_CLAIM_READBACK_RESULT_INVALID/);
  }
});

test('direct reads canonicalise valid database timestamps and reject invalid timestamp text', async () => {
  const queued = createOrdinaryAnalysisJob({ request: {
    selection_key: 'metsera-process-development',
    request_nonce: '11111111-1111-4111-8111-111111111111'
  }, catalogue: { resolve: () => structuredClone(binding) },
  clock: () => '2026-09-07T12:00:00.000Z' });
  const row = { ...structuredClone(queued), schema_version: queued.schema,
    created_at: '2026-09-07T08:00:00.000-04:00',
    updated_at: '2026-09-07T12:00:00.000+00:00' };
  delete row.schema;
  let data = row;
  const store = createSupabaseOrdinaryAnalysisJobStore({ client: {
    rpc: async () => ({ data: null, error: null }),
    from: () => ({ select() { return this; }, eq() { return this; },
      maybeSingle: async () => ({ data, error: null }) })
  } });
  assert.deepEqual(await store.readJob(queued.ordinary_analysis_job_id), queued);
  data = { ...row, updated_at: 'not-a-database-timestamp' };
  await assert.rejects(store.readJob(queued.ordinary_analysis_job_id),
    /ORDINARY_ANALYSIS_JOB_STORE_READ_RESULT_INVALID/);
});
