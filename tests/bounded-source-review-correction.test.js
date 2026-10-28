'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {prepareBoundedSourceReviewCorrection:prepare}=require('../lib/server/bounded-source-review-correction');
const {contentId}=require('../lib/storylines/phase0-analysis');
test('bounded correction refuses an unbound snapshot or request',()=>{
 assert.throws(()=>prepare({snapshot:{},request:{},output:{},candidate_id:'foreign',revision_id:'foreign'}));
});
const root=path.resolve(__dirname,'..'),dir=path.join(root,'.extract-runs/kcs-sept2-bounded-review-20261019');
const available=fs.existsSync(path.join(dir,'response.json'));
function actual(prefix){
 const read=p=>JSON.parse(fs.readFileSync(p)),snapshot=read(path.join(root,'.extract-runs/kcs-candidate-source-review-attempt2-20261019/snapshot.json'));
 const candidate=snapshot.candidates.find(c=>c.candidate_id.includes(prefix));
 return {snapshot,request:read(path.join(dir,'request.json')),output:read(path.join(dir,'response.json')).output,
  candidate_id:candidate.candidate_id,revision_id:snapshot.revisions.find(r=>r.candidate_id===candidate.candidate_id).revision_id,
  proposal_id:prefix==='a04acde1'?read(path.join(dir,'review.json')).validation.audit_proposals[0].audit_proposal_id:null};
}
test('saved fresh subset selects only three supported targets and preserves all original results',{skip:!available},()=>{
 const selector=require('../lib/server/draft-correction-selection');
 for(const prefix of ['a04acde1','4c930fb8','6eb6b0b3']){
  const input=actual(prefix),before=structuredClone(input),correction=prepare(input);assert.deepEqual(input,before);
  const source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,
   request_digest:correction.request_digest,response_digest:correction.response_digest,reviewed_operations:[{candidate_id:input.candidate_id,
    field:'bounded_source_review',status:'SOURCE_SUPPORTED',evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:'Offline source-review fixture.'}],
   reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
  const selection=selector.prepareDraftCorrectionSelection({snapshot:input.snapshot,correction,source_review,expected_review_id:contentId('draft-correction-source-review',source_review)});
  assert.deepEqual(selection.records[0].checks,{structural:'PASS',model:'NOT_CHECKED',human:'NOT_REVIEWED'});
  if(prefix==='a04acde1')assert.match(selection.records[0].value.consideration,/subject otherwise to the same terms/);
  else assert.deepEqual(correction.proposed_value,correction.original_value);
 }
 assert.throws(()=>prepare(actual('57191d72')),/SUPPORTED/);
});
test('fresh raw output is revalidated, with stale identity, missing support and absent composition refused',{skip:!available},()=>{
 for(const mutate of [x=>x.revision_id='stale',x=>x.request.instructions+=' changed',x=>x.output.findings=[],
  x=>x.output.findings.find(f=>f.candidate_id===x.candidate_id).field_support.pop(),
  x=>x.output.audit_proposals[0].consideration_components=[],x=>x.proposal_id=null]){
  const input=actual('a04acde1');mutate(input);assert.throws(()=>prepare(input));
 }
 const input=actual('4c930fb8');input.output.findings.find(f=>f.candidate_id===input.candidate_id).concept_fit.state='UNSUPPORTED';assert.throws(()=>prepare(input));
});
