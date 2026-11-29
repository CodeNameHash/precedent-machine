'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {validateCombinedReadingGeneration,originalCombinedReadingRecordValue}=require('./combined-reading-generation');
const {verifiedDraftCorrectionApplication}=require('./draft-correction-selection');
function mapReferenceOnlyClaim(value,original,replacement){
 if(Array.isArray(value))return value.map(v=>mapReferenceOnlyClaim(v,original,replacement));
 if(!value||typeof value!=='object')return value;
 if(value.record_id===original.record_id){assert.deepEqual(value,original);return structuredClone(replacement);}
 return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,mapReferenceOnlyClaim(item,original,replacement)]));
}
function rebindReferenceOnlyReading({original_request,original_output,request,fact_account,draft_correction_input}){
 validateCombinedReadingGeneration(original_output,original_request);assert.equal(request.event_ids.length,1);
 const applied=verifiedDraftCorrectionApplication(fact_account,draft_correction_input);
 assert.equal(request.binding.fact_account_id,fact_account.account_id);
 const {draft_correction_selection:oldSelection,...oldSource}=original_request.binding.source_binding;
 const {draft_correction_selection:newSelection,...newSource}=request.binding.source_binding;assert.deepEqual(newSource,oldSource);
 assert((oldSelection?.selection_ids||[]).every(id=>newSelection.selection_ids.includes(id)));
 const event_id=request.event_ids[0],old=original_request.events.find(e=>e.event_id===event_id),next=request.events.find(e=>e.event_id===event_id);assert(old&&next);
 const oldIds=new Set(old.members.map(r=>r.record_ref.record_id)),changed=next.members.filter(r=>!oldIds.has(r.record_ref.record_id));assert.equal(changed.length,1);
 const replacement=fact_account.records.find(r=>r.record_ref.record_id===changed[0].record_ref.record_id);assert(replacement?.draft_correction_lineage);
 const lineage=replacement.draft_correction_lineage,original=lineage.original_record_ref,selection=applied.selections.find(s=>s.selection_id===lineage.selection_id);assert(selection);
 assert.equal(selection.correction.version,'source-reviewed-negotiation-reference-correction/1');assert.equal(selection.correction.source_review.operation,'WITHHOLD_REDUNDANT_SAME_QUOTE_LINK');
 assert.equal(original.concept_id,'negotiation.event');assert.equal(replacement.record_ref.concept_id,original.concept_id);assert.equal(replacement.record_ref.occurrence_id,original.occurrence_id);
 assert.notEqual(old.anchor.record_ref.record_id,original.record_id);assert(!old.context.some(r=>r.record_ref.record_id===original.record_id));
 const {related_event_references:removed,...before}=lineage.original_value,{related_event_references:afterRefs,...after}=replacement.record.value;assert.equal(removed.length,1);assert.deepEqual(afterRefs,[]);assert.deepEqual(after,before);
 const {membership_id:oldMembership,...oldEvent}=old,{membership_id:newMembership,...newEvent}=next;assert.deepEqual(newEvent,mapReferenceOnlyClaim(oldEvent,original,replacement.record_ref));
 for(const row of [old.anchor,...old.members,...old.context]){
  const oldRecord=original_request.records.find(r=>r.record_ref.record_id===row.record_ref.record_id),newRef=row.record_ref.record_id===original.record_id?replacement.record_ref:row.record_ref;
  const current=request.records.find(r=>r.record_ref.record_id===newRef.record_id);assert(oldRecord&&current);assert.deepEqual(current.record_ref,newRef);assert.deepEqual(current.selected_evidence_span_ids,oldRecord.selected_evidence_span_ids);
  assert.deepEqual(originalCombinedReadingRecordValue(original_request,oldRecord),row.record_ref.record_id===original.record_id?lineage.original_value:originalCombinedReadingRecordValue(request,current));
  if(row.record_ref.record_id===original.record_id)assert.deepEqual(originalCombinedReadingRecordValue(request,current),replacement.record.value);
  for(const id of row.evidence_span_ids)assert.deepEqual(request.evidence_bank.find(e=>e.evidence_span_id===id),original_request.evidence_bank.find(e=>e.evidence_span_id===id));
 }
 const {schema:oldSchema,...oldContract}=original_request.output_contract,{schema:newSchema,...newContract}=request.output_contract;assert.deepEqual(newContract,oldContract);
 const claim=original_output.proposed_claims.find(c=>c.event_id===event_id);assert(claim);
 const output={schema:newSchema,request_id:request.request_id,proposed_claims:[mapReferenceOnlyClaim(claim,original,replacement.record_ref)]};validateCombinedReadingGeneration(output,request);
 const body={schema:'reference-only-reading-rebind/1',original_request,original_output,request,output,selection_id:selection.selection_id,original_record_ref:original,replacement_record_ref:replacement.record_ref,provider_calls:0,claim_text_changed:false,fact_acceptance:false,human_acceptance:false};
 return {derivation_id:contentId('reference-only-reading-rebind',body),...body};
}
module.exports={mapReferenceOnlyClaim,rebindReferenceOnlyReading};
