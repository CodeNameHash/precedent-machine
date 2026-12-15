'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {deferHeldEvidence,verifyHoldReview}=require('../lib/server/combined-grouping-evidence-hold');
const {replayHeld}=require('../scripts/experiments/defer-grouping-evidence-hold.cjs');
const directory=path.resolve('.extract-runs/bms-2seventy-grouping-evidence-correction-1-20261110');
const available=fs.existsSync(path.join(directory,'parsed.json'));
function fixture(){const {checked}=replayHeld(directory);return {request:checked.request,output:checked.decoded,
  correction_request:checked.correction_request,correction_output:JSON.parse(fs.readFileSync(path.join(directory,'parsed.json'))).output};}
function review(result){return {schema:'combined-grouping-evidence-hold-review/1',hold_id:result.receipt.hold_id,
  reviewer_kind:'AGENT_SOURCE_REVIEW',reviewer_id:'independent-test',findings:result.receipt.held.map(h=>({target_id:h.target_id,
    state:'WITHHELD_UNRESOLVED',rationale:'The selected source spans do not establish this timing link. Preserve its exact source as unresolved.'})),
  human_review:'NOT_REVIEWED',fact_acceptance:false};}
test('recorded holds withhold only affected links and preserve every ownership decision and selected fact',{skip:!available},()=>{
  const f=fixture(),before=structuredClone(f),result=deferHeldEvidence(f);
  assert.deepEqual(f,before);assert.deepEqual(result.output.decisions,f.output.decisions);
  assert.equal(result.output.context_edges.length,f.output.context_edges.length-1);
  assert.deepEqual(result.output.context_edges,f.output.context_edges.slice(0,6));
  assert.equal(result.output.reference_resolutions[5].state,'UNRESOLVED');
  assert.equal(result.output.reference_resolutions[5].target_field,null);
  assert.deepEqual(result.output.reference_resolutions[5].proposed_target_record_refs,[]);
  assert.deepEqual(result.output.reference_resolutions[5].selected_value,f.request.records.find(r=>r.record_ref.record_id===
    result.output.reference_resolutions[5].owner_record_ref.record_id).value);
  assert.equal(result.receipt.selected_fact_mutations,0);assert.equal(result.receipt.ownership_decisions_changed,0);
  assert.equal(result.validation.structural_state,'PASS');assert(verifyHoldReview(result,review(result)));
});
test('hold deferral refuses new targets, approved replacements, ownership edits and fabricated source',{skip:!available},()=>{
  for(const mutate of [
    f=>f.correction_output.operations[0].state='CHECKED_REPLACEMENT',
    f=>f.correction_output.operations[0].replacements=[f.correction_request.targets[0].allowed_replacements[0]],
    f=>f.correction_output.operations[0].target_id='invented',
    f=>f.correction_output.operations.push(f.correction_output.operations[0]),
    f=>f.correction_output.operations=[],
    f=>f.correction_request.targets[0].collection='decisions',
    f=>f.output.decisions[0].disposition='UNRESOLVED',
    f=>f.correction_request.targets[0].source_unit.text='invented',
    f=>f.correction_output.fact_acceptance=true,
  ]){const f=fixture();mutate(f);assert.throws(()=>deferHeldEvidence(f));}
});
test('a hold source review must cover the exact unaccepted links',{skip:!available},()=>{
  const result=deferHeldEvidence(fixture());
  for(const mutate of [r=>r.findings=[],r=>r.hold_id='changed',r=>r.human_review='REVIEWED',r=>r.fact_acceptance=true,
    r=>r.findings[0].state='SUPPORTED',r=>r.findings[0].rationale='']){const r=review(result);mutate(r);assert.throws(()=>verifyHoldReview(result,r));}
});
