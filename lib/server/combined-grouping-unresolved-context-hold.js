'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {decodeCombinedModelReferences}=require('./combined-model-reference-codec');
const {validateCombinedGroupingPacket}=require('./combined-event-grouping-packet');
const SCHEMA='combined-grouping-unresolved-context-hold/1';

function holdUnresolvedContext(raw,binding){
  const {request}=binding,decoded=decodeCombinedModelReferences(raw,binding);
  assert.throws(()=>validateCombinedGroupingPacket(decoded,request),
    error=>error.message==='COMBINED_GROUPING_PACKET_CONTEXT_OWNERSHIP_INVALID',
    'UNRESOLVED_CONTEXT_FAILURE_REQUIRED');
  const held=[];
  decoded.context_edges.forEach((edge,index)=>{
    const decision=decoded.decisions.find(row=>row.record_id===edge.context_record_id);
    if(decision?.disposition!=='UNRESOLVED')return;
    assert.equal(decision.owner_record_id,null,'UNRESOLVED_CONTEXT_OWNER_FORBIDDEN');
    assert(decision.uncertainty.length,'UNRESOLVED_CONTEXT_REASON_REQUIRED');
    assert.equal(decoded.decisions.find(row=>row.record_id===edge.event_anchor_record_id)?.disposition,
      'SEPARATE','UNRESOLVED_CONTEXT_CURRENT_ANCHOR_REQUIRED');
    assert.deepEqual(Object.keys(edge).sort(),['context_record_id','event_anchor_record_id','evidence','rationale']);
    assert.equal(edge.evidence.length,2,'UNRESOLVED_CONTEXT_ENDPOINT_QUOTES_REQUIRED');
    for(const id of [edge.event_anchor_record_id,edge.context_record_id]){
      const records=request.records.filter(row=>row.record_ref.record_id===id);
      assert.equal(records.length,1,'UNRESOLVED_CONTEXT_RECORD_REQUIRED');
      const quotes=edge.evidence.filter(row=>row.record_id===id);
      assert.equal(quotes.length,1,'UNRESOLVED_CONTEXT_QUOTE_REQUIRED');
      const quote=quotes[0];
      assert.deepEqual(Object.keys(quote).sort(),['evidence_span_id','quotation','record_id','source_unit_id']);
      assert(records[0].evidence_span_ids.includes(quote.evidence_span_id),'UNRESOLVED_CONTEXT_SELECTED_QUOTE_REQUIRED');
      const span=request.evidence.find(row=>row.evidence_span_id===quote.evidence_span_id);
      assert(span&&span.source_unit_id===quote.source_unit_id&&span.quotation===quote.quotation,
        'UNRESOLVED_CONTEXT_EXACT_QUOTE_REQUIRED');
      assert(request.source_units.some(row=>row.source_unit_id===quote.source_unit_id&&row.text.includes(quote.quotation)),
        'UNRESOLVED_CONTEXT_SOURCE_REQUIRED');
    }
    held.push({original_index:index,original_edge:structuredClone(edge),
      unresolved_decision:structuredClone(decision),state:'WITHHELD_UNRESOLVED',
      reason:'The original output withheld this record as unresolved. Its context relationship cannot be accepted. Keep the original record, decision and source quotations; remove only this contradictory edge.'});
  });
  assert(held.length>0&&held.length<=32,'UNRESOLVED_CONTEXT_HOLD_REQUIRED');
  const output=structuredClone(decoded),indices=new Set(held.map(row=>row.original_index));
  output.context_edges=output.context_edges.filter((_,index)=>!indices.has(index));
  const validation=validateCombinedGroupingPacket(output,request);
  const body={schema:SCHEMA,request_id:request.request_id,
    original_raw_output_id:contentId('combined-grouping-raw-output',raw),
    original_decoded_output_id:contentId('combined-grouping-decoded-output',decoded),
    withheld_context_edges:held,context_relationships_withheld:held.length,
    selected_fact_mutations:0,grouping_decision_mutations:0,
    source_semantics:'WITHHELD_NOT_ACCEPTED',human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {output,validation,receipt:{...body,conversion_id:contentId('combined-grouping-unresolved-context-hold',body)}};
}
module.exports={SCHEMA,holdUnresolvedContext};
