'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { createSemanticEncoderIdentity } = require('../lib/storylines/ordinary-analysis-semantic-search');
const { createSemanticEmbeddingAuthority } = require('../lib/server/ordinary-analysis-semantic-embedding-provider');
const { createSupabaseSemanticEmbeddingJournal } = require('../lib/server/ordinary-analysis-semantic-journal');
const migration = fs.readFileSync(path.join(__dirname, '../supabase/migrations',
  '20260913104310_ordinary_semantic_embedding_journal.sql'), 'utf8');
function authority(overrides = {}) {
  return createSemanticEmbeddingAuthority({ purpose: 'QUERY_ENCODING', package_name: 'test',
    package_version: '1', encoder: createSemanticEncoderIdentity({ model: 'test', dimensions: 2 }),
    max_requests: 1, max_inputs: 1, max_input_bytes: 100,
    expires_at: '2099-01-01T00:00:00.000Z', ...overrides });
}
async function setup(t) {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.exec(migration);
  await db.exec('set role service_role');
  const allowed = {
    storyline_reserve_semantic_embedding: ['p_authority','p_reservation_id','p_request_digest','p_input_count','p_input_bytes'],
    storyline_finish_semantic_embedding: ['p_authority_id','p_reservation_id','p_state','p_detail'],
    storyline_inspect_semantic_embedding: ['p_authority_id']
  };
  const client = { async rpc(name, args) {
    const keys = allowed[name]; assert.ok(keys);
    try {
      const values = keys.map(key => typeof args[key] === 'object' ? JSON.stringify(args[key]) : args[key]);
      const row = await db.query(`select public.${name}(${keys.map((_, i) => `$${i + 1}`).join(',')}) as value`, values);
      return { data: row.rows[0].value, error: null };
    } catch (error) { return { data: null, error: { message: error.message } }; }
  } };
  return { db, client, journal: createSupabaseSemanticEmbeddingJournal({ client }) };
}
test('shared journal reserves before work, retains failed usage and refuses a competing request', async t => {
  const { journal, client } = await setup(t);
  const grant = authority();
  assert.equal((await journal.inspect(grant.authority_id)).request_count, 0);
  const other = createSupabaseSemanticEmbeddingJournal({ client });
  const input = { authority: grant, request_digest: 'a'.repeat(64), input_count: 1, input_bytes: 5 };
  const results = await Promise.allSettled([journal.reserve(input), other.reserve(input)]);
  assert.equal(results.filter(row => row.status === 'fulfilled').length, 1);
  assert.match(results.find(row => row.status === 'rejected').reason.message, /BUDGET_EXHAUSTED/);
  const reservation_id = results.find(row => row.status === 'fulfilled').value.reservation_id;
  assert.deepEqual(await other.inspect(grant.authority_id), { request_count: 1, input_count: 1,
    input_bytes: 5, unresolved_reservation_ids: [reservation_id] });
  await journal.fail({ authority_id: grant.authority_id, reservation_id, detail: { code: 'FAILED' } });
  assert.deepEqual(await other.inspect(grant.authority_id), { request_count: 1, input_count: 1,
    input_bytes: 5, unresolved_reservation_ids: [] });
  await assert.rejects(other.reserve(input), /BUDGET_EXHAUSTED/);
  await assert.rejects(journal.complete({ authority_id: grant.authority_id, reservation_id }), /JOURNAL_INVALID/);
});
test('shared journal enforces input and byte budgets and refuses expired authority', async t => {
  const { journal } = await setup(t);
  for (const grant of [authority({ max_requests: 5 }), authority({ max_requests: 5, max_inputs: 5, max_input_bytes: 5 })]) {
    const input = { authority: grant, request_digest: 'b'.repeat(64), input_count: 1, input_bytes: 5 };
    await journal.reserve(input);
    await assert.rejects(journal.reserve(input), /BUDGET_EXHAUSTED/);
  }
  await assert.rejects(journal.reserve({ authority: authority({ expires_at: '2000-01-01T00:00:00.000Z' }),
    request_digest: 'b'.repeat(64), input_count: 1, input_bytes: 1 }), /AUTHORITY_REQUIRED/);
});
test('journal is inaccessible to browser roles and exposes no delete permission', async t => {
  const { db } = await setup(t);
  const rows = (await db.query(`select relrowsecurity,
    has_table_privilege('anon',oid,'select,insert,update,delete') as anon,
    has_table_privilege('authenticated',oid,'select,insert,update,delete') as authenticated,
    has_table_privilege('service_role',oid,'delete') as deletion
    from pg_class where relname in ('storyline_semantic_embedding_authorities',
      'storyline_semantic_embedding_reservations')`)).rows;
  assert.equal(rows.length, 2);
  assert.ok(rows.every(row => row.relrowsecurity && !row.anon && !row.authenticated && !row.deletion));
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`set role ${role}`);
    await assert.rejects(db.query('select public.storyline_inspect_semantic_embedding($1)',
      [authority().authority_id]), /permission denied/);
  }
});
test('adapter refuses malformed or rebound reservation responses without retry', async () => {
  let requests = 0;
  const journal = createSupabaseSemanticEmbeddingJournal({ client: { async rpc() {
    requests += 1; return { data: { reservation_id: 'semantic-embedding-reservation:' + 'f'.repeat(64) } };
  } } });
  await assert.rejects(journal.reserve({ authority: authority(), request_digest: 'a'.repeat(64),
    input_count: 1, input_bytes: 5 }), /JOURNAL_INVALID/);
  assert.equal(requests, 1);
});
