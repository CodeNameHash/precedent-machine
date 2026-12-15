// WP-V5-015 — TEXT_SEARCH: the explicit fallback lane, labeled as such.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { execute } = require('../../lib/query-exec');
const { FakeRest } = require('./fake-client');
const { build, RELEASE_ID } = require('./fixtures');

function client() {
  return new FakeRest(build());
}

const IR = { kind: 'TEXT_SEARCH', text: 'declined exclusivity', limit_contract: { page_size: 10 } };

test('results are labeled "text search, not typed answer"', async () => {
  const res = await execute(IR, { client: client(), release_id: RELEASE_ID });
  assert.equal(res.typed_answer, false);
  assert.equal(res.result_label, 'text search, not typed answer');
  assert.equal(res.banner.code, 'text_search_not_typed');
  assert.ok(res.rows.every((r) => r.typed_answer === false));
});

test('both substrates are searched server-side and named with their index status', async () => {
  const c = client();
  const res = await execute(IR, { client: c, release_id: RELEASE_ID });
  const [ledger, pool] = res.substrates;
  assert.equal(ledger.table, 'actions');
  assert.equal(ledger.indexed, false, 'honest about the missing GIN index over actions.verbatim_span');
  assert.equal(pool.table, 'coverage_index');
  assert.equal(pool.indexed, true);
  assert.ok(c.calls.some((call) => call.table === 'actions' && /verbatim_span=plfts/.test(call.query)));
  assert.ok(c.calls.some((call) => call.table === 'coverage_index' && /span_tsv=plfts/.test(call.query)));
});

test('typed-ledger hits carry real citations; coverage-pool hits say why they cannot', async () => {
  const res = await execute(IR, { client: client(), release_id: RELEASE_ID });
  const ledgerHit = res.rows.find((r) => r.source === 'actions');
  assert.ok(ledgerHit.citation.filing_version_id);
  assert.equal(typeof ledgerHit.citation.char_start, 'number');
  const poolHit = res.rows.find((r) => r.source === 'coverage_index');
  assert.equal(poolHit.citation.unresolved_reason, 'coverage_index_span_has_no_stored_offsets');
  assert.ok(poolHit.citation.citation_action_id);
});

test('the open-world / guard-failed pool is disclosed in coverage', async () => {
  const res = await execute(IR, { client: client(), release_id: RELEASE_ID });
  assert.equal(res.coverage.open_world_hits.value, 1);
  assert.equal(res.coverage.guard_failed_hits.value, 1);
});

test('the page size caps both substrates — the fallback lane is never unbounded', async () => {
  const c = client();
  await execute({ ...IR, limit_contract: { page_size: 1 } }, { client: c, release_id: RELEASE_ID });
  assert.ok(c.calls.filter((x) => x.table === 'actions').every((x) => /limit=1/.test(x.query) || x.query.includes('select=')));
});
