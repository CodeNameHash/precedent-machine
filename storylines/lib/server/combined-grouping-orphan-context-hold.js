'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {decodeCombinedModelReferences}=require('./combined-model-reference-codec');
const {convertRecordedGroupingPacket}=require('./combined-event-grouping-packet');
const SCHEMA='combined-grouping-orphan-context-hold/1';

function holdOrphanContext(raw,binding){
  const {request}=binding,decoded=decodeCombinedModelReferences(raw,binding);
  assert.throws(()=>convertRecordedGroupingPacket(raw,binding),
    error=>error.message==='COMBINED_GROUPING_PACKET_CONVERSION_MEMBER_EVIDENCE_NOT_RETAINED',
    'ORPHAN_HOLD_FAILURE_CLASS_REQUIRED');
  const held=[];
  function exactQuote(quote){
    assert.deepEqual(Object.keys(quote).sort(),['evidence_span_id','quotation','record_id','source_unit_id']);
    const rows=request.records.filter(r=>r.record_ref.record_id===quote.record_id);
    const spans=request.evidence.filter(e=>e.evidence_span_id===quote.evidence_span_id);
    assert.equal(rows.length,1,'ORPHAN_HOLD_RECORD_REQUIRED');
    assert.equal(spans.length,1,'ORPHAN_HOLD_SPAN_REQUIRED');
    assert(rows[0].evidence_span_ids.includes(quote.evidence_span_id),'ORPHAN_HOLD_SELECTED_QUOTE_REQUIRED');
    assert.equal(spans[0].quotation,quote.quotation,'ORPHAN_HOLD_QUOTE_CHANGED');
    assert.equal(spans[0].source_unit_id,quote.source_unit_id,'ORPHAN_HOLD_SOURCE_CHANGED');
    const units=request.source_units.filter(u=>u.source_unit_id===quote.source_unit_id);
    assert.equal(units.length,1,'ORPHAN_HOLD_UNIT_REQUIRED');
    assert(units[0].text.includes(quote.quotation),'ORPHAN_HOLD_QUOTE_ABSENT');
    return rows[0];
  }
  decoded.context_edges.forEach((edge,index)=>{
    const endpoints=[edge.event_anchor_record_id,edge.context_record_id];
    const orphan=edge.evidence.filter(q=>!endpoints.includes(q.record_id)
      &&!decoded.decisions.some(d=>d.record_id===q.record_id));
    if(!orphan.length)return;
    assert.equal(orphan.length,1,'ORPHAN_HOLD_SINGLE_QUOTE_REQUIRED');
    assert.equal(edge.evidence.length,3,'ORPHAN_HOLD_TWO_ENDPOINTS_REQUIRED');
    for(const id of endpoints){
      assert(request.owned_record_ids.includes(id),'ORPHAN_HOLD_OWNED_ENDPOINT_REQUIRED');
      const decisions=decoded.decisions.filter(d=>d.record_id===id);
      assert.equal(decisions.length,1,'ORPHAN_HOLD_ENDPOINT_DECISION_REQUIRED');
      assert.equal(decisions[0].disposition,'SEPARATE','ORPHAN_HOLD_SEPARATE_ENDPOINT_REQUIRED');
      assert.equal(edge.evidence.filter(q=>q.record_id===id).length,1,'ORPHAN_HOLD_ENDPOINT_QUOTE_REQUIRED');
    }
    for(const quote of edge.evidence){const record=exactQuote(quote);assert(!record.required_unresolved,'ORPHAN_HOLD_HELD_RECORD_FORBIDDEN');}
    const quote=orphan[0];
    assert(request.context_record_ids.includes(quote.record_id),'ORPHAN_HOLD_CONTEXT_ONLY_REQUIRED');
    assert(!request.owned_record_ids.includes(quote.record_id),'ORPHAN_HOLD_OWNED_RECORD_FORBIDDEN');
    assert(!(request.existing_context_anchors||[]).some(a=>JSON.stringify(a).includes(quote.record_id)),
      'ORPHAN_HOLD_EXISTING_OWNER_FORBIDDEN');
    assert(!endpoints.some(id=>request.records.find(r=>r.record_ref.record_id===id).evidence_span_ids.includes(quote.evidence_span_id)),
      'ORPHAN_HOLD_ENDPOINT_CAN_RETAIN_QUOTE');
    held.push({original_path:`context_edges[${index}]`,original_edge:structuredClone(edge),
      orphan_citation:structuredClone(quote),state:'WITHHELD_UNRESOLVED',
      reason:'The extra citation belongs only to a context-only record with no decision in this packet. Neither owned endpoint selects that citation. Withhold the whole edge; do not infer ownership, replace evidence or approve the relationship.'});
  });
  assert.equal(held.length,1,'ORPHAN_HOLD_SINGLE_EDGE_REQUIRED');
  const adjusted=structuredClone(decoded),index=Number(held[0].original_path.match(/\[(\d+)\]/)[1]);
  adjusted.context_edges.splice(index,1);
  const converted=convertRecordedGroupingPacket(adjusted,binding);
  const body={schema:SCHEMA,request_id:request.request_id,
    original_raw_output_id:contentId('combined-grouping-raw-output',raw),
    original_decoded_output_id:contentId('combined-grouping-decoded-output',decoded),
    withheld_context_edges:held,underlying_conversion:converted.receipt,
    context_relationships_withheld:1,selected_fact_mutations:0,
    source_semantics:'WITHHELD_NOT_ACCEPTED',human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {...converted,receipt:{...body,conversion_id:contentId('combined-grouping-orphan-context-hold',body)}};
}
module.exports={SCHEMA,holdOrphanContext};
