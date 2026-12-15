const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

test('release lookup migration survives restart, denies browser roles and rolls back without changing workspaces', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-release-locator-pg-'));
  let database = new PGlite(directory);
  t.after(async () => { await database.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const sql = name => fs.readFileSync(path.join(__dirname, '..', 'migrations', name), 'utf8');
  const up = sql('20260906045108_storyline_release_read_locator.sql');
  const down = sql('20260906045108_storyline_release_read_locator_down');
  await database.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await database.exec(sql('20260905135935_phase1b_review_store.sql'));
  for (const id of ['one', 'two', 'three']) {
    const state = { schema: 'storylines-phase1b-review-store/1.0.0',
      analysis_snapshot: { analysis_snapshot_id: id, transaction_id: 'transaction' },
      releases: { duplicate: {}, ...(id === 'one' ? { selected: {} } : {}) } };
    await database.query('insert into public.storyline_review_workspaces (workspace_key, analysis_snapshot_id, transaction_id, state) values ($1,$1,$2,$3)',
      [id, 'transaction', JSON.stringify(state)]);
  }
  const rows = async () => (await database.query('select analysis_snapshot_id, version, md5(state::text) as checksum from public.storyline_review_workspaces order by analysis_snapshot_id')).rows;
  const before = await rows();
  await database.exec(up);
  await database.close();
  database = new PGlite(directory);
  assert.deepEqual(await rows(), before);
  const lookup = id => database.query('select analysis_snapshot_id, version, state from public.storyline_review_workspace_by_release($1)', [id]);
  await database.exec('set role service_role');
  const selected = await lookup('selected');
  assert.deepEqual(selected.rows.map(row => row.analysis_snapshot_id), ['one']);
  assert.equal((await lookup('duplicate')).rows.length, 2);
  assert.equal((await lookup('missing')).rows.length, 0);
  await database.exec('reset role');
  for (const role of ['anon', 'authenticated']) {
    await database.exec(`set role ${role}`);
    await assert.rejects(lookup('selected'), /permission denied for function/);
    await database.exec('reset role');
  }
  await database.exec(down);
  const removed = (await database.query("select to_regprocedure('public.storyline_review_workspace_by_release(text)') as fn, to_regclass('public.storyline_review_workspaces_releases_gin') as idx")).rows[0];
  assert.deepEqual(removed, { fn: null, idx: null });
  assert.deepEqual(await rows(), before);
  await database.exec(up);
  assert.equal((await lookup('selected')).rows.length, 1);
  assert.deepEqual(await rows(), before);
});
