'use strict';
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const clone=structuredClone;
function seal(kind,value,key){const {[key]:id,...body}=value;assert.equal(id,contentId(kind,body));}
function applyReviewedAdditiveContactClaims({event_account,fact_account,canonical_bytes,review,expected_review_id}){
 seal('combined-event-account',event_account,'event_account_id');seal('combined-fact-account',fact_account,'account_id');
 assert.equal(event_account.fact_account_id,fact_account.account_id);
 const {review_id,...body}=review;assert.equal(review_id,expected_review_id);assert.equal(review_id,contentId('reviewed-additive-contact-claims',body));
 assert.deepEqual(Object.keys(body).sort(),['schema','event_account_id','fact_account_id','event_id','record_ref','evidence_span_id',
  'quotation','title','summary','card_changes','reviewer_kind','human_acceptance'].sort());
 assert.equal(body.schema,'reviewed-additive-contact-claims/1');assert.equal(body.event_account_id,event_account.event_account_id);
 assert.equal(body.fact_account_id,fact_account.account_id);assert.equal(body.reviewer_kind,'AGENT_SOURCE_REVIEW');assert.equal(body.human_acceptance,false);
 assert(Buffer.isBuffer(canonical_bytes));assert.equal(createHash('sha256').update(canonical_bytes).digest('hex'),fact_account.source_binding.canonical_sha256);
 const next=clone(event_account),event=next.events.find(row=>row.event_id===body.event_id);assert(event);
 assert.equal(event.claims.length,0,'REVIEWED_CONTACT_ALREADY_AUTHORED');assert.equal(event.anchor.record_ref.concept_id,'contact.event');
 assert.equal(event.members.length,1);assert.deepEqual(event.members[0],event.anchor);assert.deepEqual(event.context,[]);
 const record=fact_account.records.find(row=>row.record_ref.record_id===event.anchor.record_ref.record_id);assert(record);
 assert.deepEqual(record.record_ref,body.record_ref);assert.equal(record.checks.structural.state,'PASS');
 assert(!['UNRESOLVED','CONFLICTING'].includes(record.checks.model.state));
 const evidence=fact_account.evidence_catalog.find(row=>row.evidence_span_id===body.evidence_span_id);assert(evidence);
 assert(record.selected_evidence_span_ids.includes(evidence.evidence_span_id));assert.equal(evidence.quotation,body.quotation);
 assert.equal(canonical_bytes.subarray(evidence.start_byte,evidence.end_byte).toString(),body.quotation);
 assert.equal(evidence.document_id,fact_account.source_binding.document_id);
 const add=(owner,text,references)=>{
  assert(typeof text==='string'&&text.trim());
  const value={fact_account_id:fact_account.account_id,membership_id:owner.membership_id,text,references:clone(references)};
  const claim={claim_id:contentId('combined-event-claim',value),...value,
   checks:{structural:'PASS',model:{state:'NOT_CHECKED',assessment_id:null},human:'NOT_REVIEWED'},presentation:{state:'DRAFT',reason:null}};
  assert(!owner.claims.some(row=>row.claim_id===claim.claim_id),'REVIEWED_CONTACT_DUPLICATE_CLAIM');
  owner.claims.push(claim);owner.presentation.displayable_claim_ids.push(claim.claim_id);return claim;
 };
 const reference={record_ref:record.record_ref,evidence_span_ids:[evidence.evidence_span_id]};
 const title=add(event,body.title,[reference]),summary=add(event,body.summary,[reference]),detail=add(event,body.quotation,[reference]);
 const changed=[],seen=new Set();
 for(const change of body.card_changes){
  assert.deepEqual(Object.keys(change).sort(),['event_id','claim_id','original_claim','text'].sort());
  assert(!seen.has(change.claim_id));seen.add(change.claim_id);
  const owner=next.events.find(row=>row.event_id===change.event_id);assert(owner&&owner!==event);
  const old=owner.claims.find(row=>row.claim_id===change.claim_id);assert(old);
  assert.deepEqual(old,change.original_claim,'REVIEWED_CONTACT_ORIGINAL_CLAIM_CHANGED');
  assert.notEqual(old.presentation.state,'HELD');
  const replacement=add(owner,change.text,old.references);
  changed.push({event_id:owner.event_id,prior_claim_id:old.claim_id,claim_id:replacement.claim_id});
 }
 delete next.event_account_id;next.event_account_id=contentId('combined-event-account',next);
 return {event_account:next,title_claim_id:title.claim_id,summary_claim_id:summary.claim_id,detail_claim_id:detail.claim_id,
  card_changes:changed,receipt:{schema:'reviewed-additive-contact-claims-application/1',review_id,
   original_event_account_id:event_account.event_account_id,event_account_id:next.event_account_id,
   fact_account_id:fact_account.account_id,
   origin:'AGENT_SOURCE_REVIEWED_PRESENTATION',original_model_outputs:'UNCHANGED',provider_calls:0,
   model_generated_text:false,source_semantics:'AGENT_REVIEWED_NOT_MODEL_AUDITED',human_acceptance:false,fact_acceptance:false}};
}
module.exports={applyReviewedAdditiveContactClaims};
