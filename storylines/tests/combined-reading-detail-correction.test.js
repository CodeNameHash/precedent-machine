'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {fixture}=require('./helpers/combined-reading-account-summary-fixture');
const api=require('../lib/server/combined-reading-detail-correction');
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
function example(){
  const {input,q}=fixture(),event=q.events[0],claim=input.basis.event_account.events[0].claims.find(c=>c.claim_id===event.original_detail_claim_ids[0]);
  const body={schema:'reading-detail-text-correction/1',parent_revision:input.reading.revision,
    original_generations_sha256:hash(input.basis.original_generations),event_id:event.event_id,claim_id:claim.claim_id,
    original_claim_sha256:hash(claim),text:'Approval remained a condition. No payment was made.',
    rationale:'Preserve the disclosed condition.',reviewer_kind:'AGENT_SOURCE_CORRECTION',human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {input,body,correction:{...body,correction_id:contentId('reading-detail-text-correction',body)}};
}
test('detail correction replaces only selected text and replays to the exact original',()=>{
  const {input,correction}=example(),before=JSON.stringify(input),next=api.applyReadingDetailCorrection({...input,correction});
  assert.equal(JSON.stringify(input),before);
  assert.deepEqual(next.basis.fact_account,input.basis.fact_account);
  assert.deepEqual(next.basis.original_generations,input.basis.original_generations);
  assert.deepEqual(next.reading.draft.events[0].card,input.reading.draft.events[0].card);
  const old=input.basis.event_account.events[0],updated=next.basis.event_account.events[0];
  assert.deepEqual(updated.members,old.members);assert.deepEqual(updated.context,old.context);
  assert(!updated.claims.some(c=>c.claim_id===correction.claim_id));
  assert.deepEqual(next.receipt.successor_claim.references,next.receipt.original_claim.references);
  const parent=api.restoreReadingDetailCorrectionParent(next);
  assert.deepEqual(parent.basis,input.basis);assert.deepEqual(parent.reading,input.reading);
});
test('stale inputs, extra fields, shared card claims and changed successor are refused',()=>{
  for(const field of ['parent_revision','original_generations_sha256','original_claim_sha256']){
    const {input,body}=example();body[field]='stale';
    assert.throws(()=>api.applyReadingDetailCorrection({...input,correction:{...body,correction_id:contentId('reading-detail-text-correction',body)}}));
  }
  const {input,body,correction}=example();body.references=[];
  assert.throws(()=>api.applyReadingDetailCorrection({...input,correction:{...body,correction_id:contentId('reading-detail-text-correction',body)}}),/INVALID/);
  const next=api.applyReadingDetailCorrection({...input,correction});next.basis.event_account.events[0].claims.at(-1).text='tampered';
  assert.throws(()=>api.restoreReadingDetailCorrectionParent(next));
  const f=example(),title=f.input.basis.event_account.events[0].claims[0];
  f.body.claim_id=title.claim_id;f.body.original_claim_sha256=hash(title);
  assert.throws(()=>api.applyReadingDetailCorrection({...f.input,correction:{...f.body,correction_id:contentId('reading-detail-text-correction',f.body)}}),/DETAIL_ONLY_REQUIRED/);
});
test('summary editing replays the correction and retains only the corrected active detail',()=>{
  const {input,correction}=example(),next=api.applyReadingDetailCorrection({...input,correction});
  const summary=require('../lib/server/combined-reading-account-summary');
  const editedInput={...input,...next};
  const request=summary.buildCombinedReadingAccountSummaryRequest({...editedInput,output_mode:'EDIT_ONLY'});
  assert.deepEqual(request.events[0].original_detail_claim_ids,[next.receipt.successor_claim.claim_id]);
  assert(!request.events[0].claims.some(c=>c.claim_id===correction.claim_id));
  const output={schema:summary.EDIT_OUTPUT_SCHEMA,request_id:request.request_id,
    events:request.events.map(e=>({event_id:e.event_id,outcome:'KEEP'}))};
  const result=summary.applyCombinedReadingAccountSummary({...editedInput,request,output});
  assert(result.reading.draft.events[0].detail.discussion.some(c=>c.text===correction.text));
  assert(!result.reading.draft.events[0].detail.discussion.some(c=>c.text===next.receipt.original_claim.text));
  assert.equal(summary.validateAppliedCombinedReadingAccountSummary({basis:result.basis,application:result.receipt,request,output}).structural,'PASS');
});
test('correction refuses changed original generation and invalid semantic review',()=>{
  for(const change of ['generation','review']){
    const {input,body}=example();
    if(change==='generation')input.basis.original_generations[0].request.binding.fact_account_id='stale';
    else input.basis.semantic_review={review_id:'stale',assessments:[]};
    body.original_generations_sha256=hash(input.basis.original_generations);
    assert.throws(()=>api.applyReadingDetailCorrection({...input,correction:{...body,
      correction_id:contentId('reading-detail-text-correction',body)}}));
  }
});
test('two separate detail corrections replay individually and retain both in summary input',()=>{
  const {input,q}=fixture('EVENT',true);let current=input;
  for(const [index,id]of q.events[0].original_detail_claim_ids.entries()){
    const claim=current.basis.event_account.events[0].claims.find(c=>c.claim_id===id);
    const body={schema:'reading-detail-text-correction/1',parent_revision:current.reading.revision,
      original_generations_sha256:hash(current.basis.original_generations),event_id:q.events[0].event_id,claim_id:id,
      original_claim_sha256:hash(claim),text:index?'Improved terms were requested.':'Approval remained required; no payment was made.',
      rationale:'Source-reviewed precision.',reviewer_kind:'AGENT_SOURCE_CORRECTION',human_review:'NOT_REVIEWED',fact_acceptance:false};
    current={...input,...api.applyReadingDetailCorrection({...current,correction:{...body,correction_id:contentId('reading-detail-text-correction',body)}})};
  }
  const summary=require('../lib/server/combined-reading-account-summary');
  const request=summary.buildCombinedReadingAccountSummaryRequest({...current,output_mode:'EDIT_ONLY'});
  assert.equal(request.events[0].original_detail_claim_ids.length,2);
  assert(request.events[0].original_detail_claim_ids.every(id=>!q.events[0].original_detail_claim_ids.includes(id)));
  const once=api.restoreReadingDetailCorrectionParent(current),twice=api.restoreReadingDetailCorrectionParent(once);
  assert.deepEqual(twice.basis,input.basis);assert.deepEqual(twice.reading,input.reading);
});
test('detail edits retain unchanged note reviews and restore each exact parent',()=>{
  const f=fixture('EVENT',true,['The summary omits the condition. No payment date is disclosed.']);
  const {basis,reading}=f.input,event=basis.event_account.events[0],layout=basis.layout.events[0];
  const ids=new Set(layout.claims.filter(row=>row.card_role!=='NONE').map(row=>row.claim_id));
  const body={schema:'reading-limitation-review/1',event_account_id:basis.event_account.event_account_id,
    original_generations_id:contentId('reading-original-generations',basis.original_generations),reviewer_kind:'AGENT_SOURCE_REVIEW',
    human_review:'NOT_REVIEWED',fact_acceptance:false,items:[{event_id:event.event_id,original:layout.reading_limitations,
      replacement:['No payment date is disclosed.'],summary_claims:event.claims.filter(row=>ids.has(row.claim_id)),
      rationale:'The current summary includes the condition.'}]};
  const reviewed=require('../lib/server/combined-reading-limitation-review').applyReadingLimitationReview({basis,reading,
    review:{...body,review_id:contentId('reading-limitation-review',body)}});
  let current={...f.input,...reviewed};const parents=[];
  for(const [index,id] of f.q.events[0].original_detail_claim_ids.entries()){
    parents.push(current);
    const claim=current.basis.event_account.events[0].claims.find(row=>row.claim_id===id);
    const change={schema:'reading-detail-text-correction/1',parent_revision:current.reading.revision,
      original_generations_sha256:hash(current.basis.original_generations),event_id:event.event_id,claim_id:id,
      original_claim_sha256:hash(claim),text:index?'Improved terms were requested.':'Approval remained required; no payment was made.',
      rationale:'Preserve the disclosed condition.',reviewer_kind:'AGENT_SOURCE_CORRECTION',human_review:'NOT_REVIEWED',fact_acceptance:false};
    current={...f.input,...api.applyReadingDetailCorrection({...current,
      correction:{...change,correction_id:contentId('reading-detail-text-correction',change)}})};
    assert.deepEqual(current.basis.reading_limitation_reviews[0].items,reviewed.basis.reading_limitation_reviews[0].items);
    assert.notEqual(current.basis.reading_limitation_reviews[0].review_id,parents.at(-1).basis.reading_limitation_reviews[0].review_id);
    assert.deepEqual(current.basis.original_generations,basis.original_generations);
  }
  const changed=structuredClone(current);changed.basis.reading_limitation_reviews[0].items[0].replacement=[];
  assert.throws(()=>api.restoreReadingDetailCorrectionParent(changed),/REVIEW_CHANGED/);
  for(const parent of parents.reverse()){
    current=api.restoreReadingDetailCorrectionParent(current);
    assert.deepEqual(current.basis,parent.basis);assert.deepEqual(current.reading,parent.reading);
  }
});
