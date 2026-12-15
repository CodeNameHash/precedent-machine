'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { createSupabaseOrdinaryAnalysisWorkerHealthStore }
  = require('../lib/server/ordinary-analysis-worker-health-store');
const { createOrdinaryAnalysisServiceHealthLifecycle }
  = require('../lib/server/ordinary-analysis-service-health');
const { runOrdinaryAnalysisService } = require('../lib/server/ordinary-analysis-service');

const migration = path.join(__dirname, '..', 'supabase', 'migrations',
  '20260908155842_ordinary_analysis_worker_health.sql');
const rollback = path.join(__dirname, '..', 'supabase', 'migrations',
  '20260908155842_ordinary_analysis_worker_health_down');
const handoff = path.join(__dirname, '..', 'supabase', 'migrations',
  '20260908173000_worker_health_terminal_handoff.sql');
const handoffRollback = path.join(__dirname, '..', 'supabase', 'migrations',
  '20260908173000_worker_health_terminal_handoff_down');
async function database() {
  const db = new PGlite();
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.exec(fs.readFileSync(migration, 'utf8'));
  await db.exec(fs.readFileSync(handoff, 'utf8'));
  return db;
}
async function write(db, changes = {}) {
  const input = { host: 'ben-mac-studio', generation: '11111111-1111-4111-8111-111111111111',
    expected: null, state: 'AVAILABLE', used: 1, ceiling: 4, reason: null, ttl: 30, ...changes };
  return (await db.query(`select public.storyline_write_analysis_worker_health(
    $1,$2::uuid,$3,$4,$5,$6,$7,$8) as value`, [input.host, input.generation, input.expected,
    input.state, input.used, input.ceiling, input.reason, input.ttl])).rows[0].value;
}
async function read(db, host = 'ben-mac-studio') {
  return (await db.query('select public.storyline_read_analysis_worker_health($1) as value',
    [host])).rows[0].value;
}
function client(db) {
  return { async rpc(name, args) {
    try {
      const calls = {
        storyline_read_analysis_worker_health_private: [
          'select public.storyline_read_analysis_worker_health_private($1) as value',
          [args.p_host_id]],
        storyline_read_analysis_worker_health: [
          'select public.storyline_read_analysis_worker_health($1) as value', [args.p_host_id]],
        storyline_write_analysis_worker_health: [`select public.storyline_write_analysis_worker_health(
          $1,$2::uuid,$3,$4,$5,$6,$7,$8) as value`, [args.p_host_id, args.p_generation,
          args.p_expected_version, args.p_reported_state, args.p_total_durable_reserved_calls,
          args.p_absolute_call_ceiling, args.p_stop_reason, args.p_ttl_seconds]]
      };
      const selected = calls[name];
      const result = await db.query(selected[0], selected[1]);
      return { data: result.rows[0].value, error: null };
    } catch (error) { return { data: null, error: { message: error.message } }; }
  } };
}
function idleWorker(onRun) {
  let result = null;
  return { async withExclusiveSession(callback) { return callback({
    inspect() { return { phase: result ? 'FINALISED' : null, terminal_result: result,
      active_record_reserved_call: false, total_durable_reserved_calls: 0 }; },
    async runOneIteration() { await onRun(); result = {
      status: 'IDLE', outcome: null, ordinary_analysis_job_id: null, version: null }; return result; },
    acknowledgeFinalised() { result = null; }, quarantineSourceCapture() {}
  }); } };
}

test('health objects are RLS protected and callable only by service_role', async t => {
  const db = await database(); t.after(() => db.close());
  await db.exec(fs.readFileSync(migration, 'utf8'));
  const security = await db.query(`select c.relrowsecurity,
    has_table_privilege('anon', c.oid, 'select') as anon_select,
    has_table_privilege('authenticated', c.oid, 'select') as auth_select,
    has_table_privilege('service_role', c.oid, 'select,insert,update') as service_access
    from pg_class c where c.oid='public.storyline_analysis_worker_health'::regclass`);
  assert.deepEqual(security.rows[0], { relrowsecurity: true, anon_select: false,
    auth_select: false, service_access: true });
  const functions = await db.query(`select p.proname, p.prosecdef, p.proconfig,
    has_function_privilege('anon',p.oid,'execute') as anon_execute,
    has_function_privilege('authenticated',p.oid,'execute') as auth_execute,
    has_function_privilege('service_role',p.oid,'execute') as service_execute
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in
      ('storyline_write_analysis_worker_health','storyline_read_analysis_worker_health',
       'storyline_write_analysis_worker_health_v1',
       'storyline_read_analysis_worker_health_private')
    order by p.proname`);
  assert.equal(functions.rows.length, 4);
  assert.ok(functions.rows.every(row => row.prosecdef === false
    && row.proconfig.includes('search_path=""') && !row.anon_execute && !row.auth_execute
    && row.service_execute));
  await assert.rejects(db.exec(`set role anon;
    select public.storyline_read_analysis_worker_health('ben-mac-studio')`), /permission denied/);
  await db.exec('reset role');
});

test('database clock controls expiry and public read reveals no ownership identity', async t => {
  const db = await database(); t.after(() => db.close());
  const saved = await write(db);
  assert.equal(saved.version, 1);
  const privateRow = (await db.query(`select public.storyline_read_analysis_worker_health_private($1)
    as value`, ['ben-mac-studio'])).rows[0].value;
  assert.equal(privateRow.generation, saved.generation);
  assert.equal(privateRow.version, 1);
  assert.equal((await read(db)).status, 'AVAILABLE');
  await db.query(`update public.storyline_analysis_worker_health
    set checked_at=clock_timestamp()-interval '2 minutes',
      expires_at=clock_timestamp()-interval '1 minute' where host_id=$1`, ['ben-mac-studio']);
  const before = (await db.query(`select row_to_json(h)::jsonb as value
    from public.storyline_analysis_worker_health h where host_id=$1`, ['ben-mac-studio'])).rows[0].value;
  const offline = await read(db);
  const after = (await db.query(`select row_to_json(h)::jsonb as value
    from public.storyline_analysis_worker_health h where host_id=$1`, ['ben-mac-studio'])).rows[0].value;
  assert.equal(offline.status, 'OFFLINE');
  assert.deepEqual(after, before);
  for (const privateKey of ['host_id', 'generation', 'version']) assert.equal(Object.hasOwn(offline, privateKey), false);
});

test('generation and version prevent stale writers and terminal state cannot revive', async t => {
  const db = await database(); t.after(() => db.close());
  await write(db);
  const terminal = await write(db, { expected: 1, state: 'SAFE_STOPPED', reason: 'SIGNAL' });
  assert.equal(terminal.version, 2);
  await assert.rejects(write(db, { expected: 2 }), /ORDINARY_ANALYSIS_WORKER_HEALTH_STALE/);
  await assert.rejects(write(db, { expected: 2, state: 'SAFE_STOPPED', reason: 'SIGNAL', used: 0 }),
    /ORDINARY_ANALYSIS_WORKER_HEALTH_STALE/);
  await assert.rejects(write(db, { expected: 2, state: 'SAFE_STOPPED', reason: 'SIGNAL', ceiling: 5 }),
    /ORDINARY_ANALYSIS_WORKER_HEALTH_STALE/);
  await assert.rejects(write(db, { expected: 1, state: 'SAFE_STOPPED', reason: 'SIGNAL' }),
    /ORDINARY_ANALYSIS_WORKER_HEALTH_STALE/);
  await db.query(`update public.storyline_analysis_worker_health
    set checked_at=clock_timestamp()-interval '2 minutes',
      expires_at=clock_timestamp()-interval '1 minute' where host_id=$1`, ['ben-mac-studio']);
  const next = await write(db, { generation: '22222222-2222-4222-8222-222222222222',
    expected: 2, used: null, ceiling: null });
  assert.equal(next.version, 3);
  await assert.rejects(write(db, { generation: '22222222-2222-4222-8222-222222222222',
    expected: 2, used: null, ceiling: null }), /ORDINARY_ANALYSIS_WORKER_HEALTH_STALE/);
  await assert.rejects(write(db, { expected: 3 }), /ORDINARY_ANALYSIS_WORKER_HEALTH_STALE/);
});

test('a new generation replaces only an exact terminal predecessor', async t => {
  const db = await database(); t.after(() => db.close());
  const first = await write(db);
  await assert.rejects(write(db, { generation: '22222222-2222-4222-8222-222222222222',
    expected: first.version, used: null, ceiling: null }), /ORDINARY_ANALYSIS_WORKER_HEALTH_STALE/);
  const terminal = await write(db, { expected: first.version, state: 'SAFE_STOPPED', reason: 'ITERATION_LIMIT' });
  await assert.rejects(write(db, { generation: '22222222-2222-4222-8222-222222222222',
    expected: first.version, used: null, ceiling: null }), /ORDINARY_ANALYSIS_WORKER_HEALTH_STALE/);
  const next = await write(db, { generation: '22222222-2222-4222-8222-222222222222',
    expected: terminal.version, used: null, ceiling: null });
  assert.equal(next.version, terminal.version + 1);
  await assert.rejects(write(db, { expected: terminal.version, state: 'SAFE_STOPPED',
    reason: 'SIGNAL' }), /ORDINARY_ANALYSIS_WORKER_HEALTH_STALE/);
});

test('terminal handoff rolls back invalid input and admits only one concurrent successor', async t => {
  const db = await database(); t.after(() => db.close());
  await write(db);
  const terminal = await write(db, { expected: 1, state: 'SAFE_STOPPED', reason: 'ITERATION_LIMIT' });
  const before = (await db.query(`select row_to_json(h)::jsonb as value
    from public.storyline_analysis_worker_health h where host_id=$1`, ['ben-mac-studio'])).rows[0].value;
  await assert.rejects(db.query(`select public.storyline_write_analysis_worker_health(
    $1,$2::uuid,$3,'AVAILABLE',1,null,null,30)`, ['ben-mac-studio',
    '22222222-2222-4222-8222-222222222222', terminal.version]), /INPUT_INVALID/);
  const afterInvalid = (await db.query(`select row_to_json(h)::jsonb as value
    from public.storyline_analysis_worker_health h where host_id=$1`, ['ben-mac-studio'])).rows[0].value;
  assert.deepEqual(afterInvalid, before);
  const outcomes = await Promise.allSettled([
    write(db, { generation: '22222222-2222-4222-8222-222222222222', expected: terminal.version,
      used: null, ceiling: null }),
    write(db, { generation: '33333333-3333-4333-8333-333333333333', expected: terminal.version,
      used: null, ceiling: null })
  ]);
  assert.equal(outcomes.filter(value => value.status === 'fulfilled').length, 1);
  assert.equal(outcomes.filter(value => value.status === 'rejected').length, 1);
});

test('two real service sessions hand off terminal health without a false stopped gap', async t => {
  const db = await database(); t.after(() => db.close());
  const store = createSupabaseOrdinaryAnalysisWorkerHealthStore({ client: client(db) });
  const generations = ['11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222'];
  const during = [];
  for (const generation of generations) {
    const lifecycle = createOrdinaryAnalysisServiceHealthLifecycle({ store,
      hostId: 'ben-mac-studio', generation });
    const result = await runOrdinaryAnalysisService({ worker: idleWorker(async () => {
      during.push(await store.readPublic('ben-mac-studio'));
    }), publisher: { publish() { throw new Error('PUBLISH_FORBIDDEN'); } },
    maxTotalReservedCalls: 4, maxIterations: 1, healthLifecycle: lifecycle, wait: async () => {} });
    assert.equal(result.reason, 'ITERATION_LIMIT');
  }
  assert.deepEqual(during.map(value => value.status), ['AVAILABLE', 'AVAILABLE']);
  const after = await store.readPublic('ben-mac-studio');
  assert.equal(after.status, 'SAFE_STOPPED');
  assert.equal(after.stop_reason, 'ITERATION_LIMIT');
});

test('an exceptional real service session writes a terminal row through SQL', async t => {
  const db = await database(); t.after(() => db.close());
  const store = createSupabaseOrdinaryAnalysisWorkerHealthStore({ client: client(db) });
  const lifecycle = createOrdinaryAnalysisServiceHealthLifecycle({ store,
    hostId: 'ben-mac-studio', generation: '11111111-1111-4111-8111-111111111111' });
  await assert.rejects(runOrdinaryAnalysisService({ worker: idleWorker(async () => {
    throw new Error('PRIVATE_TRANSPORT_DETAIL');
  }), publisher: { publish() { throw new Error('PUBLISH_FORBIDDEN'); } },
  maxTotalReservedCalls: 4, maxIterations: 1, healthLifecycle: lifecycle, wait: async () => {} }),
  /ORDINARY_ANALYSIS_SERVICE_ITERATION_FAILED/);
  const after = await store.readPublic('ben-mac-studio');
  assert.equal(after.status, 'SAFE_STOPPED');
  assert.equal(after.stop_reason, 'SESSION_FAILED');
  assert.equal(JSON.stringify(after).includes('PRIVATE_TRANSPORT_DETAIL'), false);
});

test('unknown observations cannot erase known same-generation usage or its ceiling', async t => {
  const db = await database(); t.after(() => db.close());
  await write(db, { used: 10, ceiling: 20 });
  await assert.rejects(write(db, { expected: 1, used: null, ceiling: null }),
    /ORDINARY_ANALYSIS_WORKER_HEALTH_STALE/);
  const next = await write(db, { expected: 1, used: 11, ceiling: 20 });
  assert.equal(next.version, 2);
  await assert.rejects(write(db, { expected: 2, used: 1, ceiling: 50 }),
    /ORDINARY_ANALYSIS_WORKER_HEALTH_STALE/);
});

test('states and counts are constrained without touching analysis jobs', async t => {
  const db = await database(); t.after(() => db.close());
  assert.equal(await read(db), null);
  await assert.rejects(write(db, { state: 'BUDGET_EXHAUSTED', reason: 'RESERVATION_LIMIT',
    used: 3, ceiling: 4 }), /INPUT_INVALID/);
  await assert.rejects(write(db, { state: 'AVAILABLE', reason: 'SECRET' }), /INPUT_INVALID/);
  await assert.rejects(db.query(`select public.storyline_write_analysis_worker_health(
    $1,$2::uuid,null,null,1,4,null,30)`, ['ben-mac-studio',
    '11111111-1111-4111-8111-111111111111']), /INPUT_INVALID/);
  await assert.rejects(db.query(`select public.storyline_write_analysis_worker_health(
    $1,$2::uuid,null,'AVAILABLE',null,4,null,30)`, ['ben-mac-studio',
    '11111111-1111-4111-8111-111111111111']), /INPUT_INVALID/);
  await assert.rejects(db.query(`select public.storyline_write_analysis_worker_health(
    $1,$2::uuid,0,'AVAILABLE',1,4,null,30)`, ['ben-mac-studio',
    '11111111-1111-4111-8111-111111111111']), /INPUT_INVALID/);
  await assert.rejects(db.query(`select public.storyline_write_analysis_worker_health(
    $1,$2::uuid,9007199254740991,'AVAILABLE',1,4,null,30)`, ['ben-mac-studio',
    '11111111-1111-4111-8111-111111111111']), /INPUT_INVALID/);
  const tables = await db.query(`select count(*)::int as count from pg_class c
    join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    and c.relname='storyline_analysis_jobs'`);
  assert.equal(tables.rows[0].count, 0);
});

test('rollback removes only the worker health table and functions', async t => {
  const db = await database(); t.after(() => db.close());
  await db.exec('create table public.unrelated_health_fixture(value integer);');
  await db.exec(fs.readFileSync(handoffRollback, 'utf8'));
  await db.exec(fs.readFileSync(rollback, 'utf8'));
  const objects = await db.query(`select
    to_regclass('public.storyline_analysis_worker_health') as health_table,
    to_regclass('public.unrelated_health_fixture') as unrelated_table,
    (select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname like 'storyline_%analysis_worker_health%') as functions`);
  assert.deepEqual(objects.rows[0], { health_table: null,
    unrelated_table: 'unrelated_health_fixture', functions: 0 });
});

test('handoff rollback restores the original function, grants and health row exactly', async t => {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.exec(fs.readFileSync(migration, 'utf8'));
  await write(db);
  const definition = async () => (await db.query(`select pg_get_functiondef(
    'public.storyline_write_analysis_worker_health(text,uuid,bigint,text,bigint,bigint,text,integer)'
      ::regprocedure) as value`)).rows[0].value;
  const grants = async () => (await db.query(`select
    has_function_privilege('public',p.oid,'execute') as public_execute,
    has_function_privilege('anon',p.oid,'execute') as anon_execute,
    has_function_privilege('authenticated',p.oid,'execute') as authenticated_execute,
    has_function_privilege('service_role',p.oid,'execute') as service_execute
    from pg_proc p where p.oid=
      'public.storyline_write_analysis_worker_health(text,uuid,bigint,text,bigint,bigint,text,integer)'
        ::regprocedure`)).rows[0];
  const row = async () => (await db.query(`select row_to_json(h)::jsonb as value
    from public.storyline_analysis_worker_health h where host_id=$1`, ['ben-mac-studio'])).rows[0].value;
  const before = { definition: await definition(), grants: await grants(), row: await row() };
  await db.exec(fs.readFileSync(handoff, 'utf8'));
  await db.exec(fs.readFileSync(handoffRollback, 'utf8'));
  assert.deepEqual({ definition: await definition(), grants: await grants(), row: await row() }, before);
  const renamed = await db.query(`select to_regprocedure(
    'public.storyline_write_analysis_worker_health_v1(text,uuid,bigint,text,bigint,bigint,text,integer)')
      as value`);
  assert.equal(renamed.rows[0].value, null);
});
