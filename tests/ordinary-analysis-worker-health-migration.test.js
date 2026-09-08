'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const migration = path.join(__dirname, '..', 'supabase', 'migrations',
  '20260908155842_ordinary_analysis_worker_health.sql');
const rollback = path.join(__dirname, '..', 'supabase', 'migrations',
  '20260908155842_ordinary_analysis_worker_health_down');
async function database() {
  const db = new PGlite();
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.exec(fs.readFileSync(migration, 'utf8'));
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
       'storyline_read_analysis_worker_health_private')
    order by p.proname`);
  assert.equal(functions.rows.length, 3);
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
  await db.exec(fs.readFileSync(rollback, 'utf8'));
  const objects = await db.query(`select
    to_regclass('public.storyline_analysis_worker_health') as health_table,
    to_regclass('public.unrelated_health_fixture') as unrelated_table,
    (select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname like 'storyline_%analysis_worker_health%') as functions`);
  assert.deepEqual(objects.rows[0], { health_table: null,
    unrelated_table: 'unrelated_health_fixture', functions: 0 });
});
