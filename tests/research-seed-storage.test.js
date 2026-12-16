'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { gzipSync } = require('node:zlib');
const test = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const { PGlite } = require('@electric-sql/pglite');
const { createSeedDatabaseResolver } = require('../lib/research/seed-database');

test('private snapshot grants select only to the service reader, limits parts and rolls back', async () => {
  const pg = new PGlite();
  try {
    await pg.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; BEGIN');
    const migration = await fs.readFile(path.resolve(__dirname, '../supabase/migrations/20261129223659_seed_research_parts.sql'), 'utf8');
    await pg.exec(migration);
    const ref = '0'.repeat(64);
    await pg.query("INSERT INTO public.seed_research_parts VALUES ($1,0,'\\xaa'::bytea)", [ref]);
    const { rows: roles } = await pg.query(`SELECT r.rolname,has_table_privilege(r.oid,'public.seed_research_parts','SELECT') AS readable,
      has_table_privilege(r.oid,'public.seed_research_parts','UPDATE,INSERT,DELETE,TRUNCATE') AS writable
      FROM pg_roles r WHERE rolname IN ('anon','authenticated','service_role') ORDER BY rolname`);
    assert.deepEqual(roles, [
      { rolname:'anon', readable:false, writable:false }, { rolname:'authenticated', readable:false, writable:false },
      { rolname:'service_role', readable:true, writable:false },
    ]);
    const { rows: [table] } = await pg.query("SELECT relrowsecurity FROM pg_class WHERE oid='public.seed_research_parts'::regclass");
    assert.equal(table.relrowsecurity, true);
    await pg.exec('SAVEPOINT invalid');
    await assert.rejects(pg.query("INSERT INTO public.seed_research_parts VALUES ($1,128,'\\xaa'::bytea)", [ref]));
    await pg.exec('ROLLBACK TO invalid; ROLLBACK');
    const { rows: [undone] } = await pg.query("SELECT to_regclass('public.seed_research_parts') AS table");
    assert.equal(undone.table, null);
  } finally { await pg.close(); }
});

test('reader checks project and byte identity, rejects missing parts, retries and shares a verified private copy', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'test-seed-remote-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const filename = path.join(dir, 'test.sqlite');
  const sqlite = new DatabaseSync(filename);
  sqlite.exec("CREATE TABLE example AS SELECT 'private test' AS item");
  sqlite.close();
  const bytes = await fs.readFile(filename), archive = gzipSync(bytes);
  const sha = createHash('sha256').update(bytes).digest('hex');
  const project = 'a'.repeat(20), url = `https://${project}.supabase.co`;
  const env = { SEED_RESEARCH_SNAPSHOT_SHA256: sha, SEED_RESEARCH_PROJECT_REF: project,
    PRODUCT_SUPABASE_URL: url, PRODUCT_SUPABASE_SERVICE_ROLE_KEY:'test-key' };
  let rows = [], calls = 0;
  const fake = { schema(s) { assert.equal(s, 'public'); return this; }, from(s) { assert.equal(s,'seed_research_parts'); return this; },
    select() {return this;}, eq(name, value) {assert.equal(name,'snapshot_sha256'); assert.equal(value,sha); return this;},
    order() {return this;}, async range(a, b) { calls++; return { data:rows.slice(a,b+1) }; } };
  const read = createSeedDatabaseResolver({ getClient: () => fake, tempRoot: dir });
  assert.equal(await read({ ...env, PRODUCT_SUPABASE_URL:'https://another-project.supabase.co' }),null);
  assert.equal(await read({ ...env, PRODUCT_SUPABASE_URL:'', SUPABASE_URL:url }),null);
  assert.equal(calls, 0);
  const hex = b => '\\x' + b.toString('hex');
  rows = [{ part_no:1, payload:hex(archive) }];
  await assert.rejects(read(env), /Invalid snapshot part/);
  rows = [{ part_no:0, payload:hex(gzipSync(Buffer.from('wrong bytes'))) }];
  await assert.rejects(read(env), /identity mismatch/);
  rows = Array.from({length:5}, (_,i) => ({ part_no:i,
    payload:hex(archive.subarray(Math.floor(i*archive.length/5),Math.floor((i+1)*archive.length/5))) }));
  const prior = calls;
  const [a,b] = await Promise.all([read(env), read(env)]);
  assert.equal(a,b);
  assert.deepEqual(await fs.readFile(a),bytes);
  assert.equal((await fs.stat(a)).mode & 0o777,0o600);
  // One concurrent wave of page reads, not one round trip per page.
  assert.equal(calls-prior,12);
});

test('reader assembles a snapshot that needs more than one wave of pages', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'test-seed-waves-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const filename = path.join(dir, 'test.sqlite');
  const sqlite = new DatabaseSync(filename);
  sqlite.exec("CREATE TABLE example AS SELECT 'private test' AS item");
  sqlite.close();
  const bytes = await fs.readFile(filename), archive = gzipSync(bytes);
  const sha = createHash('sha256').update(bytes).digest('hex');
  const project = 'b'.repeat(20);
  const env = { SEED_RESEARCH_SNAPSHOT_SHA256: sha, SEED_RESEARCH_PROJECT_REF: project,
    PRODUCT_SUPABASE_URL: `https://${project}.supabase.co`, PRODUCT_SUPABASE_SERVICE_ROLE_KEY:'test-key' };
  const count = 30, hex = b => '\\x' + b.toString('hex');
  const rows = Array.from({length:count}, (_,i) => ({ part_no:i,
    payload:hex(archive.subarray(Math.floor(i*archive.length/count),Math.floor((i+1)*archive.length/count))) }));
  let inFlight = 0, peak = 0;
  const fake = { schema() { return this; }, from() { return this; }, select() { return this; }, eq() { return this; }, order() { return this; },
    async range(a, b) { inFlight++; peak = Math.max(peak, inFlight); await new Promise(r => setImmediate(r)); inFlight--; return { data:rows.slice(a,b+1) }; } };
  const read = createSeedDatabaseResolver({ getClient: () => fake, tempRoot: dir });
  assert.deepEqual(await fs.readFile(await read(env)), bytes);
  assert.equal(peak, 12);
});
