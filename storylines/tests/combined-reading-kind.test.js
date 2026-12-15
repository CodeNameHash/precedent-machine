'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {readingKind}=require('../scripts/experiments/prepare-metsera-reading-preview.cjs');
test('typed buyer indications retain proposal rows without changing their stated status',()=>{
  for(const kind of ['PROPOSAL','PROPOSAL_INDICATION','NEGOTIATION_INDICATION']) {
    assert.equal(readingKind(kind,'bid.proposal'),'PROPOSAL');
  }
  assert.equal(readingKind('TARGET_COUNTERPROPOSAL','negotiation.event'),'PROPOSAL');
  assert.equal(readingKind('EVENT','negotiation.event'),'EVENT');
  assert.equal(readingKind('BOARD','meeting.occurrence'),'BOARD');
});
