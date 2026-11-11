'use strict';
const assert=require('node:assert/strict');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {decodeCombinedModelReferences}=require('./combined-model-reference-codec');
const {convertRecordedGroupingPacket}=require('./combined-event-grouping-packet');

function convertSelectedValueCopy(raw,binding){
  const request=binding.request,decoded=decodeCombinedModelReferences(raw,binding),adjusted=structuredClone(raw),changes=[];
  const resolve=value=>typeof value==='string'
    ?request.records.find(record=>record.record_ref.record_id===decodeCombinedModelReferences({record_id:value},binding).record_id)
    :request.records.find(record=>equal(record.record_ref,value));
  for(const [index,row]of decoded.reference_resolutions.entries()){
    const owner=resolve(row.owner_record_ref);
    assert(owner,'SELECTED_VALUE_COPY_OWNER_UNKNOWN');
    if(equal(row.selected_value,owner.value))continue;
    assert(changes.length===0,'SELECTED_VALUE_COPY_MULTIPLE_REFUSED');
    const issues=request.reference_limitations.filter(issue=>issue.unresolved_reference_id===row.unresolved_reference_id);
    assert(issues.length===1&&equal(issues[0].related_record_ref,owner.record_ref),'SELECTED_VALUE_COPY_OWNER_CHANGED');
    const issue=issues[0],copied=request.records.filter(record=>!equal(record.record_ref,owner.record_ref)&&equal(record.value,row.selected_value));
    assert(copied.length===1,'SELECTED_VALUE_COPY_EXACT_OTHER_RECORD_REQUIRED');
    assert(!owner.required_unresolved&&!owner.semantic_ownership_hold&&row.state==='PROPOSED_TARGETS'
      &&row.reference_list_complete===false&&issue.allowed_target_fields.includes(row.target_field)
      &&Array.isArray(row.proposed_target_record_refs)&&row.proposed_target_record_refs.length===1,
    'SELECTED_VALUE_COPY_PROPOSED_ENDPOINTS_REQUIRED');
    const target=resolve(row.proposed_target_record_refs[0]);
    assert(target&&target!==owner&&!target.required_unresolved&&!target.semantic_ownership_hold,'SELECTED_VALUE_COPY_TARGET_INVALID');
    assert(Array.isArray(row.evidence)&&row.evidence.length===2,'SELECTED_VALUE_COPY_ENDPOINT_PROOF_REQUIRED');
    for(const record of [owner,target]){
      const quotes=row.evidence.filter(quote=>quote.record_id===record.record_ref.record_id);
      assert(quotes.length===1,'SELECTED_VALUE_COPY_ENDPOINT_PROOF_REQUIRED');
      const quote=quotes[0],spans=request.evidence.filter(span=>span.evidence_span_id===quote.evidence_span_id);
      const span=record===owner&&issue.evidence.evidence_span_id===quote.evidence_span_id?issue.evidence:spans.length===1?spans[0]:null;
      assert(span&&(record.evidence_span_ids.includes(quote.evidence_span_id)||record===owner&&span===issue.evidence)
        &&equal(quote,{record_id:record.record_ref.record_id,evidence_span_id:span.evidence_span_id,
          source_unit_id:span.source_unit_id,quotation:span.quotation}), 'SELECTED_VALUE_COPY_SELECTED_PROOF_REQUIRED');
      const units=request.source_units.filter(unit=>unit.source_unit_id===span.source_unit_id);
      assert(units.length===1&&units[0].text.includes(span.quotation),'SELECTED_VALUE_COPY_SOURCE_CHANGED');
    }
    adjusted.reference_resolutions[index].selected_value=structuredClone(owner.value);
    changes.push({path:`reference_resolutions[${index}].selected_value`,operation:'RESTORE_EXACT_OWNER_VALUE_AFTER_OTHER_RECORD_COPY',
      original:structuredClone(row.selected_value),replacement:structuredClone(owner.value),
      copied_record_ref:structuredClone(copied[0].record_ref),retained_owner_record_ref:structuredClone(owner.record_ref),
      retained_target_record_ref:structuredClone(target.record_ref),retained_endpoint_evidence:structuredClone(row.evidence)});
  }
  assert(changes.length===1,'SELECTED_VALUE_COPY_NO_CORRECTION');
  const result=convertRecordedGroupingPacket(adjusted,binding);
  assert(result.receipt.changes.every(change=>change.operation==='EXPAND_EXACT_RECORD_REFERENCE'),'SELECTED_VALUE_COPY_OTHER_CONVERSION_REFUSED');
  const receipt={schema:'combined-grouping-selected-value-copy-conversion/1',request_id:request.request_id,
    original_raw_output_id:contentId('combined-grouping-raw-output',raw),adjusted_raw_output_id:contentId('combined-grouping-raw-output',adjusted),
    changes,subsequent_conversion:result.receipt,selected_fact_mutations:0,grouping_decision_mutations:0,
    source_semantics:'NOT_CHECKED',human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {...result,receipt:{...receipt,conversion_id:contentId('combined-grouping-selected-value-copy-conversion',receipt)}};
}
module.exports={convertSelectedValueCopy};
