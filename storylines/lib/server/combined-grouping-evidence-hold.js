'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {prepareEvidenceCorrection}=require('./combined-grouping-evidence-correction');
const {convertRecordedGroupingPacket}=require('./combined-event-grouping-packet');
const {encodeCombinedModelReferences}=require('./combined-model-reference-codec');

function deferHeldEvidence({request,output,correction_request,correction_output,allow_pinned_value_restoration=false}){
  assert.deepEqual(correction_request,prepareEvidenceCorrection({request,output}),'EVIDENCE_HOLD_REQUEST_CHANGED');
  assert.equal(correction_output.schema,'combined-grouping-evidence-correction-output/1');
  assert.equal(correction_output.correction_request_id,correction_request.correction_request_id);
  assert.equal(correction_output.human_review,'NOT_REVIEWED');assert.equal(correction_output.fact_acceptance,false);
  assert.deepEqual(Object.keys(correction_output).sort(),['correction_request_id','fact_acceptance','human_review','operations','schema']);
  assert.equal(correction_output.operations.length,correction_request.targets.length);
  const adjusted=structuredClone(output),held=[],replaced=[],edges=new Set(),references=new Set();
  for(const target of [...correction_request.targets].reverse()){
    const operations=correction_output.operations.filter(o=>o.target_id===target.target_id);assert.equal(operations.length,1);
    const operation=operations[0];
    assert.deepEqual(Object.keys(operation).sort(),['rationale','replacements','state','target_id']);
    assert(['HOLD','CHECKED_REPLACEMENT'].includes(operation.state),'EVIDENCE_HOLD_STATE_INVALID');
    assert(typeof operation.rationale==='string'&&operation.rationale.trim(),'EVIDENCE_HOLD_REASON_REQUIRED');
    assert(['context_edges','reference_resolutions'].includes(target.collection),'EVIDENCE_HOLD_OWNERSHIP_REFUSED');
    if(operation.state==='CHECKED_REPLACEMENT'){
      assert(Array.isArray(operation.replacements)&&operation.replacements.length>0
        &&operation.replacements.length<=target.allowed_replacements.length,'EVIDENCE_HOLD_REPLACEMENTS_INVALID');
      assert.equal(new Set(operation.replacements.map(row=>row.evidence_span_id)).size,operation.replacements.length);
      for(const replacement of operation.replacements)assert(target.allowed_replacements.some(allowed=>
        require('node:util').isDeepStrictEqual(allowed,replacement)),'EVIDENCE_HOLD_REPLACEMENT_NOT_ALLOWED');
      adjusted[target.collection][target.index].evidence.splice(target.position,1,...structuredClone(operation.replacements));
      replaced.unshift({target_id:target.target_id,path:target.path,original_citation:structuredClone(target.original),
        replacements:structuredClone(operation.replacements),rationale:operation.rationale});
      continue;
    }
    assert.deepEqual(operation.replacements,[]);
    const original=output[target.collection][target.index];
    held.unshift({target_id:target.target_id,path:target.path,original_row:structuredClone(original),
      original_citation:structuredClone(target.original),model_hold_reason:operation.rationale,state:'WITHHELD_UNRESOLVED'});
    if(target.collection==='context_edges')edges.add(target.index);
    else references.add(target.index);
  }
  assert(held.length,'EVIDENCE_HOLD_REQUIRED');
  adjusted.context_edges=adjusted.context_edges.filter((edge,index)=>!edges.has(index));
  for(const index of references){
    const row=adjusted.reference_resolutions[index],issue=request.reference_limitations.find(i=>i.unresolved_reference_id===row.unresolved_reference_id);
    assert(issue,'EVIDENCE_HOLD_REFERENCE_REQUIRED');
    const record=request.records.find(r=>r.record_ref.record_id===issue.related_record_ref.record_id);
    assert(record,'EVIDENCE_HOLD_RECORD_REQUIRED');
    row.state='UNRESOLVED';row.target_field=null;row.proposed_target_record_refs=[];
    row.owner_record_ref=structuredClone(record.record_ref);row.selected_value=structuredClone(record.value);
    row.evidence=[{record_id:record.record_ref.record_id,evidence_span_id:issue.evidence.evidence_span_id,
      source_unit_id:issue.evidence.source_unit_id,quotation:issue.evidence.quotation}];
    row.rationale='The evidence-only source check withheld the proposed link. The original reference and exact source wording remain unresolved.';
  }
  assert.deepEqual(adjusted.decisions,output.decisions,'EVIDENCE_HOLD_OWNERSHIP_CHANGED');
  const result=convertRecordedGroupingPacket(adjusted,{request,...encodeCombinedModelReferences(request)});
  assert(result.receipt.changes.every(c=>['EXPAND_EXACT_RECORD_REFERENCE','REMOVE_DUPLICATE_UNRESOLVED_COMPARATOR_CITATION',
    'MOVE_UNRESOLVED_REFERENCE_COMPARATOR_TO_AUDIT',...((replaced.length||allow_pinned_value_restoration)?[
      'RESTORE_PINNED_SELECTED_VALUE_FROM_EXACT_UNRESOLVED_REFERENCE_TEXT',
      'RESTORE_PINNED_SELECTED_VALUE_FROM_EXACT_PROPOSED_REFERENCE_TEXT']:[])].includes(c.operation)),'EVIDENCE_HOLD_OTHER_CONVERSION_REFUSED');
  assert.deepEqual(result.output.decisions,output.decisions,'EVIDENCE_HOLD_OWNERSHIP_CHANGED');
  const body={schema:replaced.length?'combined-grouping-evidence-hold/2':'combined-grouping-evidence-hold/1',request_id:request.request_id,
    correction_request_id:correction_request.correction_request_id,
    original_output_id:contentId('combined-grouping-output',output),held,...(replaced.length?{replaced_citations:replaced}:{}),
    withheld_context_edges:edges.size,unresolved_reference_resolutions:references.size,
    ownership_decisions_changed:0,selected_fact_mutations:0,source_semantics:'WITHHELD_NOT_ACCEPTED',
    subsequent_conversion:result.receipt,human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {...result,receipt:{...body,hold_id:contentId('combined-grouping-evidence-hold',body)}};
}
function verifyHoldReview(result,review){
  const mixed=result.receipt.schema==='combined-grouping-evidence-hold/2';
  assert.deepEqual(Object.keys(review).sort(),['fact_acceptance','findings','hold_id','human_review','reviewer_id','reviewer_kind','schema',
    ...(mixed?['replacement_findings','conversion_review']:[])].sort());
  assert.equal(review.schema,mixed?'combined-grouping-evidence-hold-review/2':'combined-grouping-evidence-hold-review/1');assert.equal(review.hold_id,result.receipt.hold_id);
  assert.equal(review.reviewer_kind,'AGENT_SOURCE_REVIEW');assert(typeof review.reviewer_id==='string'&&review.reviewer_id.trim());
  assert.equal(review.human_review,'NOT_REVIEWED');assert.equal(review.fact_acceptance,false);
  assert.equal(review.findings.length,result.receipt.held.length);
  for(const held of result.receipt.held){const rows=review.findings.filter(r=>r.target_id===held.target_id);assert.equal(rows.length,1);
    assert.deepEqual(Object.keys(rows[0]).sort(),['rationale','state','target_id']);assert.equal(rows[0].state,'WITHHELD_UNRESOLVED');
    assert(typeof rows[0].rationale==='string'&&rows[0].rationale.trim());}
  if(mixed){
    assert.equal(review.replacement_findings.length,result.receipt.replaced_citations.length);
    for(const target of result.receipt.replaced_citations){const rows=review.replacement_findings.filter(row=>row.target_id===target.target_id);
      assert.equal(rows.length,1);assert.deepEqual(Object.keys(rows[0]).sort(),['rationale','state','target_id']);
      assert.equal(rows[0].state,'SUPPORTED_REPLACEMENT');assert(typeof rows[0].rationale==='string'&&rows[0].rationale.trim());}
    assert.equal(review.conversion_review.length,result.receipt.subsequent_conversion.changes.length);
    for(const change of result.receipt.subsequent_conversion.changes){const rows=review.conversion_review.filter(row=>row.path===change.path);
      assert.equal(rows.length,1);assert.deepEqual(Object.keys(rows[0]).sort(),['path','rationale','state']);
      assert.equal(rows[0].state,'SUPPORTED_FORMAT_ONLY');assert(typeof rows[0].rationale==='string'&&rows[0].rationale.trim());}
  }
  return true;
}
module.exports={deferHeldEvidence,verifyHoldReview};
