'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {validateCombinedReadingViewLinks}=require('./combined-reading-view-linking');
const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&equal(Object.keys(value).sort(),[...keys].sort());
const fail=code=>{throw Error('COMBINED_PROCESS_IDENTITY_SOURCE_CORRECTION_'+code);};

function correctReviewedProcessViewIdentity({input,request,output,correction}){
  validateCombinedReadingViewLinks(output,request,input);
  const {correction_id,...body}=correction||{};
  if(!exact(body,['schema','request_id','original_output_id','parent_layout_id','reviewer_kind','human_review','fact_acceptance','changes'])
    ||body.schema!=='combined-process-identity-source-correction/1'||body.request_id!==request.request_id
    ||body.original_output_id!==contentId('combined-reading-view-link-output',output)
    ||body.parent_layout_id!==input.basis.layout.layout_id||body.reviewer_kind!=='AGENT_SOURCE_CORRECTION'
    ||body.human_review!=='NOT_REVIEWED'||body.fact_acceptance!==false
    ||correction_id!==contentId('combined-process-identity-source-correction',body)
    ||!Array.isArray(body.changes)||!body.changes.length)fail('REVIEW_INVALID');
  const corrected=structuredClone(output),seen=new Set(),changes=[];
  const parties=new Set(createCombinedLawyerReadingDraft(input.basis).viewSelections.process.map(row=>row.party));
  for(const change of body.changes){
    if(!exact(change,['item_id','original_decision_id','identity_record_ref','party_label','evidence_span_ids','rationale'])
      ||seen.has(change.item_id)||typeof change.rationale!=='string'||!change.rationale.trim()||change.rationale.length>4000)fail('CHANGE_INVALID');
    seen.add(change.item_id);
    const item=request.items.find(row=>row.item_id===change.item_id),index=output.decisions.findIndex(row=>row.item_id===change.item_id);
    const original=output.decisions[index],claim=original?.relationship_claim;
    if(!item||item.view!=='process'||original?.state!=='SUPPORTED'||!equal(original.identity_record_ref,item.record_ref)
      ||claim?.references.length!==1||!equal(claim.references[0].record_ref,item.record_ref)
      ||change.original_decision_id!==contentId('combined-reading-view-link-decision',original))fail('ORIGINAL_DECISION_INVALID');
    const option=item.identity_options.find(row=>equal(row.record_ref,change.identity_record_ref));
    if(!option||equal(option.record_ref,item.record_ref)||!option.party_labels?.includes(change.party_label)
      ||!parties.has(change.party_label))fail('IDENTITY_NOT_OFFERED');
    const owner=input.basis.event_account.events.find(row=>row.event_id===claim.owner_event_id);
    if(!owner||owner.presentation.membership.state==='HELD'||!owner.members.some(row=>equal(row.record_ref,item.record_ref))
      ||!owner.context.some(row=>equal(row.record_ref,option.record_ref))
      ||!option.eligible_claim_owner_event_ids.includes(owner.event_id))fail('EXISTING_CONTEXT_REQUIRED');
    const target=request.records.find(row=>equal(row.record_ref,item.record_ref)),identity=request.records.find(row=>equal(row.record_ref,option.record_ref));
    if(!target||!identity||target.held_fields.length||identity.held_fields.length)fail('HELD_REFERENCE');
    const expected=[...new Set([...claim.references[0].evidence_span_ids,...identity.selected_evidence_span_ids])].sort();
    if(!Array.isArray(change.evidence_span_ids)||!equal([...change.evidence_span_ids].sort(),expected))fail('REVIEW_EVIDENCE_INVALID');
    const next=corrected.decisions[index];next.identity_record_ref=structuredClone(option.record_ref);next.party_label=change.party_label;
    next.relationship_claim.references.push({record_ref:structuredClone(option.record_ref),evidence_span_ids:[...identity.selected_evidence_span_ids]});
    changes.push({item_id:item.item_id,original_decision:structuredClone(original),corrected_decision:structuredClone(next),rationale:change.rationale});
  }
  validateCombinedReadingViewLinks(corrected,request,input);
  const receiptBody={schema:'combined-process-identity-source-correction-receipt/1',method:'AGENT_SOURCE_CORRECTION',
    request_id:request.request_id,parent_layout_id:body.parent_layout_id,original_output_id:body.original_output_id,
    corrected_output_id:contentId('combined-reading-view-link-output',corrected),correction_id,changes,
    changed_claim_text:0,changed_claim_owners:0,removed_original_citations:0,changed_facts:0,changed_event_memberships:0,
    provider_calls:0,fact_acceptance:false,human_review:'NOT_REVIEWED'};
  return {output:corrected,receipt:{...receiptBody,receipt_id:contentId('combined-process-identity-source-correction-receipt',receiptBody)}};
}
module.exports={correctReviewedProcessViewIdentity};
