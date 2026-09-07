'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { revisionParents, analyseRevisionLineage, currentRevision }
  = require('../lib/storylines/revision-lineage');

const base = { revision_id: 'revision:base', candidate_id: 'candidate:one' };
const first = { revision_id: 'revision:first', candidate_id: 'candidate:one',
  prior_revision_id: base.revision_id };
const second = { revision_id: 'revision:second', candidate_id: 'candidate:one',
  prior_revision_id: base.revision_id };
const merged = { revision_id: 'revision:merged', candidate_id: 'candidate:one',
  prior_revision_ids: [first.revision_id, second.revision_id] };

test('legacy and parent-set revisions produce one exact current leaf', () => {
  assert.deepEqual(revisionParents(base), []);
  assert.deepEqual(revisionParents(first), [base.revision_id]);
  assert.deepEqual(revisionParents(merged), [first.revision_id, second.revision_id]);
  const analysed = analyseRevisionLineage([base, first, second, merged], 'candidate:one');
  assert.deepEqual(analysed.bases, [base]);
  assert.deepEqual(analysed.leaves, [merged]);
  assert.equal(currentRevision([base, first, second, merged], 'candidate:one'), merged);
});

test('parent sets fail closed', () => {
  for (const changed of [
    { ...merged, prior_revision_ids: [second.revision_id, first.revision_id] },
    { ...merged, prior_revision_ids: [first.revision_id, first.revision_id] },
    { ...merged, prior_revision_id: first.revision_id },
    { ...merged, prior_revision_ids: [] }
  ]) assert.throws(() => revisionParents(changed), /REVISION_LINEAGE_INVALID/);
});

test('missing, foreign and cyclic parents fail closed', () => {
  assert.throws(() => analyseRevisionLineage([base, { ...merged,
    prior_revision_ids: ['revision:missing'] }], 'candidate:one'), /REVISION_LINEAGE_INVALID/);
  const foreign = { revision_id: 'revision:foreign', candidate_id: 'candidate:other' };
  assert.throws(() => analyseRevisionLineage([base, foreign, { ...first,
    prior_revision_id: foreign.revision_id }], 'candidate:one'), /REVISION_LINEAGE_INVALID/);
  const cycleA = { revision_id: 'revision:a', candidate_id: 'candidate:one',
    prior_revision_id: 'revision:b' };
  const cycleB = { revision_id: 'revision:b', candidate_id: 'candidate:one',
    prior_revision_id: 'revision:a' };
  assert.throws(() => analyseRevisionLineage([base, cycleA, cycleB], 'candidate:one'),
    /REVISION_LINEAGE_INVALID/);
});

test('competing legacy leaves remain ambiguous', () => {
  const analysed = analyseRevisionLineage([base, first, second], 'candidate:one');
  assert.equal(analysed.leaves.length, 2);
  assert.equal(currentRevision([base, first, second], 'candidate:one'), null);
});
