'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {decodeCombinedModelReferences}=require('./combined-model-reference-codec');
const {convertRecordedGroupingPacket}=require('./combined-event-grouping-packet');

function convertDuplicateProof(raw,binding){
  const decoded=decodeCombinedModelReferences(raw,binding),adjusted=structuredClone(raw),changes=[];
  const request=binding.request;
  const selected=(recordId,quote)=>{
    const rows=request.records.filter(r=>r.record_ref.record_id===recordId);
    const spans=request.evidence.filter(e=>e.evidence_span_id===quote.evidence_span_id);
    return rows.length===1&&spans.length===1&&!rows[0].required_unresolved
      &&rows[0].evidence_span_ids.includes(quote.evidence_span_id)
      &&spans[0].source_unit_id===quote.source_unit_id&&spans[0].quotation===quote.quotation;
  };
  for(const [index,row]of decoded.decisions.entries()){
    if(row.disposition!=='SEPARATE'||row.owner_record_id!==null||!Array.isArray(row.evidence))continue;
    const remove=new Set();
    for(const [n,quote]of row.evidence.entries()){
      const mislabelled=quote.record_id===row.record_id;
      if(mislabelled&&selected(row.record_id,quote))continue;
      assert.deepEqual(Object.keys(quote).sort(),['evidence_span_id','quotation','record_id','source_unit_id']);
      const own=request.records.find(r=>r.record_ref.record_id===row.record_id);
      assert(own&&!own.required_unresolved,'Held or unknown decision');
      if(mislabelled)assert(!own.evidence_span_ids.includes(quote.evidence_span_id),'Not an unselected duplicate');
      else assert(selected(quote.record_id,quote),'Foreign citation must be selected on its labelled record');
      assert(request.owned_record_ids.includes(row.record_id));
      assert(row.evidence.some(q=>q.record_id===row.record_id&&selected(row.record_id,q)),'Retained own evidence required');
      const destinations=[];
      for(const [otherIndex,other]of decoded.decisions.entries()){
        if(otherIndex===index||other.disposition!=='SEPARATE'||other.owner_record_id!==null
          ||!request.owned_record_ids.includes(other.record_id)||!Array.isArray(other.evidence))continue;
        if(!mislabelled&&other.record_id!==quote.record_id)continue;
        for(const [qIndex,q]of other.evidence.entries())if(q.record_id===other.record_id
          &&q.evidence_span_id===quote.evidence_span_id&&q.source_unit_id===quote.source_unit_id
          &&q.quotation===quote.quotation&&selected(other.record_id,q))destinations.push({otherIndex,qIndex,quote:q});
      }
      assert.equal(destinations.length,1,'Unique retained selected proof required');
      const destination=destinations[0];remove.add(n);
      changes.push({path:`decisions[${index}].evidence[${n}]`,operation:mislabelled?'REMOVE_MISLABELLED_DUPLICATE_PROOF':'REMOVE_FOREIGN_DUPLICATE_PROOF',
        original:structuredClone(quote),retained_at:`decisions[${destination.otherIndex}].evidence[${destination.qIndex}]`,
        retained:structuredClone(destination.quote),use:'AUDIT_ONLY_NOT_ENDPOINT_EVIDENCE'});
    }
    adjusted.decisions[index].evidence=adjusted.decisions[index].evidence.filter((_,n)=>!remove.has(n));
  }
  assert(changes.length>0,'No duplicate proof conversion needed');
  const result=convertRecordedGroupingPacket(adjusted,binding);
  for(const [index,row]of decoded.decisions.entries())for(const field of ['record_id','disposition','owner_record_id','rationale','uncertainty'])
    assert.deepEqual(result.output.decisions[index][field],row[field]);
  const receipt={schema:'combined-grouping-duplicate-proof-conversion/1',request_id:request.request_id,
    original_raw_output_id:contentId('combined-grouping-raw-output',raw),adjusted_raw_output_id:contentId('combined-grouping-raw-output',adjusted),
    changes,subsequent_conversion:result.receipt,selected_fact_mutations:0,fact_acceptance:false,source_semantics:'NOT_CHECKED'};
  return {...result,receipt:{...receipt,conversion_id:contentId('combined-grouping-duplicate-proof-conversion',receipt)}};
}
module.exports={convertDuplicateProof};
