// WP-V5-016 acceptance (2) — round trip: NL → IR → executor.
//
// The compiler is only useful if what it emits RUNS. Every PHRASEBOOK /
// FILTER_LIST / SEQUENCE golden is executed against the WP-V5-015 fake
// PostgREST client, which composes and evaluates the same filters, embeds and
// `in.()` lists production would. A field the executor's allowlist rejects, a
// dotted hop it does not know, a source it cannot scope — all of those fail
// HERE rather than in front of a user.
//
// tests/query-exec/ is read-only to this packet; nothing in it is modified.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { compile } = require('../../lib/query-nl');
const { execute } = require('../../lib/query-exec');
const { FakeRest } = require('../query-exec/fake-client');
const fixtures = require('../query-exec/fixtures');
const { ANSWERABLE } = require('./golden-fixtures');

const EXECUTABLE_KINDS = ['PHRASEBOOK', 'FILTER_LIST', 'SEQUENCE'];

function client() {
  return new FakeRest(fixtures.build());
}

test('round trip: every PHRASEBOOK / FILTER_LIST / SEQUENCE golden executes', async (t) => {
  const c = client();
  const ran = [];

  for (const fx of ANSWERABLE.filter((f) => EXECUTABLE_KINDS.includes(f.expect_kind))) {
    await t.test(`#${fx.n} ${fx.expect_kind} executes`, async () => {
      const r = await compile(fx.question, { cache: false });
      assert.equal(r.ok, true);

      const payload = await execute(r.ir, { client: c, release_id: fixtures.RELEASE_ID });

      assert.equal(payload.kind, fx.expect_kind);
      assert.ok(Array.isArray(payload.rows), 'result carries a rows page');
      assert.ok(payload.coverage, 'result carries the coverage block (III.0)');
      assert.ok(payload.release, 'result carries the release stamp');
      assert.deepEqual(payload.compiled_query, r.ir, 'the compiled-query echo is the IR the compiler emitted');
      ran.push(fx.n);
    });
  }

  assert.equal(ran.length, 23, 'all 23 executable goldens must round-trip');
});

test('round trip: AGGREGATE goldens execute when the stat is published', async () => {
  const c = client();
  // The WP-V5-015 fixture publishes exclusivity_grant_rate; golden #15 targets it.
  const r = await compile('What share of processes granted exclusivity?', { cache: false });
  assert.equal(r.ir.aggregate.stat_key, 'exclusivity_grant_rate');

  const payload = await execute(r.ir, { client: c, release_id: fixtures.RELEASE_ID });
  assert.equal(payload.kind, 'AGGREGATE');
  assert.ok(payload.release);
});

test('round trip: concept_ref emission expands server-side and runs', async () => {
  const c = client();
  const r = await compile('How do people phrase turning down exclusivity?', {
    cache: false,
    emit: 'concept_ref',
  });

  assert.equal(r.ir.concept_ref, 'exclusivity_declined');
  assert.equal(r.ir.select, undefined, 'concept_ref and select are mutually exclusive');
  assert.equal(r.compilation.emit, 'concept_ref');

  const payload = await execute(r.ir, { client: c, release_id: fixtures.RELEASE_ID });
  assert.equal(payload.concept.key, 'exclusivity_declined');
  assert.ok(payload.rows.length > 0, 'the flagship query returns cited rows');
  for (const row of payload.rows) {
    assert.ok(row.citation, 'every phrasebook row carries a citation object');
  }
});

test('round trip: a SEQUENCE concept cannot emit concept_ref, and says so', async () => {
  const r = await compile('Find a process that paused for months then restarted.', {
    cache: false,
    emit: 'concept_ref',
  });
  assert.equal(r.compilation.emit, 'inline');
  assert.match(r.compilation.emit_note, /no select clause to expand/);
  assert.equal(r.ir.kind, 'SEQUENCE');
});

test('round trip: the TEXT_SEARCH offer on a refusal is itself executable', async () => {
  const c = client();
  const r = await compile('Which deals involved bad-faith negotiation?', { cache: false });
  assert.equal(r.ok, false);

  const payload = await execute(r.failure.text_search_offer, { client: c, release_id: fixtures.RELEASE_ID });
  assert.equal(payload.kind, 'TEXT_SEARCH');
  assert.ok(payload.rows, 'the fallback lane returns a page, labelled as text search');
});
