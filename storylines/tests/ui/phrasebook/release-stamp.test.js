// Gate-review M2 follow-up — release resolution + display formatting.
// Fixture-driven over a tiny in-memory fake client (no DB), mirroring the
// contract lib/server/phrasebook-data.js and lib/server/library-data.js rely
// on: resolve the LATEST releases row dynamically (never hardcoded).

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { resolveLatestReleaseStamp, shortReleaseId, formatReleaseLabel } = require('../../../lib/storylines/release-stamp');

function fakeClient(rows) {
  return {
    async selectAll(table, query) {
      assert.equal(table, 'releases');
      assert.match(query, /order=created_at\.asc/);
      return rows;
    },
  };
}

test('resolveLatestReleaseStamp: empty releases table -> live_head, never throws', async () => {
  const stamp = await resolveLatestReleaseStamp(fakeClient([]));
  assert.equal(stamp.as_of, 'live_head');
  assert.equal(stamp.release_id, null);
  assert.equal(stamp.ordinal, null);
});

test('resolveLatestReleaseStamp: picks the LAST row (ascending order) as latest, ordinal = count', async () => {
  const rows = [
    { release_id: 'rel-1', created_at: '2026-07-01T00:00:00Z' },
    { release_id: 'rel-2', created_at: '2026-07-10T00:00:00Z' },
    { release_id: 'rel-3', created_at: '2026-07-25T00:00:00Z' },
  ];
  const stamp = await resolveLatestReleaseStamp(fakeClient(rows));
  assert.equal(stamp.release_id, 'rel-3');
  assert.equal(stamp.ordinal, 3);
  assert.equal(stamp.total, 3);
  assert.equal(stamp.as_of, 'release');
});

test('shortReleaseId truncates to 8 chars; null in, null out', () => {
  assert.equal(shortReleaseId('8b805e04-98d7-4cbf-91db-ddd0695218c2'), '8b805e04');
  assert.equal(shortReleaseId(null), null);
});

test('formatReleaseLabel: pinned release names the ordinal, short id, and published date', () => {
  const label = formatReleaseLabel({
    release_id: '8b805e04-98d7-4cbf-91db-ddd0695218c2',
    created_at: '2026-07-25T12:00:00Z',
    ordinal: 3,
    as_of: 'release',
  });
  assert.match(label, /release 3/);
  assert.match(label, /8b805e04/);
  assert.match(label, /2026-07-25/);
  assert.match(label, /^as-of:/);
});

test('formatReleaseLabel: live head names itself distinctly, never impersonates a pin', () => {
  const label = formatReleaseLabel({ release_id: null, as_of: 'live_head' });
  assert.match(label, /live head/);
  assert.doesNotMatch(label, /release \d/);
});
