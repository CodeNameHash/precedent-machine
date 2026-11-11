'use strict';
const assert=require('node:assert/strict');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const ordinary=require('./combined-grouping-evidence-correction');
const {validateCombinedGroupingPacket}=require('./combined-event-grouping-packet');

const MODE='UNCHANGED_SAME_PARAGRAPH_CONTACT_OWNER';
const QUOTE_KEYS=['record_id','evidence_span_id','source_unit_id','quotation'];
const copy=value=>structuredClone(value);
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&Object.keys(value).sort().join('|')===[...keys].sort().join('|');
const quoteFor=(id,span)=>({record_id:id,evidence_span_id:span.evidence_span_id,
  source_unit_id:span.source_unit_id,quotation:span.quotation});
const withoutEvidence=row=>{const{evidence,...rest}=row;return rest;};

function preparation({request,output,contact_owner_scope}){
  let failure=null;try{validateCombinedGroupingPacket(output,request);}catch(error){failure=error.message;}
  assert.equal(failure,'COMBINED_GROUPING_PACKET_EVIDENCE_INVALID','CONTACT_OWNER_ORIGINAL_FAILURE_REQUIRED');
  const scope=contact_owner_scope;
  assert(exact(scope,['schema','mode','grouping_request_id','original_output_id','changes','reviewer_kind','reviewer_id',
    'human_review','fact_acceptance','scope_id'])&&scope.schema==='combined-grouping-contact-owner-scope/1'
    &&scope.mode===MODE&&scope.grouping_request_id===request.request_id
    &&scope.original_output_id===contentId('combined-grouping-output',output)
    &&scope.reviewer_kind==='AGENT_SOURCE_REVIEW'&&typeof scope.reviewer_id==='string'&&scope.reviewer_id.trim()
    &&scope.human_review==='NOT_REVIEWED'&&scope.fact_acceptance===false,
  'CONTACT_OWNER_SCOPE_INVALID');
  const {scope_id,...scopeBody}=scope;
  assert.equal(scope_id,contentId('combined-grouping-contact-owner-scope',scopeBody),'CONTACT_OWNER_SCOPE_CHANGED');
  assert(Array.isArray(scope.changes)&&scope.changes.length>0&&scope.changes.length<=8
    &&new Set(scope.changes.map(row=>row.path)).size===scope.changes.length,'CONTACT_OWNER_SCOPE_LIMIT');
  const records=new Map(request.records.map(row=>[row.record_ref.record_id,row]));
  const spans=new Map(request.evidence.map(row=>[row.evidence_span_id,row]));
  const units=new Map(request.source_units.map(row=>[row.source_unit_id,row]));
  const decisions=new Map(output.decisions.map(row=>[row.record_id,row]));
  const checkedSpan=id=>{
    const span=spans.get(id),unit=span&&units.get(span.source_unit_id);
    assert(span&&unit&&typeof span.document_id==='string'&&Number.isSafeInteger(span.start_byte)
      &&Number.isSafeInteger(span.end_byte)&&span.start_byte>=0&&span.end_byte>span.start_byte
      &&Buffer.byteLength(span.quotation)===span.end_byte-span.start_byte&&unit.text.includes(span.quotation),
    'CONTACT_OWNER_SOURCE_SPAN_INVALID');return span;
  };
  const sameSource=(a,b)=>a.document_id===b.document_id&&a.source_unit_id===b.source_unit_id;
  const baseOutput=copy(output),contactTargets=[];
  for(const change of scope.changes){
    assert(exact(change,['path','owner_record_id','replacement','rationale'])&&exact(change.replacement,QUOTE_KEYS)
      &&typeof change.rationale==='string'&&change.rationale.trim()&&change.rationale.length<=4000,
    'CONTACT_OWNER_CHANGE_INVALID');
    const match=/^decisions\[(\d+)\]\.evidence\[(\d+)\]$/.exec(change.path);
    assert(match,'CONTACT_OWNER_PATH_INVALID');
    const index=Number(match[1]),position=Number(match[2]),row=output.decisions[index];
    const original=row?.evidence[position],replacement=change.replacement;
    const owner=records.get(change.owner_record_id),child=row&&records.get(row.record_id);
    assert(original&&exact(original,QUOTE_KEYS)&&child&&owner&&row.disposition==='OWNED'
      &&row.owner_record_id===change.owner_record_id&&row.record_id!==change.owner_record_id
      &&original.record_id===change.owner_record_id&&replacement.record_id===change.owner_record_id
      &&owner.record_ref.concept_id==='contact.event'&&decisions.get(change.owner_record_id)?.disposition==='SEPARATE'
      &&!owner.evidence_span_ids.includes(original.evidence_span_id)
      &&owner.evidence_span_ids.includes(replacement.evidence_span_id),'CONTACT_OWNER_RELATION_INVALID');
    const originalSpan=checkedSpan(original.evidence_span_id),selected=checkedSpan(replacement.evidence_span_id);
    assert(equal(original,quoteFor(owner.record_ref.record_id,originalSpan))
      &&equal(replacement,quoteFor(owner.record_ref.record_id,selected))&&sameSource(originalSpan,selected)
      &&owner.source_unit_ids.includes(selected.source_unit_id)&&child.source_unit_ids.includes(selected.source_unit_id),
    'CONTACT_OWNER_SAME_SOURCE_REQUIRED');
    const selectedChild=row.evidence.filter(item=>item.record_id===row.record_id
      &&child.evidence_span_ids.includes(item.evidence_span_id)&&equal(item,quoteFor(row.record_id,checkedSpan(item.evidence_span_id)))
      &&sameSource(checkedSpan(item.evidence_span_id),selected));
    assert(selectedChild.length,'CONTACT_OWNER_CHILD_SOURCE_REQUIRED');
    const refMatches=(from,to)=> (from.value.related_event_references||[]).filter(ref=>{
      if(ref.kind!=='CANDIDATE'||ref.candidate_id!==to.record_ref.record_id||ref.concept_id!==to.record_ref.concept_id)return false;
      if(!to.evidence_span_ids.includes(ref.evidence_span_id))return false;
      return sameSource(checkedSpan(ref.evidence_span_id),selected);
    });
    const paths=[];
    for(const ref of refMatches(child,owner))paths.push({records:[copy(child),copy(owner)],references:[copy(ref)]});
    for(const intermediary of request.records){
      if(intermediary===child||intermediary===owner||!intermediary.source_unit_ids.includes(selected.source_unit_id))continue;
      const disposition=decisions.get(intermediary.record_ref.record_id);
      if(disposition?.disposition!=='OWNED'||disposition.owner_record_id!==owner.record_ref.record_id)continue;
      for(const first of refMatches(child,intermediary))for(const second of refMatches(intermediary,owner))
        paths.push({records:[copy(child),copy(intermediary),copy(owner)],references:[copy(first),copy(second)]});
    }
    assert(paths.length>0&&paths.length<=4,'CONTACT_OWNER_EXISTING_TYPED_PATH_REQUIRED');
    const target={path:change.path,collection:'decisions',index,position,original:copy(original),original_span:copy(originalSpan),
      record:copy(owner),locked_row:copy(withoutEvidence(row)),retained_row_evidence:copy(row.evidence),
      source_unit:copy(units.get(selected.source_unit_id)),allowed_replacements:[copy(replacement)],replacement_mode:MODE,
      existing_typed_paths:paths,prior_source_review:copy(change)};
    contactTargets.push({...target,target_id:contentId('grouping-contact-owner-correction-target',target)});
    baseOutput.decisions[index].evidence[position]=copy(replacement);
  }
  const ordinaryRequest=ordinary.prepareEvidenceCorrection({request,output:baseOutput});
  const targets=[...ordinaryRequest.targets,...contactTargets].sort((a,b)=>a.index-b.index||a.position-b.position);
  assert(new Set(targets.map(row=>row.path)).size===targets.length,'CONTACT_OWNER_TARGET_OVERLAP');
  const body={schema:'combined-grouping-contact-owner-correction-request/1',grouping_request_id:request.request_id,
    original_output_id:contentId('combined-grouping-output',output),contact_owner_scope:copy(scope),targets,
    ordinary_correction_request_id:ordinaryRequest.correction_request_id,selected_fact_mutations:0,grouping_decision_mutations:0,
    human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {correction_request:{...body,correction_request_id:contentId('combined-grouping-contact-owner-correction-request',body)},
    baseOutput,ordinaryRequest,contactTargets};
}

function prepareContactOwnerCorrection(options){return preparation(options).correction_request;}

function applyContactOwnerCorrection({request,output,correction_request,correction_output}){
  const prepared=preparation({request,output,contact_owner_scope:correction_request.contact_owner_scope});
  assert.deepEqual(correction_request,prepared.correction_request,'CONTACT_OWNER_REQUEST_CHANGED');
  assert(exact(correction_output,['schema','correction_request_id','operations','human_review','fact_acceptance'])
    &&correction_output.schema==='combined-grouping-contact-owner-correction-output/1'
    &&correction_output.correction_request_id===correction_request.correction_request_id
    &&correction_output.human_review==='NOT_REVIEWED'&&correction_output.fact_acceptance===false
    &&Array.isArray(correction_output.operations),'CONTACT_OWNER_OUTPUT_INVALID');
  assert.deepEqual(correction_output.operations.map(row=>row.target_id).sort(),correction_request.targets.map(row=>row.target_id).sort(),
    'CONTACT_OWNER_OPERATIONS_CHANGED');
  const operations=new Map(correction_output.operations.map(row=>[row.target_id,row])),contactChanges=[];
  for(const target of prepared.contactTargets){
    const op=operations.get(target.target_id);
    assert(exact(op,['target_id','state','replacements','rationale'])&&op.state==='CHECKED_REPLACEMENT'
      &&equal(op.replacements,target.allowed_replacements)&&typeof op.rationale==='string'&&op.rationale.trim()
      &&op.rationale.length<=4000,'CONTACT_OWNER_REPLACEMENT_NOT_ALLOWED');
    contactChanges.push({target_id:target.target_id,path:target.path,original:copy(target.original),
      replacements:copy(op.replacements),rationale:op.rationale});
  }
  const ordinaryOutput={schema:'combined-grouping-evidence-correction-output/1',
    correction_request_id:prepared.ordinaryRequest.correction_request_id,
    operations:prepared.ordinaryRequest.targets.map(target=>copy(operations.get(target.target_id))),
    human_review:'NOT_REVIEWED',fact_acceptance:false};
  const corrected=ordinary.applyEvidenceCorrection({request,output:prepared.baseOutput,
    correction_request:prepared.ordinaryRequest,correction_output:ordinaryOutput});
  assert.deepEqual(corrected.output.decisions.map(withoutEvidence),output.decisions.map(withoutEvidence),
    'CONTACT_OWNER_GROUPING_DECISIONS_CHANGED');
  const body={schema:'combined-grouping-contact-owner-correction/1',correction_request_id:correction_request.correction_request_id,
    grouping_request_id:request.request_id,original_output_id:correction_request.original_output_id,
    output_id:contentId('combined-grouping-output',corrected.output),contact_owner_scope_id:correction_request.contact_owner_scope.scope_id,
    changes:[...corrected.receipt.changes,...contactChanges].sort((a,b)=>a.path.localeCompare(b.path)),
    subsequent_conversion:copy(corrected.receipt.subsequent_conversion),ordinary_correction:copy(corrected.receipt),
    selected_fact_mutations:0,grouping_decision_mutations:0,source_review:'REQUIRED',human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {output:corrected.output,validation:validateCombinedGroupingPacket(corrected.output,request),
    receipt:{...body,correction_id:contentId('combined-grouping-contact-owner-correction',body)}};
}

module.exports={MODE,prepareContactOwnerCorrection,applyContactOwnerCorrection,
  verifyContactOwnerCorrectionReview:ordinary.verifyEvidenceCorrectionReview};
