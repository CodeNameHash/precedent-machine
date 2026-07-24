// WP-V5-014 — the release watermark as-of law and the idempotency contract
// (II.8: as-of = revisions ≤ watermark; releases are append-only rows).

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { computeWatermarks, publishContentHash, releaseDecision, checkAsOfLaw } = require('../../lib/publish/release');
const { applyWatermark } = require('../../lib/query-exec/asof');
const { FakeRest } = require('../query-exec/fake-client');
const { planPublish } = require('../../lib/publish');
const { loadStatRegistry } = require('../../lib/resolve/comparability');
const { makeLedger, makeTables, REVISIONS, DEALS } = require('./fixtures');

const registry = loadStatRegistry();
const DEAL_IDS = DEALS.map((d) => d.deal_id);

/** The publisher's own attribution pass, mirrored (lib/publish/load.js). */
function attribute(revisions, actions) {
  const dealOfAction = new Map(actions.map((a) => [String(a.id), a.deal_id]));
  return revisions.map((r) => {
    if (r.deal_id || r.table_name === 'deals_local') return r;
    const ref = r.action_id || r.from_action_id;
    return ref && dealOfAction.has(String(ref)) ? { ...r, deal_id: dealOfAction.get(String(ref)) } : r;
  });
}

test('the watermark is the MAX l2_revisions id per deal', () => {
  const l = makeLedger();
  const { watermarks } = computeWatermarks(attribute(REVISIONS, l.actions), DEAL_IDS);
  assert.equal(watermarks['D-ONE'], 9, 'the join-table revision counts toward D-ONE');
  assert.equal(watermarks['D-TWO'], 8);
});

test('a revision with no deal_id in its row is NOT silently dropped', () => {
  const l = makeLedger();
  const raw = computeWatermarks(REVISIONS, DEAL_IDS);
  assert.equal(raw.unattributed.length, 1, 'unattributed revisions are reported, never ignored');
  const fixed = computeWatermarks(attribute(REVISIONS, l.actions), DEAL_IDS);
  assert.equal(fixed.unattributed.length, 0);
  assert.ok(fixed.watermarks['D-ONE'] > raw.watermarks['D-ONE'], 'attribution raises the watermark to the true head');
});

test('every deal in the corpus appears in the watermark map, even with no revisions', () => {
  const { watermarks } = computeWatermarks([], DEAL_IDS);
  assert.deepEqual(Object.keys(watermarks).sort(), [...DEAL_IDS].sort());
  for (const d of DEAL_IDS) assert.equal(watermarks[d], 0);
});

test('as-of law: at publish time no revision sits above its deal watermark', () => {
  const l = makeLedger();
  const revs = attribute(REVISIONS, l.actions);
  const { watermarks } = computeWatermarks(revs, DEAL_IDS);
  const law = checkAsOfLaw(watermarks, revs);
  assert.equal(law.ok, true);
  for (const d of law.per_deal) assert.equal(d.revisions_above_watermark, false);
});

test('as-of law FAILS visibly when the resolver moves past the watermark', () => {
  const l = makeLedger();
  const revs = attribute(REVISIONS, l.actions);
  const { watermarks } = computeWatermarks(revs, DEAL_IDS);
  const later = [...revs, { id: 999, table_name: 'actions', row_id: 'a1', row_version: 2, deal_id: 'D-ONE' }];
  const law = checkAsOfLaw(watermarks, later);
  assert.equal(law.ok, false);
  assert.equal(law.per_deal.find((d) => d.deal_id === 'D-ONE').revisions_above_watermark, true);
});

test('replaying the watermark through query-exec reproduces the published row set', async () => {
  const l = makeLedger();
  const revs = attribute(REVISIONS, l.actions);
  const { watermarks } = computeWatermarks(revs, DEAL_IDS);
  const client = new FakeRest(makeTables());
  const release = { release_id: 'r1', deal_watermarks: watermarks, watermark_applied: true, as_of: 'release' };
  for (const dealId of DEAL_IDS) {
    const live = l.byDeal.get(dealId).actions;
    const asOf = await applyWatermark(client, 'actions', live, release, (r) => r.deal_id);
    assert.deepEqual(
      asOf.rows.map((r) => String(r.id)).sort(),
      live.map((r) => String(r.id)).sort(),
      `${dealId}: revisions ≤ watermark reproduce the published state`
    );
    assert.equal(asOf.excluded.length, 0, `${dealId}: nothing created after the watermark`);
    assert.equal(asOf.rewound.length, 0, `${dealId}: live state IS the as-of state at publish time`);
  }
});

test('a row created ABOVE the watermark is excluded from the as-of view, not served', async () => {
  const l = makeLedger();
  const client = new FakeRest(makeTables());
  // Watermark deliberately set below a5's revision (id 6).
  const release = { release_id: 'r1', deal_watermarks: { 'D-ONE': 5, 'D-TWO': 8 }, watermark_applied: true, as_of: 'release' };
  const live = l.byDeal.get('D-ONE').actions;
  const asOf = await applyWatermark(client, 'actions', live, release, (r) => r.deal_id);
  assert.equal(asOf.rows.some((r) => String(r.id) === 'a5'), false);
  assert.equal(asOf.excluded.find((e) => String(e.id) === 'a5').reason, 'created_after_watermark');
});

test('the content hash covers the L3 payload and the watermarks, not the run ids', () => {
  const p1 = planPublish(makeLedger(), { registry });
  const p2 = planPublish(makeLedger(), { registry });
  assert.equal(p1.content_hash, p2.content_hash);

  const moved = { ...p1, watermarks: { ...p1.watermarks, 'D-ONE': 999 } };
  assert.notEqual(publishContentHash(moved), p1.content_hash, 'a moved watermark changes the hash');

  const changed = { ...p1, agg_stats: p1.agg_stats.map((r, i) => (i ? r : { ...r, n: r.n + 1 })) };
  assert.notEqual(publishContentHash(changed), p1.content_hash, 'a changed stat changes the hash');
});

test('an unchanged re-run is a NO-OP and must NOT mint release 2', () => {
  const d = releaseDecision('abc', 'abc', { rowsPresent: true });
  assert.equal(d.action, 'noop');
  assert.equal(d.reason, 'unchanged_upstream');
});

test('a changed upstream mints a new release; a first publish mints release 1', () => {
  assert.equal(releaseDecision(null, 'abc', {}).action, 'mint');
  assert.equal(releaseDecision(null, 'abc', {}).reason, 'no_active_release');
  assert.equal(releaseDecision('abc', 'def', { rowsPresent: true }).action, 'mint');
  assert.equal(releaseDecision('abc', 'def', { rowsPresent: true }).reason, 'upstream_changed');
});

test('a crashed publish (release row present, L3 rows missing) rebuilds in place', () => {
  const d = releaseDecision('abc', 'abc', { rowsPresent: false });
  assert.equal(d.action, 'rebuild_in_place');
  assert.equal(d.reason, 'active_release_rows_missing');
});
