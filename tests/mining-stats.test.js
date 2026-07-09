// WP5: MAD statistics — spec formula |v − median| / MAD > 3.5, with the
// scaled-meanAD fallback when MAD collapses to 0.

const test = require('node:test');
const assert = require('node:assert');
const { median, mad, robustZ, summarize, tercileCuts, assignTercile } = require('../lib/mining/stats');

test('median: odd, even, empty', () => {
  assert.strictEqual(median([3, 1, 2]), 2);
  assert.strictEqual(median([1, 2, 3, 4]), 2.5);
  assert.strictEqual(median([]), null);
});

test('mad matches hand-computed value', () => {
  // values: 1,1,2,2,4,7 → median 2; |v-2| = 1,1,0,0,2,5 → median 1
  assert.strictEqual(mad([1, 1, 2, 2, 4, 7]), 1);
});

test('robustZ flags per spec formula', () => {
  const values = [10, 11, 12, 11, 10, 12, 11, 50];
  const s = summarize(values);
  assert.strictEqual(s.median, 11);
  assert.strictEqual(s.mad, 1);
  const z = robustZ(50, s.median, s.mad, s.meanAd);
  assert.strictEqual(z, 39);
  assert.ok(z > 3.5);
  assert.ok(robustZ(12, s.median, s.mad, s.meanAd) <= 3.5);
});

test('robustZ falls back to scaled meanAD when MAD is 0', () => {
  // >half the values identical → MAD 0, but dispersion exists.
  const values = [5, 5, 5, 5, 5, 100];
  const s = summarize(values);
  assert.strictEqual(s.mad, 0);
  const z = robustZ(100, s.median, s.mad, s.meanAd);
  assert.ok(z > 3.5, `expected fallback z > 3.5, got ${z}`);
});

test('robustZ returns null when there is no dispersion at all', () => {
  const s = summarize([7, 7, 7]);
  assert.strictEqual(robustZ(7, s.median, s.mad, s.meanAd), null);
});

test('terciles split and label, unknown for null', () => {
  const cuts = tercileCuts([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.strictEqual(assignTercile(1, cuts), 'bottom');
  assert.strictEqual(assignTercile(5, cuts), 'middle');
  assert.strictEqual(assignTercile(9, cuts), 'top');
  assert.strictEqual(assignTercile(null, cuts), 'unknown');
  assert.strictEqual(tercileCuts([1, 2]), null);
});
