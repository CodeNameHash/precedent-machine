// WP-V5-015 — span dedup: the track_phases borrowed-citation case.
//
// The publisher found topping_bid/Metsera reporting published=6 replayed=7 in
// EVERY release including one minutes old — impossible as real drift. The
// concept's 7th match is a track_phases row whose citation is borrowed from its
// start_action, so it carries the SAME span as the action row the other branch
// matched. Three separate bugs hid behind that one cell:
//   1. the drift verifier compared a deduped count against a raw baseline;
//   2. the executor's dedup was GLOBAL across deals, so a deal's answer changed
//      depending on which other deals were in scope;
//   3. the verifier applied the phrasebook dedup to concepts whose compiled
//      predicate is a FILTER_LIST, which does not dedup at all.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { execute } = require('../../lib/query-exec');
const { dedupBySpan, defaultSpanHash } = require('../../lib/query-exec/kinds/phrasebook');
const { FakeRest } = require('./fake-client');
const { build, RELEASE_ID } = require('./fixtures');

function client() {
  return new FakeRest(build());
}

const TWIN = {
  kind: 'PHRASEBOOK',
  concept_ref: 'borrowed_citation_twin',
  limit_contract: { page_size: 100, per_deal_cap: 100 },
};

const TWIN_AS_FILTER_LIST = {
  kind: 'FILTER_LIST',
  concept_ref: 'filter_list_concept',
  limit_contract: { page_size: 100 },
};

test('a track_phases row borrowing its action citation collapses against that action', async () => {
  const res = await execute(TWIN, { client: client(), release_id: RELEASE_ID });
  // The actions branch matches A-EX-DECL and A-EX-GUARD; the track_phases
  // branch matches TP-TOPPING, which borrows A-EX-DECL's span.
  assert.equal(res.coverage.pre_dedup_matched.value, 3, 'three raw matches');
  assert.equal(res.rows.length, 2, 'the phase row collapses into its action');
  assert.equal(res.coverage.dedup_collapsed.value, 1);
  assert.ok(!res.rows.some((r) => r.source === 'track_phases'));
});

test('the collapsed row is explained as a structural borrowed citation', async () => {
  const res = await execute(TWIN, { client: client(), release_id: RELEASE_ID });
  assert.equal(res.dedup.rows.length, 1);
  const c = res.dedup.rows[0];
  assert.equal(c.id, 'TP-TOPPING');
  assert.equal(c.source, 'track_phases');
  assert.equal(c.reason, 'borrowed_citation', 'not a mystery duplicate — a non-span-bearing row');
  assert.equal(c.borrowed_from, 'track_phases.start_action');
  assert.equal(c.collapsed_into, 'A-EX-DECL');
  assert.deepEqual(res.dedup.by_reason, { borrowed_citation: 1 });
});

test('the raw count is disclosed alongside the served count (releases publish raw)', async () => {
  const res = await execute(TWIN, { client: client(), release_id: RELEASE_ID });
  assert.equal(res.coverage.pre_dedup_matched.unit, 'count');
  assert.equal(res.coverage.dedup_collapsed.unit, 'count');
  assert.equal(
    res.coverage.pre_dedup_matched.value - res.coverage.dedup_collapsed.value,
    res.coverage.matched.value,
    'raw - collapsed == served: the delta is always accounted for'
  );
  assert.ok(res.coverage.exclusions.some((e) => e.reason === 'duplicate_span_collapsed'));
});

test('a FILTER_LIST concept over the same union does NOT dedup', async () => {
  const res = await execute(TWIN_AS_FILTER_LIST, { client: client(), release_id: RELEASE_ID });
  assert.equal(res.rows.length, 3, 'only PHRASEBOOK dedups on span_hash (II.7)');
  assert.ok(res.rows.some((r) => r.source === 'track_phases'));
});

test('dedup is scoped PER DEAL: the same span in two deals is two examples', () => {
  const rows = [
    { id: 'A1', source: 'actions', deal_id: 'D-1', citation: { verbatim_span: 'identical boilerplate sentence' } },
    { id: 'A2', source: 'actions', deal_id: 'D-2', citation: { verbatim_span: 'identical boilerplate sentence' } },
  ];
  const { kept, collapsed } = dedupBySpan(rows);
  assert.equal(kept.length, 2, 'different deals, different citations');
  assert.equal(collapsed.length, 0);
});

test('dedup within one deal still collapses the twin', () => {
  const rows = [
    { id: 'A1', source: 'actions', deal_id: 'D-1', citation: { verbatim_span: 'the same quote' } },
    { id: 'P1', source: 'positions', deal_id: 'D-1', citation: { verbatim_span: 'the same quote', borrowed_from: 'positions.action' } },
  ];
  const { kept, collapsed } = dedupBySpan(rows);
  assert.equal(kept.length, 1);
  assert.equal(collapsed[0].reason, 'borrowed_citation');
});

test('a row with no span is kept — absence is never hashed into one bucket', () => {
  const rows = [
    { id: 'A1', source: 'actions', deal_id: 'D-1', citation: { verbatim_span: null } },
    { id: 'A2', source: 'actions', deal_id: 'D-1', citation: { verbatim_span: undefined } },
    { id: 'A3', source: 'actions', deal_id: 'D-1', citation: {} },
  ];
  const { kept, collapsed } = dedupBySpan(rows);
  assert.equal(kept.length, 3, 'null/undefined/missing spans all survive');
  assert.equal(collapsed.length, 0);
  // and hashing them WOULD have collapsed them, which is the bug being pinned
  assert.equal(defaultSpanHash(undefined), defaultSpanHash(''));
});

test('the corpus-wide answer equals the per-deal answer for the twin concept', async () => {
  const wide = await execute(TWIN, { client: client(), release_id: RELEASE_ID });
  const perDeal = await execute(TWIN, { client: client(), release_id: RELEASE_ID, deal_ids: ['D-EX'] });
  const wideForDeal = wide.rows.filter((r) => r.deal_id === 'D-EX').length;
  assert.equal(wideForDeal, perDeal.rows.length, 'scope-independent by construction');
});

test('the verifier and the executor share ONE dedup implementation', () => {
  // The regression that produced three phantom drift reports was a mirrored
  // re-implementation. scripts/publish/verify-serving.js must import this one.
  const fs = require('node:fs');
  const path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'publish', 'verify-serving.js'), 'utf8');
  assert.match(src, /require\('\.\.\/\.\.\/lib\/query-exec\/kinds\/phrasebook'\)/);
  assert.match(src, /dedupBySpan/);
  assert.ok(!/function dedupedCount/.test(src), 'no local re-implementation');
});
