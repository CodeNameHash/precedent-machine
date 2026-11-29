'use strict';
const assert=require('node:assert/strict');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {validateCombinedGroupingPacket,convertRecordedGroupingPacket}=require('./combined-event-grouping-packet');
const {encodeCombinedModelReferences}=require('./combined-model-reference-codec');

const COLLECTIONS=['decisions','context_edges','reference_resolutions'];
const QUOTE_KEYS=['record_id','evidence_span_id','source_unit_id','quotation'];
const OWNER_MODE='UNCHANGED_MEETING_OWNER_SELECTED_SPAN';
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&Object.keys(value).sort().join('|')===[...keys].sort().join('|');
const copy=value=>structuredClone(value);
const quoteFor=(record_id,span)=>({record_id,evidence_span_id:span.evidence_span_id,
  source_unit_id:span.source_unit_id,quotation:span.quotation});
const uniqueBy=(rows,key)=>{const values=rows.map(row=>row[key]);assert.equal(new Set(values).size,values.length,'GROUPING_EVIDENCE_CORRECTION_DUPLICATE_'+key);};

function exactSpan(span,units){
  assert(span&&typeof span.document_id==='string'&&Number.isSafeInteger(span.start_byte)
    &&Number.isSafeInteger(span.end_byte)&&span.start_byte>=0&&span.end_byte>span.start_byte
    &&typeof span.quotation==='string'&&Buffer.byteLength(span.quotation)===span.end_byte-span.start_byte,
  'GROUPING_EVIDENCE_CORRECTION_SPAN_INVALID');
  const unit=units.get(span.source_unit_id);
  assert(unit&&unit.text.includes(span.quotation),'GROUPING_EVIDENCE_CORRECTION_SOURCE_CHANGED');
  return span;
}

function contains(outer,inner){
  return outer.document_id===inner.document_id&&outer.source_unit_id===inner.source_unit_id
    &&outer.start_byte<=inner.start_byte&&outer.end_byte>=inner.end_byte
    &&Buffer.from(outer.quotation).subarray(inner.start_byte-outer.start_byte,inner.end_byte-outer.start_byte)
      .equals(Buffer.from(inner.quotation));
}

function checkedOwnerScope(scope,request,output,units){
  if(scope===null)return null;
  assert(exact(scope,['schema','mode','grouping_request_id','original_output_id','reviewer_kind','reviewer_id',
    'source_context','changes','human_review','fact_acceptance','scope_id'])
    &&scope.schema==='combined-grouping-owner-evidence-scope/1'&&scope.mode===OWNER_MODE
    &&scope.grouping_request_id===request.request_id&&scope.original_output_id===contentId('combined-grouping-output',output)
    &&scope.reviewer_kind==='AGENT_SOURCE_REVIEW'&&typeof scope.reviewer_id==='string'&&scope.reviewer_id.trim()
    &&scope.human_review==='NOT_REVIEWED'&&scope.fact_acceptance===false,
  'GROUPING_OWNER_EVIDENCE_SCOPE_INVALID');
  const {scope_id,...body}=scope;
  assert.equal(scope_id,contentId('combined-grouping-owner-evidence-scope',body),'GROUPING_OWNER_EVIDENCE_SCOPE_CHANGED');
  assert(Array.isArray(scope.source_context)&&scope.source_context.length>=2&&scope.source_context.length<=12
    &&Array.isArray(scope.changes)&&scope.changes.length>0&&scope.changes.length<=12,
  'GROUPING_OWNER_EVIDENCE_SCOPE_LIMIT');
  uniqueBy(scope.changes,'path');
  scope.source_context.forEach((unit,index)=>{
    assert(equal(unit,units.get(unit.source_unit_id))&&Number.isSafeInteger(unit.index)
      &&(!index||unit.index===scope.source_context[index-1].index+1),'GROUPING_OWNER_EVIDENCE_CONTEXT_CHANGED');
  });
  for(const change of scope.changes)assert(exact(change,['path','owner_record_id','replacement','rationale'])
    &&/^decisions\[\d+\]\.evidence\[\d+\]$/.test(change.path)&&exact(change.replacement,QUOTE_KEYS)
    &&typeof change.rationale==='string'&&change.rationale.trim().length>0&&change.rationale.length<=4000,
  'GROUPING_OWNER_EVIDENCE_CHANGE_INVALID');
  return copy(scope);
}

function prepareEvidenceCorrection({request,output,owner_evidence_scope=null}){
  let failure=null;
  try{validateCombinedGroupingPacket(output,request);}catch(error){failure=error.message;}
  assert.equal(failure,'COMBINED_GROUPING_PACKET_EVIDENCE_INVALID','GROUPING_EVIDENCE_CORRECTION_EVIDENCE_FAILURE_REQUIRED');
  for(const [rows,key]of [[request.records,'record_ref'],[request.evidence,'evidence_span_id'],[request.source_units,'source_unit_id']]){
    if(key==='record_ref')uniqueBy(rows.map(row=>({record_id:row.record_ref.record_id})),'record_id');
    else uniqueBy(rows,key);
  }
  const records=new Map(request.records.map(row=>[row.record_ref.record_id,row]));
  const units=new Map(request.source_units.map(row=>[row.source_unit_id,row]));
  const spans=new Map(request.evidence.map(row=>[row.evidence_span_id,row]));
  const ownerScope=checkedOwnerScope(owner_evidence_scope,request,output,units),usedOwnerPaths=[];
  const known=new Map(spans);
  for(const issue of [...request.reference_limitations,...(request.context_reference_limitations||[])]){
    const existing=known.get(issue.evidence.evidence_span_id);
    if(existing)for(const key of ['document_id','source_unit_id','start_byte','end_byte','quotation'])
      assert.equal(existing[key],issue.evidence[key],'GROUPING_EVIDENCE_CORRECTION_SPAN_CONFLICT');
    else known.set(issue.evidence.evidence_span_id,issue.evidence);
  }
  const targets=[];
  for(const collection of COLLECTIONS){
    assert(Array.isArray(output[collection]),'GROUPING_EVIDENCE_CORRECTION_COLLECTION_INVALID');
    output[collection].forEach((row,index)=>{
      assert(Array.isArray(row.evidence)&&row.evidence.length,'GROUPING_EVIDENCE_CORRECTION_QUOTES_REQUIRED');
      const issue=collection==='reference_resolutions'
        ?request.reference_limitations.find(item=>item.unresolved_reference_id===row.unresolved_reference_id):null;
      row.evidence.forEach((quote,position)=>{
        assert(exact(quote,QUOTE_KEYS),'GROUPING_EVIDENCE_CORRECTION_QUOTE_INVALID');
        const record=records.get(quote.record_id),span=known.get(quote.evidence_span_id);
        assert(record&&span&&quote.source_unit_id===span.source_unit_id&&quote.quotation===span.quotation,
          'GROUPING_EVIDENCE_CORRECTION_UNKNOWN_OR_CHANGED_QUOTE');
        exactSpan(span,units);
        const permittedIssue=issue&&quote.record_id===issue.related_record_ref.record_id
          &&quote.evidence_span_id===issue.evidence.evidence_span_id;
        if(record.evidence_span_ids.includes(quote.evidence_span_id)||permittedIssue)return;
        const targetPath=`${collection}[${index}].evidence[${position}]`;
        let allowed=record.evidence_span_ids.map(id=>exactSpan(spans.get(id),units))
          .filter(selected=>contains(selected,span)||contains(span,selected))
          .map(selected=>quoteFor(quote.record_id,selected));
        const ownerChange=ownerScope?.changes.find(change=>change.path===targetPath);
        if(ownerChange){
          const replacement=ownerChange.replacement,selected=spans.get(replacement.evidence_span_id);
          const contextIds=new Set(ownerScope.source_context.map(unit=>unit.source_unit_id));
          const child=records.get(row.record_id),ownerDecision=output.decisions.find(item=>item.record_id===quote.record_id);
          assert(!allowed.length&&collection==='decisions'&&row.disposition==='OWNED'
            &&row.owner_record_id===quote.record_id&&row.record_id!==quote.record_id
            &&ownerChange.owner_record_id===quote.record_id&&replacement.record_id===quote.record_id
            &&record.record_ref.concept_id==='meeting.occurrence'&&ownerDecision?.disposition==='SEPARATE'
            &&record.evidence_span_ids.includes(replacement.evidence_span_id)&&selected
            &&equal(replacement,quoteFor(quote.record_id,exactSpan(selected,units)))
            &&selected.document_id===span.document_id&&selected.source_unit_id!==span.source_unit_id
            &&contextIds.has(span.source_unit_id)&&contextIds.has(selected.source_unit_id)
            &&row.evidence.some(item=>item.record_id===row.record_id&&child?.evidence_span_ids.includes(item.evidence_span_id)
              &&contextIds.has(item.source_unit_id)&&equal(item,quoteFor(row.record_id,spans.get(item.evidence_span_id)))),
          'GROUPING_OWNER_EVIDENCE_REPLACEMENT_REFUSED');
          allowed=[copy(replacement)];usedOwnerPaths.push(targetPath);
        }
        assert(allowed.length||collection==='context_edges','GROUPING_EVIDENCE_CORRECTION_NO_SAME_SOURCE_REPLACEMENT');
        const {evidence,...locked_row}=row;
        const target={path:targetPath,collection,index,position,
          original:copy(quote),original_span:copy(span),record:copy(record),locked_row:copy(locked_row),
          retained_row_evidence:copy(evidence),source_unit:copy(units.get(span.source_unit_id)),allowed_replacements:allowed};
        if(ownerChange)Object.assign(target,{replacement_mode:OWNER_MODE,source_context:copy(ownerScope.source_context),
          prior_source_review:copy(ownerChange)});
        targets.push({...target,target_id:contentId('grouping-evidence-correction-target',target)});
      });
    });
  }
  if(ownerScope)assert.deepEqual(usedOwnerPaths.sort(),ownerScope.changes.map(change=>change.path).sort(),
    'GROUPING_OWNER_EVIDENCE_SCOPE_UNUSED');
  assert(targets.length>0&&targets.length<=32,'GROUPING_EVIDENCE_CORRECTION_TARGET_LIMIT');
  const body={schema:ownerScope?'combined-grouping-evidence-correction-request/2':'combined-grouping-evidence-correction-request/1',grouping_request_id:request.request_id,
    original_output_id:contentId('combined-grouping-output',output),targets,
    selected_fact_mutations:0,grouping_decision_mutations:0,human_review:'NOT_REVIEWED',fact_acceptance:false};
  if(ownerScope)body.owner_evidence_scope=ownerScope;
  return {...body,correction_request_id:contentId('combined-grouping-evidence-correction-request',body)};
}

function applyEvidenceCorrection({request,output,correction_request,correction_output}){
  const ownerScope=correction_request.owner_evidence_scope||null;
  assert.deepEqual(correction_request,prepareEvidenceCorrection({request,output,owner_evidence_scope:ownerScope}),'GROUPING_EVIDENCE_CORRECTION_REQUEST_CHANGED');
  assert(exact(correction_output,['schema','correction_request_id','operations','human_review','fact_acceptance'])
    &&correction_output.schema===(ownerScope?'combined-grouping-evidence-correction-output/2':'combined-grouping-evidence-correction-output/1')
    &&correction_output.correction_request_id===correction_request.correction_request_id
    &&correction_output.human_review==='NOT_REVIEWED'&&correction_output.fact_acceptance===false
    &&Array.isArray(correction_output.operations),'GROUPING_EVIDENCE_CORRECTION_OUTPUT_INVALID');
  const operations=correction_output.operations;
  uniqueBy(operations,'target_id');
  assert.deepEqual(operations.map(row=>row.target_id).sort(),correction_request.targets.map(row=>row.target_id).sort(),
    'GROUPING_EVIDENCE_CORRECTION_TARGETS_CHANGED');
  const byId=new Map(operations.map(row=>[row.target_id,row]));
  const adjusted=copy(output),changes=[];
  for(const target of [...correction_request.targets].reverse()){
    const operation=byId.get(target.target_id);
    assert(exact(operation,['target_id','state','replacements','rationale'])
      &&['CHECKED_REPLACEMENT','HOLD'].includes(operation.state)
      &&Array.isArray(operation.replacements)&&typeof operation.rationale==='string'
      &&operation.rationale.trim().length>0&&operation.rationale.length<=4000,'GROUPING_EVIDENCE_CORRECTION_OPERATION_INVALID');
    assert.equal(operation.state,'CHECKED_REPLACEMENT','GROUPING_EVIDENCE_CORRECTION_SOURCE_HOLD');
    assert(operation.replacements.length>0&&operation.replacements.length<=target.allowed_replacements.length,
      'GROUPING_EVIDENCE_CORRECTION_REPLACEMENTS_INVALID');
    uniqueBy(operation.replacements,'evidence_span_id');
    for(const replacement of operation.replacements){
      assert(exact(replacement,QUOTE_KEYS)&&target.allowed_replacements.some(allowed=>equal(allowed,replacement)),
        'GROUPING_EVIDENCE_CORRECTION_REPLACEMENT_NOT_ALLOWED');
    }
    adjusted[target.collection][target.index].evidence.splice(target.position,1,...copy(operation.replacements));
    changes.unshift({target_id:target.target_id,path:target.path,original:copy(target.original),
      replacements:copy(operation.replacements),rationale:operation.rationale});
  }
  let validation,conversion=null;
  try{validation=validateCombinedGroupingPacket(adjusted,request);}catch{
    conversion=convertRecordedGroupingPacket(adjusted,{request,...encodeCombinedModelReferences(request)});
    assert(conversion.receipt.changes.every(row=>['EXPAND_EXACT_RECORD_REFERENCE',
      'REMOVE_DUPLICATE_UNRESOLVED_COMPARATOR_CITATION','MOVE_UNRESOLVED_REFERENCE_COMPARATOR_TO_AUDIT',
      'REMOVE_DUPLICATE_EDGE_CITATION','RESTORE_PINNED_SELECTED_VALUE_FROM_EXACT_UNRESOLVED_REFERENCE_TEXT',
      'RESTORE_PINNED_SELECTED_VALUE_FROM_EXACT_PROPOSED_REFERENCE_TEXT'].includes(row.operation)),
    'GROUPING_EVIDENCE_CORRECTION_OTHER_CONVERSION_REFUSED');
    validation=conversion.validation;
  }
  const corrected=conversion?.output||adjusted;
  const body={schema:ownerScope?'combined-grouping-evidence-correction/2':'combined-grouping-evidence-correction/1',correction_request_id:correction_request.correction_request_id,
    grouping_request_id:request.request_id,original_output_id:correction_request.original_output_id,
    output_id:contentId('combined-grouping-output',corrected),changes,subsequent_conversion:conversion?.receipt||null,
    selected_fact_mutations:0,grouping_decision_mutations:0,
    source_review:'REQUIRED',human_review:'NOT_REVIEWED',fact_acceptance:false};
  if(ownerScope)Object.assign(body,{replacement_mode:OWNER_MODE,owner_evidence_scope_id:ownerScope.scope_id});
  return {output:corrected,validation,receipt:{...body,correction_id:contentId('combined-grouping-evidence-correction',body)}};
}

function verifyEvidenceCorrectionReview(result,review){
  assert(exact(review,['schema','correction_id','reviewer_kind','reviewer_id','findings','conversion_review','human_review','fact_acceptance'])
    &&review.schema==='combined-grouping-evidence-correction-source-review/1'
    &&review.correction_id===result.receipt.correction_id&&review.reviewer_kind==='AGENT_SOURCE_REVIEW'
    &&typeof review.reviewer_id==='string'&&review.reviewer_id.trim().length>0
    &&review.human_review==='NOT_REVIEWED'&&review.fact_acceptance===false&&Array.isArray(review.findings),
  'GROUPING_EVIDENCE_CORRECTION_SOURCE_REVIEW_INVALID');
  uniqueBy(review.findings,'target_id');
  assert.deepEqual(review.findings.map(row=>row.target_id).sort(),result.receipt.changes.map(row=>row.target_id).sort(),
    'GROUPING_EVIDENCE_CORRECTION_REVIEW_COVERAGE_CHANGED');
  for(const row of review.findings)assert(exact(row,['target_id','state','rationale'])&&row.state==='SUPPORTED_REPLACEMENT'
    &&typeof row.rationale==='string'&&row.rationale.trim().length>0,'GROUPING_EVIDENCE_CORRECTION_SOURCE_NOT_CHECKED');
  assert(Array.isArray(review.conversion_review),'GROUPING_EVIDENCE_CORRECTION_CONVERSION_REVIEW_REQUIRED');
  uniqueBy(review.conversion_review,'path');
  assert.deepEqual(review.conversion_review.map(row=>row.path).sort(),
    (result.receipt.subsequent_conversion?.changes||[]).map(row=>row.path).sort(),
  'GROUPING_EVIDENCE_CORRECTION_CONVERSION_REVIEW_COVERAGE_CHANGED');
  for(const row of review.conversion_review)assert(exact(row,['path','state','rationale'])&&row.state==='SUPPORTED_FORMAT_ONLY'
    &&typeof row.rationale==='string'&&row.rationale.trim().length>0,'GROUPING_EVIDENCE_CORRECTION_CONVERSION_NOT_CHECKED');
  return true;
}

module.exports={prepareEvidenceCorrection,applyEvidenceCorrection,verifyEvidenceCorrectionReview,OWNER_MODE};
