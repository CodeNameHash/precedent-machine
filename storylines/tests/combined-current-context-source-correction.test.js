'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {correctReviewedCurrentContextIdentity:correct}=require('../lib/server/combined-current-context-source-correction');
let cached;
function fixture(){
  cached||=require('../.extract-runs/combined-party3-participant-source-correction-20260914/prepare.cjs').prepare();
  return {input:cached.input,request:cached.request,output:cached.native_output,correction:structuredClone(cached.source_correction)};
}
function seal(correction){const {correction_id,...body}=correction;return {...body,
  correction_id:contentId('combined-context-identity-source-correction',body)};}
test('actual participant-only correction preserves native refusal, prior edge, facts and chronology without application',()=>{
  const value=fixture(),before=structuredClone(value.input.basis),native=structuredClone(value.output);
  const result=correct(value);
  assert.deepEqual(value.output,native);assert.deepEqual(value.input.basis,before);
  assert.equal(result.output.context_edges.length,2);
  assert.deepEqual(result.output.context_edges[0],native.context_edges[0]);
  const id=value.correction.changes[0].context_record_ref.record_id;
  assert.equal(native.record_checks.find(row=>row.record_id===id).state,'NO_CONTEXT_EDGE');
  assert.equal(result.output.record_checks.find(row=>row.record_id===id).state,'CONTEXT_EDGES_PROPOSED');
  assert.deepEqual(result.output.record_checks.filter(row=>row.record_id!==id),native.record_checks.filter(row=>row.record_id!==id));
  assert.deepEqual(result.receipt.changes[0].original_record_check,native.record_checks.find(row=>row.record_id===id));
  assert.equal(result.receipt.changes[0].purpose,'PARTICIPANT_IDENTITY_ONLY');
  assert.match(result.output.context_edges[1].rationale,/does not establish agreement governance, causation, timing, ownership or a bid/);
  assert.equal(result.receipt.method,'AGENT_SOURCE_CORRECTION');assert.equal(result.receipt.provider_calls,0);
  assert.equal(result.receipt.application_state,'NOT_APPLIED');assert.equal(result.receipt.human_review,'NOT_REVIEWED');
  assert.equal(result.receipt.fact_acceptance,false);assert.equal(result.reading,undefined);assert.equal(result.event_account,undefined);
});
test('missing review, stale parent, forged human review and changed purpose are refused',()=>{
  const value=fixture();
  assert.throws(()=>correct({...value,correction:null}),/REVIEW_INVALID/);
  for(const mutate of [c=>c.parent_layout_id='stale',c=>c.human_review='ACCEPTED',
    c=>c.changes[0].purpose='AGREEMENT_GOVERNS_ACTIVITY',c=>c.changes[0].excluded_inferences=[]]){
    const correction=structuredClone(value.correction);mutate(correction);
    assert.throws(()=>correct({...value,correction:seal(correction)}),/REVIEW_INVALID|CHANGE_INVALID/);
  }
});
test('unoffered record, wrong participant, changed exact quotation and different native check are refused',()=>{
  const value=fixture();
  for(const mutate of [c=>c.changes[0].context_record_ref.selected_revision_id='stale',
    c=>c.changes[0].participant_label='Party 7',
    c=>c.changes[0].evidence[1].quotation+=' The NDA governed the presentation.',
    c=>c.changes[0].original_record_check_id='different-check']){
    const correction=structuredClone(value.correction);mutate(correction);
    assert.throws(()=>correct({...value,correction:seal(correction)}),/ORIGINAL_CHECK_INVALID|PARTICIPANT_EVIDENCE_INVALID|CONTEXT_EVIDENCE_INVALID/);
  }
});
test('changed source or native output cannot reuse the correction review',()=>{
  const value=fixture(),output=structuredClone(value.output);output.record_checks[2].rationale+=' changed';
  assert.throws(()=>correct({...value,output}),/REVIEW_INVALID/);
  const canonical_bytes=Buffer.from(value.input.canonical_bytes);canonical_bytes[0]^=1;
  assert.throws(()=>correct({...value,input:{...value.input,canonical_bytes}}),/SOURCE_BINDING_INVALID/);
});
