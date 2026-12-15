'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {validateCurrentCombinedContext}=require('./combined-current-context-request');
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&equal(Object.keys(value).sort(),[...keys].sort());
const clone=value=>structuredClone(value);
const fail=code=>{throw Error('COMBINED_CONTEXT_IDENTITY_CORRECTION_'+code);};
const exclusions=['AGREEMENT_GOVERNS_ACTIVITY','CAUSATION','TIMING','OWNERSHIP','BID'];

function correctReviewedCurrentContextIdentity({input,request,output,correction}){
  const originalValidation=validateCurrentCombinedContext(output,request,input);
  const {correction_id,...body}=correction||{};
  if(!exact(body,['schema','request_id','original_output_id','parent_event_account_id','parent_layout_id',
    'reviewer_kind','human_review','fact_acceptance','changes'])
    ||body.schema!=='combined-context-identity-source-correction/1'||body.request_id!==request.request_id
    ||body.original_output_id!==contentId('combined-event-context-output',output)
    ||body.parent_event_account_id!==input.basis.event_account.event_account_id
    ||body.parent_layout_id!==input.basis.layout.layout_id||body.reviewer_kind!=='AGENT_SOURCE_CORRECTION'
    ||body.human_review!=='NOT_REVIEWED'||body.fact_acceptance!==false
    ||correction_id!==contentId('combined-context-identity-source-correction',body)
    ||!Array.isArray(body.changes)||!body.changes.length)fail('REVIEW_INVALID');
  const corrected=clone(output),changes=[],seen=new Set();
  for(const change of body.changes){
    if(!exact(change,['context_record_ref','destination_anchor_record_ref','original_record_check_id',
      'participant_label','purpose','excluded_inferences','evidence','rationale'])
      ||change.purpose!=='PARTICIPANT_IDENTITY_ONLY'||!equal(change.excluded_inferences,exclusions)
      ||typeof change.participant_label!=='string'||!change.participant_label.trim()
      ||typeof change.rationale!=='string'||!change.rationale.trim()||change.rationale.length>4000)fail('CHANGE_INVALID');
    const context=request.records.find(row=>equal(row.record_ref,change.context_record_ref));
    const destination=request.records.find(row=>equal(row.record_ref,change.destination_anchor_record_ref));
    const original=output.record_checks.find(row=>row.record_id===context?.record_ref.record_id);
    if(!context||!destination||context.required_unresolved||destination.required_unresolved
      ||context.case_id!==destination.case_id||context.record_ref.record_id===destination.record_ref.record_id
      ||original?.state!=='NO_CONTEXT_EDGE'||seen.has(context.record_ref.record_id)
      ||change.original_record_check_id!==contentId('combined-event-context-record-check',original))fail('ORIGINAL_CHECK_INVALID');
    seen.add(context.record_ref.record_id);
    const owner=input.basis.event_account.events.find(event=>equal(event.anchor.record_ref,destination.record_ref));
    const contextOwner=input.basis.event_account.events.find(event=>event.members.some(ref=>equal(ref.record_ref,context.record_ref)));
    if(!owner||!contextOwner||owner===contextOwner||owner.presentation.membership.state==='HELD'
      ||contextOwner.presentation.membership.state==='HELD'||owner.context.some(ref=>equal(ref.record_ref,context.record_ref)))fail('OWNERSHIP_INVALID');
    const value=context.value,labels=[value.bidder,value.position_owner,value.recipient,
      ...['actors','parties','recipients'].flatMap(key=>Array.isArray(value[key])?value[key]:[])];
    if(!labels.includes(change.participant_label)||!Array.isArray(change.evidence)
      ||![context.record_ref.record_id,destination.record_ref.record_id].every(id=>change.evidence.some(quote=>
        quote.record_id===id&&typeof quote.quotation==='string'&&quote.quotation.includes(change.participant_label))))fail('PARTICIPANT_EVIDENCE_INVALID');
    const edge={event_anchor_record_id:destination.record_ref.record_id,context_record_id:context.record_ref.record_id,
      evidence:clone(change.evidence),rationale:'Agent source correction, participant identity only. '+change.rationale+
        ' This does not establish agreement governance, causation, timing, ownership or a bid.'};
    corrected.context_edges.push(edge);
    const check=corrected.record_checks.find(row=>row.record_id===context.record_ref.record_id);
    check.state='CONTEXT_EDGES_PROPOSED';check.rationale=edge.rationale;
    changes.push({original_record_check:clone(original),corrected_record_check:clone(check),added_edge:clone(edge),
      participant_label:change.participant_label,purpose:change.purpose,excluded_inferences:clone(exclusions)});
  }
  const validation=validateCurrentCombinedContext(corrected,request,input);
  const receiptBody={schema:'combined-context-identity-source-correction-receipt/1',method:'AGENT_SOURCE_CORRECTION',
    request_id:request.request_id,parent_event_account_id:body.parent_event_account_id,parent_layout_id:body.parent_layout_id,
    original_output_id:body.original_output_id,original_validation_id:originalValidation.validation_id,
    corrected_output_id:contentId('combined-event-context-output',corrected),validation_id:validation.validation_id,
    correction_id,changes,original_native_output_retained:true,
    corrected_output_origin:'RECORDED_MODEL_PLUS_EXPLICIT_AGENT_SOURCE_CORRECTION',
    changed_existing_edges:0,changed_fact_records:0,changed_event_owners:0,changed_dates:0,changed_claim_text:0,
    application_state:'NOT_APPLIED',dependent_consumers:'REBIND_REQUIRED_AFTER_APPLICATION',
    human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  return {output:corrected,validation,receipt:{...receiptBody,
    receipt_id:contentId('combined-context-identity-source-correction-receipt',receiptBody)}};
}
module.exports={correctReviewedCurrentContextIdentity};
