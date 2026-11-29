'use strict';

function typedPrice(proposal,eventId,originRef) {
  const field=proposal.current?.consideration;
  if(field?.status!=='STATED'||typeof field.value!=='string'
    ||!field.references?.some(ref=>ref.owner_event_id===eventId&&ref.record_ref?.record_id===originRef.record_ref.record_id))return null;
  const text=field.value.trim(),match=text.match(/^(approximately |about )?\$([\d,]+(?:\.\d+)?) per share\b/i);
  if(!match||/[€£]|\bstock\b|\bCVR\b|earnout|earn-out|\bplus\b|\badditional .*payment|\bupon\b|\brange\b/i.test(text)
    ||(text.match(/\$/g)||[]).length!==1)return null;
  const tail=text.slice(match[0].length);
  if(/contingent/i.test(tail)&&!/^, contingent on completion of .*due diligence\b/i.test(tail))return null;
  if(/^\s*(?:to|or|[-–−])\s*\$?\d/.test(tail))return null;
  const amount=Number(match[2].replace(/,/g,''));
  const rows=(proposal.calculations||[]).filter(row=>row.status==='STATED'&&row.calculation_kind==='PRICE'
    &&!(row.held_fields||[]).length&&row.result?.status==='STATED'&&row.result.origin==='SOURCE_REPORTED'
    &&row.result.unit==='MONEY'&&row.result.basis==='PER_SHARE'&&row.result.currency==='$'
    &&Number(row.result.amount)===amount&&Number.isFinite(amount)&&amount>0
    &&row.references?.length===1&&row.references[0].owner_event_id===eventId
    &&row.references[0].record_ref?.concept_id==='process.consideration_calculation'
    &&row.references[0].source_indices?.length&&row.references[0].evidence_span_ids?.length
    &&row.value?.related_event_references?.some(ref=>ref.kind==='CANDIDATE'&&ref.concept_id==='bid.proposal'
      &&ref.candidate_id===originRef.record_ref.record_id&&originRef.evidence_span_ids.includes(ref.evidence_span_id))
    &&row.inputs?.length===1&&row.inputs[0].input_role!=='COMPARISON_PRICE'
    &&row.inputs[0].amount_basis==='PER_SHARE'&&row.inputs[0].currency==='$'
    &&Number(row.inputs[0].amount)===amount&&!row.inputs[0].payment_timing
    &&!/(?:component|upfront|portion|CVR|contingent|milestone|earn.?out|range|up to)/i.test(`${row.subject||''} ${row.inputs[0].label||''}`)
    &&(match[1]||!/(?:approximate|approximately|about)/i.test(`${row.subject||''} ${row.inputs[0].label||''}`))
    &&!row.conversion_formula&&!row.conversion_inputs?.length);
  if(rows.length!==1)return null;
  return {value:amount,currency:'$',basis:'PER_SHARE',metric:'TOTAL',qualifier:match[1]?'APPROXIMATE':'STATED',
    ...(/\bin cash\b/i.test(tail)?{form:'cash'}:{}),
    label:`${match[1]?'Approximately ':''}$${amount.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})} per share`,
    source_units:[...rows[0].references[0].source_indices]};
}

function processBidEvidence(detail) {
  const proposal=detail?.proposal,origin=proposal?.origin,eventId=detail?.event?.event_id;
  if(detail?.schema!=='combined-event-detail/1'||origin?.status!=='STATED'||origin.is_bidder_proposal!==true
    ||!eventId||!detail.binding?.reading_revision||origin.references?.length!==1)return null;
  const ref=origin.references[0];
  if(ref.owner_event_id!==eventId||ref.record_ref?.concept_id!=='bid.proposal'
    ||!ref.evidence_span_ids?.length||!ref.source_indices?.length)return null;
  const bank=detail.evidence_bank;
  if(!Array.isArray(bank))return null;
  const spansFor=(ids,reference)=>{
    const spans=ids.map(id=>bank.filter(span=>span.evidence_span_id===id));
    if(spans.some(rows=>rows.length!==1))return null;
    const rows=spans.flat();
    if(rows.some(span=>!reference.source_indices.includes(span.source_index)
      ||!Number.isSafeInteger(span.source_index)||span.source_index<0
      ||!Number.isSafeInteger(span.start_byte)||!Number.isSafeInteger(span.end_byte)
      ||span.start_byte<0||span.end_byte<=span.start_byte||!span.document_id))return null;
    if(new Set(rows.map(span=>span.document_id)).size!==1)return null;
    return rows;
  };
  const title=detail.event.display_title;
  const titleRef=title?.status==='PROPOSED_SOURCE_BOUND_CLAIM'&&title.owner_event_id===eventId
    &&title.references?.length===1?title.references[0]:null;
  const selectedRef=titleRef?.owner_event_id===eventId&&titleRef.record_ref?.record_id===ref.record_ref.record_id
    &&titleRef.record_ref.concept_id==='bid.proposal'&&titleRef.evidence_span_ids?.length
    &&titleRef.evidence_span_ids.every(id=>ref.evidence_span_ids.includes(id))?titleRef:ref;
  let spans=spansFor(selectedRef.evidence_span_ids,selectedRef);
  if(!spans)return null;
  const changes=(proposal.explicit_changes||[]).filter(row=>row.concept_id==='bid.change'&&row.status==='STATED'
    &&row.value?.change_type==='INCREASE'&&typeof row.value.description==='string'&&row.value.description.trim()
    &&!(row.held_fields||[]).some(hold=>['concept_id','change_type','description','revised_bid_reference'].includes(hold.field))
    &&row.value.revised_bid_reference?.kind==='CANDIDATE'
    &&row.value.revised_bid_reference.concept_id==='bid.proposal'
    &&row.value.revised_bid_reference.candidate_id===ref.record_ref.record_id
    &&ref.evidence_span_ids.includes(row.value.revised_bid_reference.evidence_span_id)
    &&row.references?.length===1&&row.references[0].owner_event_id===eventId
    &&row.references[0].record_ref?.concept_id==='bid.change'
    &&row.references[0].evidence_span_ids?.includes(row.value.revised_bid_reference.evidence_span_id));
  let change=null;
  if(changes.length===1){
    const row=changes[0],proof=spansFor(row.references[0].evidence_span_ids,row.references[0]);
    const selected=spansFor([row.value.revised_bid_reference.evidence_span_id],ref);
    if(proof&&selected&&proof[0].document_id===selected[0].document_id){
      spans=selected;change={type:'INCREASE',description:row.value.description,
        source_units:[...row.references[0].source_indices]};
    }
  }
  return {schema:'process-bid-evidence/1',event_id:eventId,reading_revision:detail.binding.reading_revision,
    origin_record_id:ref.record_ref.record_id,document_id:spans[0].document_id,
    start_byte:Math.min(...spans.map(span=>span.start_byte)),end_byte:Math.max(...spans.map(span=>span.end_byte)),change,
    single_source:new Set(spans.map(span=>span.source_index)).size===1,
    consideration_bound:proposal.current?.consideration?.status==='STATED'
      &&proposal.current.consideration.references?.some(proof=>proof.owner_event_id===eventId
        &&proof.record_ref?.record_id===ref.record_ref.record_id)===true,
    price:typedPrice(proposal,eventId,ref),
    amount_not_stated:proposal.current?.consideration?.status==='STATED'
      &&typeof proposal.current.consideration.value==='string'&&!/\d/.test(proposal.current.consideration.value)};
}

module.exports={processBidEvidence};
