// WP-V5-015 — DEAL_VIEW executor: deal_summaries + the II.7 value envelope +
// the walk-back guarantee over basis_refs.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { execute } = require('../../lib/query-exec');
const { FakeRest } = require('./fake-client');
const { build, RELEASE_ID } = require('./fixtures');

function client() {
  return new FakeRest(build());
}

test('a published deal summary is served with its release stamp', async () => {
  const res = await execute({ kind: 'DEAL_VIEW', deal_id: 'D-EX' }, { client: client(), release_id: RELEASE_ID });
  assert.equal(res.published, true);
  assert.equal(res.rows.length, 1);
  assert.equal(res.release.release_id, RELEASE_ID);
  assert.equal(res.release.vocab_version, 'vv-1');
  assert.deepEqual(res.release.extractor_versions, ['v1.0-actions']);
});

test('the II.7 value envelope validates: typed numbers with resolvable basis_refs', async () => {
  const res = await execute({ kind: 'DEAL_VIEW', deal_id: 'D-EX' }, { client: client(), release_id: RELEASE_ID });
  assert.equal(res.envelope_valid, true);
  assert.deepEqual(res.envelope_errors, []);
  assert.deepEqual(res.basis_refs_unresolved, []);
  assert.ok(res.basis_refs_checked.value >= 2);
  assert.deepEqual(res.basis_inputs.map((i) => i.id), ['P-EX-1']);
});

test('a bare numeric in a payload fails the envelope check (IV.5 rule 1)', async () => {
  const res = await execute({ kind: 'DEAL_VIEW', deal_id: 'D-EX2' }, { client: client(), release_id: RELEASE_ID });
  assert.equal(res.envelope_valid, false);
  assert.ok(res.envelope_errors.some((e) => /bare numeric/.test(e)));
});

test('an unresolvable basis_ref is reported, never dropped', async () => {
  const res = await execute({ kind: 'DEAL_VIEW', deal_id: 'D-EX2' }, { client: client(), release_id: RELEASE_ID });
  assert.deepEqual(res.basis_refs_unresolved, [{ table: 'positions', id: 'P-DOES-NOT-EXIST' }]);
  assert.ok(res.coverage.exclusions.some((e) => e.reason === 'basis_ref_unresolved'));
});

test('an unpublished deal returns a typed exclusion, not an empty silence', async () => {
  const res = await execute({ kind: 'DEAL_VIEW', deal_id: 'D-TOP' }, { client: client(), release_id: RELEASE_ID });
  assert.equal(res.published, false);
  assert.equal(res.rows.length, 0);
  const ex = res.coverage.exclusions[0];
  assert.equal(ex.reason, 'deal_summary_not_published');
  assert.deepEqual(ex.deal_ids, ['D-TOP']);
});

test('a summary from a different release is not served under this release', async () => {
  const res = await execute({ kind: 'DEAL_VIEW', deal_id: 'D-EX' }, { client: client(), release_id: 'rel-0000' });
  assert.equal(res.published, false);
});
