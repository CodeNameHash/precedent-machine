'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {applyReviewedAdditiveContactClaims:apply}=require('../lib/server/reviewed-additive-contact-claims');
function sealed(kind,body,key){return{...body,[key]:contentId(kind,body)};}
function fixture(){
 const quotation='Representatives discussed the updated proposal.',canonical_bytes=Buffer.from(quotation);
 const record_ref={record_id:'record:contact',concept_id:'contact.event',selected_revision_id:'revision:one'};
 const evidence={evidence_span_id:'evidence:one',document_id:'document:one',start_byte:0,end_byte:canonical_bytes.length,quotation};
 const fact_account=sealed('combined-fact-account',{source_binding:{document_id:'document:one',canonical_sha256:createHash('sha256').update(canonical_bytes).digest('hex')},
  records:[{record_ref,selected_evidence_span_ids:[evidence.evidence_span_id],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'}}}],evidence_catalog:[evidence]},'account_id');
 const anchor={record_ref,evidence_span_ids:[evidence.evidence_span_id]};
 const originalClaim={claim_id:'claim:old',text:'The Board discussed terms.',references:[anchor],presentation:{state:'DRAFT'}};
 const event_account=sealed('combined-event-account',{fact_account_id:fact_account.account_id,events:[
  {event_id:'event:new',membership_id:'membership:new',anchor,members:[anchor],context:[],claims:[],presentation:{displayable_claim_ids:[]}},
  {event_id:'event:old',membership_id:'membership:old',claims:[originalClaim],presentation:{displayable_claim_ids:[originalClaim.claim_id]}}]},'event_account_id');
 const body={schema:'reviewed-additive-contact-claims/1',event_account_id:event_account.event_account_id,fact_account_id:fact_account.account_id,
  event_id:'event:new',record_ref,evidence_span_id:evidence.evidence_span_id,quotation,title:'Proposal discussion',summary:'Updated proposal discussed.',
  card_changes:[{event_id:'event:old',claim_id:originalClaim.claim_id,original_claim:structuredClone(originalClaim),text:'Board discussed terms.'}],reviewer_kind:'AGENT_SOURCE_REVIEW',human_acceptance:false};
 const review=sealed('reviewed-additive-contact-claims',body,'review_id');
 return{event_account,fact_account,canonical_bytes,review,expected_review_id:review.review_id};
}
test('reviewed contact claims retain original claims and honest unaudited status',()=>{
 const input=fixture(),before=JSON.stringify(input),result=apply(input);
 assert.equal(JSON.stringify(input),before);assert.equal(result.event_account.events[0].claims.length,3);
 assert.deepEqual(result.event_account.events[1].claims[0],input.event_account.events[1].claims[0]);
 for(const claim of result.event_account.events[0].claims){assert.equal(claim.checks.model.state,'NOT_CHECKED');assert.equal(claim.checks.human,'NOT_REVIEWED');}
 assert.equal(result.receipt.model_generated_text,false);assert.equal(result.receipt.provider_calls,0);
 assert.equal(result.receipt.original_event_account_id,input.event_account.event_account_id);
 assert.equal(result.receipt.event_account_id,result.event_account.event_account_id);
 assert.equal(result.receipt.fact_account_id,input.fact_account.account_id);
});
test('changed canonical, quote, owner, prior claim, review and duplicate use refuse',()=>{
 for(const mutate of [x=>{x.canonical_bytes[0]=88;},x=>{x.review.quotation='Changed';},x=>{x.review.record_ref={...x.review.record_ref,record_id:'foreign'};},
  x=>{x.review.card_changes[0].original_claim.text='Different';},x=>{x.expected_review_id='different';}]){
  const input=fixture();mutate(input);assert.throws(()=>apply(input));
  if(input.expected_review_id!=='different'){
   const {review_id,...body}=input.review;input.review=sealed('reviewed-additive-contact-claims',body,'review_id');
   input.expected_review_id=input.review.review_id;assert.throws(()=>apply(input));
  }
 }
 const input=fixture(),result=apply(input);assert.throws(()=>apply({...input,event_account:result.event_account}));
});
