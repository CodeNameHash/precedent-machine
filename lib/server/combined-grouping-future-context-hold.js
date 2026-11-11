'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {decodeCombinedModelReferences}=require('./combined-model-reference-codec');
const {convertRecordedGroupingPacket}=require('./combined-event-grouping-packet');
const SCHEMA='combined-grouping-future-context-hold/1';

function holdFutureContext(raw,binding){
  const {request}=binding,decoded=decodeCombinedModelReferences(raw,binding);
  assert.throws(()=>convertRecordedGroupingPacket(raw,binding),
    error=>error.message==='COMBINED_GROUPING_PACKET_CONVERSION_MEMBER_EVIDENCE_NOT_RETAINED',
    'FUTURE_CONTEXT_HOLD_FAILURE_REQUIRED');
  function record(id){
    const matches=request.records.filter(row=>row.record_ref.record_id===id);
    assert.equal(matches.length,1,'FUTURE_CONTEXT_HOLD_RECORD_REQUIRED');
    assert(!matches[0].required_unresolved,'FUTURE_CONTEXT_HOLD_REQUIRED_HOLD_FORBIDDEN');
    return matches[0];
  }
  function contextOnly(id){
    record(id);
    assert(request.context_record_ids.includes(id),'FUTURE_CONTEXT_HOLD_CONTEXT_REQUIRED');
    assert(!request.owned_record_ids.includes(id),'FUTURE_CONTEXT_HOLD_OWNED_FORBIDDEN');
    assert(!decoded.decisions.some(row=>row.record_id===id),'FUTURE_CONTEXT_HOLD_DECISION_FORBIDDEN');
    assert(!(request.existing_context_anchors||[]).some(row=>JSON.stringify(row).includes(id)),
      'FUTURE_CONTEXT_HOLD_EXISTING_ANCHOR_FORBIDDEN');
  }
  function quote(q){
    assert.deepEqual(Object.keys(q).sort(),['evidence_span_id','quotation','record_id','source_unit_id']);
    const r=record(q.record_id),spans=request.evidence.filter(row=>row.evidence_span_id===q.evidence_span_id);
    assert.equal(spans.length,1,'FUTURE_CONTEXT_HOLD_SPAN_REQUIRED');
    assert(r.evidence_span_ids.includes(q.evidence_span_id),'FUTURE_CONTEXT_HOLD_SELECTED_QUOTE_REQUIRED');
    assert.equal(spans[0].quotation,q.quotation,'FUTURE_CONTEXT_HOLD_QUOTE_CHANGED');
    assert.equal(spans[0].source_unit_id,q.source_unit_id,'FUTURE_CONTEXT_HOLD_SOURCE_CHANGED');
    const units=request.source_units.filter(row=>row.source_unit_id===q.source_unit_id);
    assert.equal(units.length,1,'FUTURE_CONTEXT_HOLD_SOURCE_REQUIRED');
    assert(units[0].text.includes(q.quotation),'FUTURE_CONTEXT_HOLD_QUOTE_ABSENT');
  }
  const held=[];
  decoded.context_edges.forEach((edge,index)=>{
    const endpoints=[edge.event_anchor_record_id,edge.context_record_id];
    const extra=edge.evidence.filter(q=>!endpoints.includes(q.record_id)
      &&!decoded.decisions.some(d=>d.record_id===q.record_id));
    if(!extra.length)return;
    assert.equal(extra.length,1,'FUTURE_CONTEXT_HOLD_SINGLE_EXTRA_REQUIRED');
    assert.equal(edge.evidence.length,3,'FUTURE_CONTEXT_HOLD_THREE_QUOTES_REQUIRED');
    assert.notEqual(...endpoints,'FUTURE_CONTEXT_HOLD_DISTINCT_ENDPOINTS_REQUIRED');
    assert(request.owned_record_ids.includes(endpoints[0]),'FUTURE_CONTEXT_HOLD_OWNED_ANCHOR_REQUIRED');
    const owners=decoded.decisions.filter(d=>d.record_id===endpoints[0]);
    assert.equal(owners.length,1,'FUTURE_CONTEXT_HOLD_ANCHOR_DECISION_REQUIRED');
    assert.equal(owners[0].disposition,'SEPARATE','FUTURE_CONTEXT_HOLD_SEPARATE_ANCHOR_REQUIRED');
    contextOnly(endpoints[1]);contextOnly(extra[0].record_id);
    for(const id of endpoints)assert.equal(edge.evidence.filter(q=>q.record_id===id).length,1,
      'FUTURE_CONTEXT_HOLD_ENDPOINT_QUOTE_REQUIRED');
    for(const q of edge.evidence)quote(q);
    assert(!endpoints.some(id=>record(id).evidence_span_ids.includes(extra[0].evidence_span_id)),
      'FUTURE_CONTEXT_HOLD_ENDPOINT_CAN_RETAIN_QUOTE');
    held.push({original_path:`context_edges[${index}]`,original_edge:structuredClone(edge),
      orphan_citation:structuredClone(extra[0]),state:'WITHHELD_UNRESOLVED',
      reason:'The optional link uses a third-record quotation from a context-only record with no decision or prior event in this packet. Neither endpoint selects that quotation. The whole relationship is withheld, not accepted or replaced.'});
  });
  assert.equal(held.length,1,'FUTURE_CONTEXT_HOLD_SINGLE_EDGE_REQUIRED');
  const adjusted=structuredClone(decoded),index=Number(held[0].original_path.match(/\[(\d+)\]/)[1]);
  adjusted.context_edges.splice(index,1);
  assert.deepEqual(adjusted.decisions,decoded.decisions);
  const converted=convertRecordedGroupingPacket(adjusted,binding);
  const withoutEvidence=rows=>rows.map(({evidence,...row})=>row);
  assert.deepEqual(withoutEvidence(converted.output.decisions),withoutEvidence(decoded.decisions),
    'FUTURE_CONTEXT_HOLD_DECISIONS_CHANGED');
  const body={schema:SCHEMA,request_id:request.request_id,
    original_raw_output_id:contentId('combined-grouping-raw-output',raw),
    original_decoded_output_id:contentId('combined-grouping-decoded-output',decoded),
    withheld_context_edges:held,underlying_conversion:converted.receipt,context_relationships_withheld:1,
    selected_fact_mutations:0,source_semantics:'WITHHELD_NOT_ACCEPTED',human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {...converted,receipt:{...body,conversion_id:contentId('combined-grouping-future-context-hold',body)}};
}
module.exports={SCHEMA,holdFutureContext};
