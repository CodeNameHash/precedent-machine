'use strict';
const assert=require('node:assert/strict');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {decodeCombinedModelReferences}=require('./combined-model-reference-codec');
const {convertRecordedGroupingPacket}=require('./combined-event-grouping-packet');
function convertSourceContext(raw,binding){
  const decoded=decodeCombinedModelReferences(raw,binding),adjusted=structuredClone(raw),proofs=[];
  for(const [index,edge]of decoded.context_edges.entries()){
    const endpoints=[edge.event_anchor_record_id,edge.context_record_id],remove=new Set();
    for(const id of endpoints){
      const record=binding.request.records.find(r=>r.record_ref.record_id===id);
      assert(record&&!record.required_unresolved,'Held context endpoint');
    }
    for(const [n,quote]of edge.evidence.entries()){
      if(endpoints.includes(quote.record_id))continue;
      const record=binding.request.records.find(r=>r.record_ref.record_id===quote.record_id);
      const source=binding.request.evidence.find(e=>e.evidence_span_id===quote.evidence_span_id);
      assert(record?.required_unresolved&&source&&record.evidence_span_ids.includes(quote.evidence_span_id),'Source proof must remain on a held record');
      assert.deepEqual(Object.keys(quote).sort(),['evidence_span_id','quotation','record_id','source_unit_id']);
      assert.equal(quote.quotation,source.quotation);assert.equal(quote.source_unit_id,source.source_unit_id);
      const unit=binding.request.source_units.find(u=>u.source_unit_id===source.source_unit_id);
      assert(unit&&unit.text.includes(source.quotation),'Source quotation absent');
      const retained=decoded.decisions.findIndex(d=>d.record_id===quote.record_id&&d.disposition==='UNRESOLVED'
        &&d.owner_record_id===null&&d.evidence.some(e=>equal(e,quote)));
      assert(retained>=0,'Held decision must retain exact source quotation');
      const body={request_id:binding.request.request_id,event_anchor_record_id:edge.event_anchor_record_id,
        context_record_id:edge.context_record_id,source_evidence:structuredClone(quote),
        retained_at:`decisions[${retained}].evidence`,original_path:`context_edges[${index}].evidence[${n}]`,
        role:'SOURCE_ONLY_CONTEXT_PROOF',selected_endpoint_fact:false};
      proofs.push({...body,proof_id:contentId('combined-grouping-source-context-proof',body)});remove.add(n);
    }
    adjusted.context_edges[index].evidence=adjusted.context_edges[index].evidence.filter((_,n)=>!remove.has(n));
  }
  assert(proofs.length>0,'No source-only conversion needed');
  const result=convertRecordedGroupingPacket(adjusted,binding);
  assert.deepEqual(result.output.decisions,decoded.decisions,'Decisions must remain exact');
  for(const [index,edge]of decoded.context_edges.entries())for(const field of ['event_anchor_record_id','context_record_id','rationale'])
    assert.deepEqual(result.output.context_edges[index][field],edge[field]);
  const body={schema:'combined-grouping-source-context-conversion/1',request_id:binding.request.request_id,
    original_raw_output_id:contentId('combined-grouping-raw-output',raw),proofs,subsequent_conversion:result.receipt,
    selected_fact_mutations:0,fact_acceptance:false,source_semantics:'REQUIRES_EXPLICIT_SOURCE_REVIEW'};
  return {...result,receipt:{...body,conversion_id:contentId('combined-grouping-source-context-conversion',body)}};
}
function verifySourceContextReview(conversion,review,groupingReview){
  assert.equal(review?.schema,'combined-grouping-source-context-review/1');
  assert.equal(review.conversion_id,conversion.receipt.conversion_id);
  assert.equal(review.fact_acceptance,false);assert.equal(review.human_review,'NOT_REVIEWED');
  assert.equal(review.proofs?.length,conversion.receipt.proofs.length);const seen=new Set();
  for(const proof of conversion.receipt.proofs){
    const rows=review.proofs.filter(r=>r.proof_id===proof.proof_id);assert.equal(rows.length,1);
    const row=rows[0];assert(!seen.has(row.proof_id));seen.add(row.proof_id);
    assert.equal(row.state,'SOURCE_SUPPORTED_CONTEXT_ONLY');assert.equal(row.held_record_state,'UNRESOLVED');
    assert(typeof row.rationale==='string'&&row.rationale.trim());
    const edge=conversion.validation.context_edge_bindings.find(e=>e.event_anchor_record_id===proof.event_anchor_record_id&&e.context_record_id===proof.context_record_id);
    assert(edge&&groupingReview.context_edges.some(e=>e.edge_id===edge.edge_id&&e.state==='SUPPORTED'&&e.rationale.includes(proof.proof_id)),'Grouping review must consume source-only proof');
  }
  return true;
}
module.exports={convertSourceContext,verifySourceContextReview};
