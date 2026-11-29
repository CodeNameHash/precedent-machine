// WP-V5-014 — the II.8 drift invariant: a release-stamped result must not move.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { compareReplay, summarizeReplay } = require('../../lib/publish/replay');

const cells = (o) => new Map(Object.entries(o));

test('a release that still answers what it published is stable', () => {
  const r = compareReplay(cells({ 'c|D-ONE': 3, 'c|D-TWO': 0 }), cells({ 'c|D-ONE': 3, 'c|D-TWO': 0 }));
  assert.equal(r.checked, 2);
  assert.equal(r.stable, 2);
  assert.deepEqual(r.drifted, []);
});

test('DRIFT DETECTION: a release-stamped count that moved is reported with its delta', () => {
  const r = compareReplay(cells({ 'c|D-ONE': 3 }), cells({ 'c|D-ONE': 1 }));
  assert.equal(r.drifted.length, 1);
  assert.deepEqual(r.drifted[0], { concept_key: 'c', deal_id: 'D-ONE', published: 3, replayed: 1, delta: -2 });
  assert.equal(r.stable, 0);
});

test('a concept that answers nothing today still counts as a drift when it published rows', () => {
  const r = compareReplay(cells({ 'c|D-ONE': 5 }), cells({ 'c|D-ONE': 0 }));
  assert.equal(r.drifted.length, 1);
  assert.equal(r.drifted[0].replayed, 0);
});

test('a cell the release never recorded is UNRECORDED, never a manufactured drift', () => {
  const r = compareReplay(cells({}), cells({ 'newconcept|D-ONE': 4 }));
  assert.equal(r.checked, 0);
  assert.deepEqual(r.drifted, []);
  assert.equal(r.unrecorded.length, 1);
  assert.equal(r.unrecorded[0].concept_key, 'newconcept');
});

test('the comparison can be scoped to one concept', () => {
  const published = cells({ 'a|D': 1, 'b|D': 1 });
  const replayed = cells({ 'a|D': 9, 'b|D': 9 });
  const r = compareReplay(published, replayed, { conceptFilter: 'a' });
  assert.equal(r.checked, 1);
  assert.equal(r.drifted.length, 1);
  assert.equal(r.drifted[0].concept_key, 'a');
});

test('drifted cells come back in a deterministic order', () => {
  const published = cells({ 'b|D2': 1, 'a|D1': 1, 'a|D2': 1 });
  const replayed = cells({ 'b|D2': 0, 'a|D1': 0, 'a|D2': 0 });
  const a = compareReplay(published, replayed).drifted.map((d) => `${d.concept_key}|${d.deal_id}`);
  const b = compareReplay(published, new Map([...replayed.entries()].reverse())).drifted.map(
    (d) => `${d.concept_key}|${d.deal_id}`
  );
  assert.deepEqual(a, b);
  assert.deepEqual(a, ['a|D1', 'a|D2', 'b|D2']);
});

test('the summary verdict is false as soon as ANY release drifts', () => {
  const clean = compareReplay(cells({ 'c|D': 1 }), cells({ 'c|D': 1 }));
  const dirty = compareReplay(cells({ 'c|D': 1 }), cells({ 'c|D': 2 }));
  assert.equal(summarizeReplay([clean, clean]).ok, true);
  const s = summarizeReplay([clean, dirty]);
  assert.equal(s.ok, false);
  assert.equal(s.releases, 2);
  assert.equal(s.releases_with_drift, 1);
  assert.equal(s.cells_drifted, 1);
  assert.equal(s.cells_checked, 2);
});
