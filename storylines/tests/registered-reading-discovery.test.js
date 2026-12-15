'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const runtime=require('../lib/server/registered-combined-reading-runtime');
const {DEFAULT_SEARCH_BINDINGS}=require('../lib/server/registered-combined-reading-search');
const {resolveLocalMeaningSelection}=require('../lib/server/local-combined-meaning-answer');

test('every registered search uses the canonical reader list, not exported constant names',()=>{
  for(const mapping of DEFAULT_SEARCH_BINDINGS){
    const registration=runtime.registeredReadingForRevision(mapping.reading_revision,mapping.registration_id);
    assert.equal(registration.registration_id,mapping.registration_id);
    assert.equal(registration.reading_revision,mapping.reading_revision);
    assert.deepEqual(resolveLocalMeaningSelection(mapping.reading_revision),{
      selection:runtime.selectionOf(registration),indexId:mapping.index_id});
  }
});

test('reader lookup refuses mismatched identities and cannot mutate the saved list',()=>{
  const mapping=DEFAULT_SEARCH_BINDINGS[0];
  assert.equal(runtime.registeredReadingForRevision('f'.repeat(64)),null);
  assert.equal(runtime.registeredReadingForRevision(mapping.reading_revision,'foreign'),null);
  const copy=runtime.registeredReadingForRevision(mapping.reading_revision);
  copy.registration_key='changed';
  assert.notEqual(runtime.registeredReadingForRevision(mapping.reading_revision).registration_key,'changed');
  assert.throws(()=>runtime.registeredReadingForRevision('invalid'),/VERSION_INVALID/);
});
