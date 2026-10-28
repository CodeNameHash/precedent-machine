'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {prepareCombinedBatch,combinedRequest,validateCombinedOutput,RULES}=require('../scripts/experiments/metsera-combined-extraction.cjs');
const {batchRequest,validateBatchOutput}=require('../scripts/experiments/run-metsera-batch-diagnostic.cjs');
let inputs;
const get=()=>inputs||(inputs=prepareCombinedBatch());

test('late September ownership covers every passage once with only preceding context',()=>{
  const experiment=get(),windows=experiment.windows.slice(1);
  assert.deepEqual(windows.flatMap(row=>row.owned_indices),Array.from({length:12},(_,i)=>i+83));
  for(const window of windows) {
    assert(window.indices.filter(index=>!window.owned_indices.includes(index)).every(index=>index<window.owned_indices[0]));
    const request=combinedRequest(experiment,window.id,batchRequest);
    assert.deepEqual(request.groups.filter(row=>row.extraction_role==='OWNED').flatMap(row=>row.source_units.map(unit=>unit.sequence_index)),window.owned_indices);
    assert.doesNotMatch(JSON.stringify(request),/baseline_snapshot_id|previousDraft|old_candidate/);
  }
});

test('new request states sender and currency rules without changing the frozen profile or old batch request',()=>{
  const experiment=get(),before=JSON.stringify(experiment);
  const request=combinedRequest(experiment,'counterproposal-origin',batchRequest);
  assert(request.instructions.includes(RULES));
  assert.match(request.instructions,/target as position_owner/);
  assert.match(request.instructions,/bare amount without currency notation is not USD/);
  assert.equal(request.extraction_profile.version,'2.1.0');
  assert(!batchRequest(experiment,'counterproposal-origin').instructions.includes(RULES));
  assert.equal(JSON.stringify(experiment),before);
});

test('context-only output is explicit partial with no emitted facts, not silent re-extraction',()=>{
  const experiment=get(),windowId='september-opinions-signing';
  const request=combinedRequest(experiment,windowId,batchRequest);
  const output={group_outputs:request.groups.map(group=>({structural_group_id:group.structural_group.structural_group_id,
    output:{candidates:[],unresolved_references:[],member_coverage:group.source_units.map(unit=>({source_unit_id:unit.source_unit_id,state:'PARTIAL',concept_ids:[]}))}}))};
  assert.equal(validateCombinedOutput(experiment,windowId,output,batchRequest,validateBatchOutput).length,request.groups.length);
  const changed=structuredClone(output);changed.group_outputs[0].output.member_coverage[0].state='COMPLETE';
  assert.throws(()=>validateCombinedOutput(experiment,windowId,changed,batchRequest,validateBatchOutput),/CONTEXT_EMITTED_FACTS/);
  const badRevision={...experiment,origin_rules:'different'};
  assert.throws(()=>combinedRequest(badRevision,windowId,batchRequest),/REVISION_INVALID/);
});
