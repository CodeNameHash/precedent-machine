'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {decodeCombinedModelReferences}=require('./combined-model-reference-codec');
const {convertRecordedGroupingPacket}=require('./combined-event-grouping-packet');
const SCHEMA='combined-grouping-held-comparator-conversion/1';
function convertHeldComparatorOutput(raw,encoding){
 const {request}=encoding,decoded=decodeCombinedModelReferences(raw,encoding),derived=structuredClone(decoded),changes=[];
 assert(Array.isArray(derived.decisions));
 for(const [index,row]of derived.decisions.entries()){
  if(row.disposition!=='UNRESOLVED'||!Array.isArray(row.evidence))continue;
  row.evidence=row.evidence.filter((quote,n)=>{
   if(quote.record_id===row.record_id)return true;
   const records=request.records.filter(record=>record.record_ref.record_id===quote.record_id);
   const targets=decoded.decisions.filter(target=>target.record_id===quote.record_id);
   if(records.length!==1||records[0].required_unresolved!==true||targets.length!==1||targets[0].disposition!=='UNRESOLVED')return true;
   const spans=request.evidence.filter(span=>span.evidence_span_id===quote.evidence_span_id);
   assert.equal(Object.keys(quote).sort().join(','),'evidence_span_id,quotation,record_id,source_unit_id');
   assert.equal(spans.length,1);assert(records[0].evidence_span_ids.includes(quote.evidence_span_id));
   assert.equal(spans[0].source_unit_id,quote.source_unit_id);assert.equal(spans[0].quotation,quote.quotation);
   assert(targets[0].evidence.some(item=>JSON.stringify(item)===JSON.stringify(quote)),'HELD_COMPARATOR_NOT_RETAINED');
   changes.push({path:`decisions[${index}].evidence[${n}]`,operation:'REMOVE_EXACT_DUPLICATE_HELD_COMPARATOR',
    original:structuredClone(quote),retained_record_id:quote.record_id,retained_disposition:'UNRESOLVED',use:'AUDIT_ONLY_NOT_OWNERSHIP'});
   return false;
  });
 }
 assert(changes.length>0,'HELD_COMPARATOR_CONVERSION_NOT_APPLICABLE');
 const converted=convertRecordedGroupingPacket(derived,encoding);
 const meanings=value=>({...value,decisions:value.decisions.map(({evidence,...row})=>row),
  context_edges:value.context_edges.map(({evidence,...row})=>row)});
 assert.deepEqual(meanings(decoded),meanings(converted.output),'HELD_COMPARATOR_SEMANTIC_CHANGE');
 const body={schema:SCHEMA,request_id:request.request_id,
  raw_output_id:contentId('combined-grouping-raw-output',raw),decoded_output_id:contentId('combined-grouping-decoded-output',decoded),
  converted_output_id:contentId('combined-grouping-converted-output',converted.output),
  changes:[...changes,...converted.receipt.changes],underlying_conversion:converted.receipt,
  source_semantics:'NOT_CHECKED',selected_fact_mutations:0,human_review:'NOT_REVIEWED',fact_acceptance:false};
 return {...converted,receipt:{...body,conversion_id:contentId('combined-grouping-held-comparator-conversion',body)}};
}
module.exports={SCHEMA,convertHeldComparatorOutput};
