'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { gzipSync } = require('node:zlib');
const test = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const { createSeedDatabaseResolver } = require('../lib/research/seed-database');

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
  assert.equal(calls-prior,2);
});
