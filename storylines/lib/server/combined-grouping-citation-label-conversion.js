'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {decodeCombinedModelReferences}=require('./combined-model-reference-codec');
const {convertRecordedGroupingPacket}=require('./combined-event-grouping-packet');
function convertCitationLabels(raw,binding){
  const decoded=decodeCombinedModelReferences(raw,binding),adjusted=structuredClone(raw),changes=[];
  const request=binding.request;
  const selected=(recordId,quote)=>{
    const records=request.records.filter(r=>r.record_ref.record_id===recordId);
    const sources=request.evidence.filter(e=>e.evidence_span_id===quote.evidence_span_id);
    return records.length===1&&sources.length===1&&!records[0].required_unresolved
      &&records[0].evidence_span_ids.includes(quote.evidence_span_id)
      &&sources[0].source_unit_id===quote.source_unit_id&&sources[0].quotation===quote.quotation;
  };
  for(const [index,row]of decoded.decisions.entries()){
    if(row.disposition!=='SEPARATE'||row.owner_record_id!==null||!Array.isArray(row.evidence))continue;
    assert(request.owned_record_ids.includes(row.record_id));
    for(const [n,quote]of row.evidence.entries()){
      if(quote.record_id===row.record_id)continue;
      assert.deepEqual(Object.keys(quote).sort(),['evidence_span_id','quotation','record_id','source_unit_id']);
      assert(request.context_record_ids.includes(quote.record_id)&&!request.owned_record_ids.includes(quote.record_id),'Citation must label read-only context');
      assert(selected(row.record_id,quote)&&selected(quote.record_id,quote),'Exact citation must already be selected on both records');
      assert(row.evidence.some(q=>q.record_id===row.record_id&&selected(row.record_id,q)),'Existing own proof required');
      assert(!row.evidence.some((q,i)=>i!==n&&q.record_id===row.record_id&&q.evidence_span_id===quote.evidence_span_id),'Do not create duplicate own proof');
      adjusted.decisions[index].evidence[n].record_id=raw.decisions[index].record_id;
      changes.push({path:`decisions[${index}].evidence[${n}].record_id`,operation:'RELABEL_EXACT_SELECTED_CITATION',
        original:structuredClone(quote),replacement:{...quote,record_id:row.record_id}});
    }
  }
  assert(changes.length>0,'No citation label conversion needed');
  const result=convertRecordedGroupingPacket(adjusted,binding);
  for(const [index,row]of decoded.decisions.entries())for(const field of ['record_id','disposition','owner_record_id','rationale','uncertainty'])
    assert.deepEqual(result.output.decisions[index][field],row[field]);
  const receipt={schema:'combined-grouping-citation-label-conversion/1',request_id:request.request_id,
    original_raw_output_id:contentId('combined-grouping-raw-output',raw),adjusted_raw_output_id:contentId('combined-grouping-raw-output',adjusted),
    changes,subsequent_conversion:result.receipt,selected_fact_mutations:0,fact_acceptance:false,source_semantics:'NOT_CHECKED'};
  return {...result,receipt:{...receipt,conversion_id:contentId('combined-grouping-citation-label-conversion',receipt)}};
}
module.exports={convertCitationLabels};
