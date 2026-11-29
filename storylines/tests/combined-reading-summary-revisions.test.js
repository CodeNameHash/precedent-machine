'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {applyReadingSummaryRevisions}=require('../lib/server/combined-reading-summary-revisions');
const anchor={window_id:'w',candidate_ref:'p'};
const entries=[{anchor,proposal_rows:[{claim:{text:'Before',source_indices:[1],refs:[anchor]}}],detailed_claims:{terms:[{text:'Full detail'}]}}];
const artifact={schema:'proposed-lawyer-reading-summary-revisions/1',fact_acceptance:false,human_review:false,
  revisions:[{anchor,path:['proposal_rows',0,'claim','text'],expected:'Before',replacement:'After',source_indices:[1]}]};
test('summary revisions retain original detail, citations and immutable input',()=>{
  const out=applyReadingSummaryRevisions(entries,artifact);
  assert.equal(out[0].proposal_rows[0].claim.text,'After');assert.equal(entries[0].proposal_rows[0].claim.text,'Before');
  assert.deepEqual(out[0].detailed_claims,entries[0].detailed_claims);assert.deepEqual(out[0].proposal_rows[0].claim.refs,[anchor]);
});
test('summary revision rejects stale prose, citation changes, repeated targets and unsafe paths',()=>{
  for(const change of [{expected:'Changed'},{source_indices:[2]},{path:['__proto__',0,'claim','text']}]) {
    assert.throws(()=>applyReadingSummaryRevisions(entries,{...artifact,revisions:[{...artifact.revisions[0],...change}]}),/READING_SUMMARY_REVISION_/);
  }
  assert.throws(()=>applyReadingSummaryRevisions(entries,{...artifact,revisions:[...artifact.revisions,...artifact.revisions]}),/BASE_CHANGED/);
});
