'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {validateCombinedReadingGeneration,originalCombinedReadingRecordValue}=require('./combined-reading-generation');
function rebindReviewedReadingMembership({original_request,original_output,request,review,expected_review_id}){
 validateCombinedReadingGeneration(original_output,original_request);
 const {review_id,...body}=review;assert.equal(review_id,expected_review_id);assert.equal(review_id,contentId('reviewed-reading-membership-rebind',body));
 assert.deepEqual(Object.keys(body).sort(),['schema','original_request_id','original_output_id','request_id','event_ids','added_record_ids','rationale','reviewer_kind','human_acceptance','fact_acceptance'].sort());
 assert(['reviewed-reading-membership-rebind/1','reviewed-reading-membership-rebind/2'].includes(body.schema));assert.equal(body.original_request_id,original_request.request_id);
 if(body.schema==='reviewed-reading-membership-rebind/2'){
  assert.equal(request.schema,original_request.schema,'READING_MEMBERSHIP_SCHEMA_DOWNGRADE');assert.equal(request.output_contract.schema,original_request.output_contract.schema,'READING_MEMBERSHIP_SCHEMA_DOWNGRADE');
  assert.deepEqual(request.event_ids,original_request.event_ids,'READING_MEMBERSHIP_GROUP_CHANGED');
  if(original_request.reading_budget){
   const old=original_request.reading_budget,next=request.reading_budget;assert(next,'READING_MEMBERSHIP_BUDGET_CHANGED');
   assert.equal(next.account.policy,old.account.policy,'READING_MEMBERSHIP_BUDGET_CHANGED');
   for(const key of ['card_words','detail_words'])assert.equal(next.account.totals[key],old.account.totals[key],'READING_MEMBERSHIP_BUDGET_CHANGED');
   assert.deepEqual(next.batch,old.batch,'READING_MEMBERSHIP_BUDGET_CHANGED');
   const selected=budget=>budget.account.event_allocations.filter(row=>request.event_ids.includes(row.event_id));
   assert.deepEqual(selected(next),selected(old),'READING_MEMBERSHIP_BUDGET_CHANGED');
  }else assert.equal(request.reading_budget,undefined,'READING_MEMBERSHIP_BUDGET_CHANGED');
 }
 assert.equal(body.original_output_id,contentId('reviewed-reading-original-output',original_output));assert.equal(body.request_id,request.request_id);
 assert.deepEqual(body.event_ids,request.event_ids);assert.equal(body.reviewer_kind,'INDEPENDENT_AGENT_SOURCE_REVIEW');
 assert.equal(body.human_acceptance,false);assert.equal(body.fact_acceptance,false);assert(typeof body.rationale==='string'&&body.rationale.trim());
 const {draft_correction_selection:oldSelection,...oldSource}=original_request.binding.source_binding;
 const {draft_correction_selection:newSelection,...newSource}=request.binding.source_binding;
 assert.deepEqual(newSource,oldSource);
 if(newSelection){
  assert.deepEqual(Object.keys(newSelection).sort(),['base_source_account_id','fact_acceptance','selection_ids','state']);
  assert.equal(newSelection.state,'DRAFT');assert.equal(newSelection.fact_acceptance,false);
  assert.equal(newSelection.base_source_account_id,oldSelection?.base_source_account_id||original_request.binding.source_account_id);
  assert(Array.isArray(newSelection.selection_ids)&&new Set(newSelection.selection_ids).size===newSelection.selection_ids.length);
  assert((oldSelection?.selection_ids||[]).every(id=>newSelection.selection_ids.includes(id)));
 }else assert.equal(oldSelection,undefined);
 const added=new Set();
 for(const id of request.event_ids){
  const old=original_request.events.find(e=>e.event_id===id),next=request.events.find(e=>e.event_id===id);assert(old&&next);
  assert.deepEqual(next.anchor,old.anchor);assert.deepEqual(next.reference_limitations||[],old.reference_limitations||[]);
  for(const field of ['members','context'])for(const row of old[field])assert(next[field].some(r=>JSON.stringify(r)===JSON.stringify(row)),'Original selection changed');
  const oldIds=new Set([...old.members,...old.context].map(r=>r.record_ref.record_id));
  for(const row of [...next.members,...next.context])if(!oldIds.has(row.record_ref.record_id))added.add(row.record_ref.record_id);
  for(const row of [old.anchor,...old.members,...old.context]){
   const previous=original_request.records.find(r=>r.record_ref.record_id===row.record_ref.record_id),current=request.records.find(r=>r.record_ref.record_id===row.record_ref.record_id);assert(previous&&current);
   assert.deepEqual(current.record_ref,previous.record_ref);assert.deepEqual(current.selected_evidence_span_ids,previous.selected_evidence_span_ids);
   assert.deepEqual(originalCombinedReadingRecordValue(request,current),originalCombinedReadingRecordValue(original_request,previous));
   for(const proof of row.evidence_span_ids)assert.deepEqual(request.evidence_bank.find(e=>e.evidence_span_id===proof),original_request.evidence_bank.find(e=>e.evidence_span_id===proof));
  }
 }
 assert(added.size);assert.deepEqual([...added].sort(),[...body.added_record_ids].sort());assert.equal(new Set(body.added_record_ids).size,body.added_record_ids.length);
 const {schema:oldOutputSchema,...oldContract}=original_request.output_contract;
 const {schema:newOutputSchema,...newContract}=request.output_contract;
 assert.deepEqual(newContract,oldContract,'Output structure changed');
 const output={schema:newOutputSchema,request_id:request.request_id,proposed_claims:request.event_ids.map(id=>structuredClone(original_output.proposed_claims.find(c=>c.event_id===id)))};
 validateCombinedReadingGeneration(output,request);
 const result={schema:'reviewed-reading-membership-rebind-result/1',original_request:structuredClone(original_request),original_output:structuredClone(original_output),request:structuredClone(request),output,review:structuredClone(review),output_schema_mapping:{original:oldOutputSchema,derived:newOutputSchema},provider_calls:0,claim_text_changed:false,human_acceptance:false,fact_acceptance:false};
 return {derivation_id:contentId('reviewed-reading-membership-rebind-result',result),...result};
}
module.exports={rebindReviewedReadingMembership};
