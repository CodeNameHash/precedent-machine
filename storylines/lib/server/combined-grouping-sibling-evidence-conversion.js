'use strict';
const assert=require('node:assert/strict');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {decodeCombinedModelReferences}=require('./combined-model-reference-codec');
const {convertRecordedGroupingPacket}=require('./combined-event-grouping-packet');
function convertSiblingEvidence(raw,binding){
  const decoded=decodeCombinedModelReferences(raw,binding),adjusted=structuredClone(raw),changes=[];
  assert(Array.isArray(decoded.decisions));
  for(const [index,row]of decoded.decisions.entries()){
    if(row.disposition!=='OWNED'||!row.owner_record_id||!Array.isArray(row.evidence))continue;
    const remove=new Set();
    for(const [n,quote]of row.evidence.entries()){
      if([row.record_id,row.owner_record_id].includes(quote.record_id))continue;
      const record=binding.request.records.find(r=>r.record_ref.record_id===quote.record_id);
      const source=binding.request.evidence.find(e=>e.evidence_span_id===quote.evidence_span_id);
      assert(record&&source&&record.evidence_span_ids.includes(quote.evidence_span_id),'Sibling quote is not selected');
      assert.equal(quote.source_unit_id,source.source_unit_id);assert.equal(quote.quotation,source.quotation);
      assert.deepEqual(Object.keys(quote).sort(),['evidence_span_id','quotation','record_id','source_unit_id']);
      const sibling=decoded.decisions.findIndex(d=>d.record_id===quote.record_id&&d.disposition==='OWNED'
        &&d.owner_record_id===row.owner_record_id&&Array.isArray(d.evidence)&&d.evidence.some(e=>equal(e,quote)));
      assert(sibling>=0,'Sibling must retain the exact quotation under the same owner');
      remove.add(n);changes.push({path:`decisions[${index}].evidence[${n}]`,operation:'REMOVE_DUPLICATE_SIBLING_CITATION',
        original:structuredClone(quote),retained_at:`decisions[${sibling}].evidence`,owner_record_id:row.owner_record_id});
    }
    adjusted.decisions[index].evidence=adjusted.decisions[index].evidence.filter((_,n)=>!remove.has(n));
  }
  assert(changes.length>0,'No sibling conversion needed');
  const result=convertRecordedGroupingPacket(adjusted,binding);
  for(const [index,row]of decoded.decisions.entries()){
    const next=result.output.decisions[index];
    for(const field of ['record_id','disposition','owner_record_id','rationale','uncertainty'])assert.deepEqual(next[field],row[field]);
  }
  const receipt={schema:'combined-grouping-sibling-evidence-conversion/1',request_id:binding.request.request_id,
    original_raw_output_id:contentId('combined-grouping-raw-output',raw),
    adjusted_raw_output_id:contentId('combined-grouping-raw-output',adjusted),changes,
    subsequent_conversion:result.receipt,selected_fact_mutations:0,fact_acceptance:false,source_semantics:'NOT_CHECKED'};
  return {...result,receipt:{...receipt,conversion_id:contentId('combined-grouping-sibling-evidence-conversion',receipt)}};
}
module.exports={convertSiblingEvidence};
