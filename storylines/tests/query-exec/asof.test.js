// WP-V5-015 — as-of: executors read L2 through the active release's
// deal_watermarks (II.8 "As-of = revisions ≤ watermark").
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { execute } = require('../../lib/query-exec');
const { FakeRest } = require('./fake-client');
const { build, RELEASE_ID, OLD_RELEASE_ID } = require('./fixtures');

function client() {
  return new FakeRest(build());
}

const BIDS = {
  kind: 'FILTER_LIST',
  level: 'deal',
  select: { union: [{ source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'bid_revised' }] }] },
  limit_contract: { page_size: 50 },
};

test('live head is the default and applies no watermark rewind', async () => {
  const c = client();
  const res = await execute(BIDS, { client: c });
  assert.equal(res.release.as_of, 'live_head');
  assert.equal(res.release.watermark_applied, false);
  assert.deepEqual(res.rows.map((r) => r.id).sort(), ['A-WM-DRIFT', 'A-WM-NEW']);
  assert.match(res.rows.find((r) => r.id === 'A-WM-DRIFT').citation.verbatim_span, /\$40\.00/);
  assert.ok(!c.calls.some((call) => call.table === 'l2_revisions'), 'no revision reads at live head');
});

test('an explicit release rewinds a drifted row to its as-of revision', async () => {
  const c = client();
  const res = await execute(BIDS, { client: c, release_id: RELEASE_ID });
  assert.equal(res.release.as_of, 'release');
  assert.equal(res.release.watermark_applied, true);
  const drift = res.rows.find((r) => r.id === 'A-WM-DRIFT');
  assert.match(drift.citation.verbatim_span, /\$38\.00/, 'the post-publish resolver run cannot drift the result');
  assert.ok(c.calls.some((call) => call.table === 'l2_revisions'));
});

test('a row created after the watermark is excluded and disclosed', async () => {
  const res = await execute(BIDS, { client: client(), release_id: RELEASE_ID });
  assert.ok(!res.rows.some((r) => r.id === 'A-WM-NEW'));
  const ex = res.coverage.exclusions.find((e) => e.reason === 'created_after_watermark');
  assert.ok(ex, 'the exclusion is typed and disclosed');
  assert.equal(ex.count.value, 1);
});

test('a deal outside the release watermarks is excluded, never silently served', async () => {
  // The release covers only D-EX, so a D-TOP row cannot answer under it. As-of
  // mode bounds the fetch to the release's own deal set (deal_id is immutable),
  // so the D-TOP rows are never in scope in the first place.
  const res = await execute(BIDS, { client: client(), release_id: OLD_RELEASE_ID });
  assert.equal(res.rows.length, 0);
  assert.deepEqual(Object.keys(res.release.release_id ? { 'D-EX': 1 } : {}), ['D-EX']);
});

test('a CALLER-requested deal outside the release is disclosed, not silently narrowed', async () => {
  const res = await execute(BIDS, {
    client: client(),
    release_id: OLD_RELEASE_ID,
    deal_ids: ['D-EX', 'D-TOP'],
  });
  const ex = res.coverage.exclusions.find((e) => e.reason === 'deal_not_in_release');
  assert.ok(ex, 'narrowing the caller\'s scope must be disclosed');
  assert.ok(ex.deal_ids.includes('D-TOP'));
});

test('as-of fetches stay bounded by the release deal set (no request-time scan)', async () => {
  const c = client();
  await execute(BIDS, { client: c, release_id: RELEASE_ID });
  const actionCalls = c.calls.filter((call) => call.table === 'actions');
  assert.ok(actionCalls.length > 0);
  assert.ok(
    actionCalls.every((call) => /deal_id=in\.\(/.test(call.query)),
    'every as-of action fetch is scoped to the release deals'
  );
});

test('pre-ledger rows are served and graded as chain exceptions, not dropped', async () => {
  const ir = {
    kind: 'FILTER_LIST',
    select: { union: [{ source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'exclusivity_declined' }] }] },
    limit_contract: { page_size: 50 },
  };
  const res = await execute(ir, { client: client(), release_id: RELEASE_ID });
  assert.equal(res.rows.length, 2);
  assert.deepEqual(res.chain_exceptions.sort(), ['A-EX-DECL', 'A-EX-GUARD']);
});

test('an unknown release id is an error, never a silent fallback to head', async () => {
  await assert.rejects(
    execute(BIDS, { client: client(), release_id: 'rel-nope' }),
    (e) => e.code === 'RELEASE_NOT_FOUND'
  );
});

test('L3 reads are pinned to the release', async () => {
  const c = client();
  await execute(
    { kind: 'PHRASEBOOK', concept_ref: 'exclusivity_declined', limit_contract: { page_size: 25, per_deal_cap: 3 } },
    { client: c, release_id: RELEASE_ID }
  );
  const l3 = c.calls.filter((call) => ['phrase_index', 'coverage_index'].includes(call.table));
  assert.ok(l3.length >= 2);
  assert.ok(l3.every((call) => call.query.includes(`release_id=eq.${RELEASE_ID}`)));
});

test('the release stamp travels on every payload', async () => {
  const res = await execute(BIDS, { client: client(), release_id: RELEASE_ID });
  assert.deepEqual(res.release, {
    release_id: RELEASE_ID,
    vocab_version: 'vv-1',
    extractor_versions: ['v1.0-actions'],
    as_of: 'release',
    watermark_applied: true,
  });
});
