'use strict';
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const fail=()=>{throw Error('PROPOSAL_HISTORY_REVIEW_INVALID');};
const sha=text=>createHash('sha256').update(text).digest('hex');
const exactName=(text,name)=>typeof text==='string'&&new RegExp('(^|[^\\p{L}\\p{N}_])'
  +name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?=$|[^\\p{L}\\p{N}_])','u').test(text);

function reviewedCounterparty(proof,position,source){
  if(proof===undefined)return null;
  if(!proof||!equal(Object.keys(proof).sort(),['field','field_value','name','source_quotation'])
    ||typeof proof.name!=='string'||!proof.name.trim()||proof.name!==proof.name.trim()
    ||proof.field!=='disclosed_position'||position.fields.disclosed_position.status!=='STATED'
    ||proof.field_value!==position.fields.disclosed_position.value
    ||position.fields.position_owner.value===proof.name||position.fields.actors.status!=='STATED'
    ||!Array.isArray(position.fields.actors.value)||!position.fields.actors.value.some(actor=>exactName(actor,proof.name))
    ||typeof proof.source_quotation!=='string'||!proof.source_quotation.trim()
    ||!source.text.includes(proof.source_quotation)||!proof.field_value.includes(proof.source_quotation)
    ||!exactName(proof.source_quotation,proof.name))fail();
  return proof.name;
}

function valuesFor(detail,target){
  return (detail.fallback?.owned_records||[]).filter(row=>{
    const v=row.value;
    return row.concept_id==='process.consideration_calculation'&&row.status==='STATED'
      &&!(row.held_fields||[]).length&&v.result_origin==='SOURCE_REPORTED'
      &&v.result_unit==='MONEY'&&typeof v.result_amount==='string'
      &&['PRICE','CONSIDERATION'].includes(v.calculation_kind)
      &&(v.related_event_references||[]).some(ref=>ref.kind==='CANDIDATE'&&ref.candidate_id===target.record_ref.record_id
        &&ref.concept_id===target.record_ref.concept_id&&target.evidence_span_ids.includes(ref.evidence_span_id))
      &&row.references.every(ref=>ref.owner_event_id===detail.event.event_id);
  }).sort((a,b)=>({PER_SHARE:0,AGGREGATE:1}[a.value.result_basis]??2)-({PER_SHARE:0,AGGREGATE:1}[b.value.result_basis]??2))
    .map(row=>{const v=row.value,basis=v.result_basis==='PER_SHARE'?'per share':v.result_basis==='AGGREGATE'?'aggregate':'amount basis not stated';
      const labels=(v.inputs||[]).map(input=>input.label).filter(Boolean);
      const metrics=(detail.proposal?.chart_metrics||[]).filter(metric=>metric.event_id===detail.event.event_id
        &&metric.proposal_record_id===target.record_ref.record_id
        &&row.references.some(ref=>ref.record_ref.record_id===metric.calculation_record_id)
        &&metric.currency===v.result_currency&&metric.basis===v.result_basis
        &&Number(v.result_amount)===metric.value);
      return {label:'Source-reported value',text:`${v.result_currency||'Currency not stated'}${v.result_amount} (${basis}). ${v.subject}${labels.length?'. '+labels.join('; '):''}`,
        record_ids:row.references.map(ref=>ref.record_ref.record_id),source_units:[...new Set(row.references.flatMap(ref=>ref.source_indices))],
        amount:v.result_amount,amount_basis:v.result_basis,currency:v.result_currency,origin:v.result_origin,
        qualifier:metrics.length===1?metrics[0].qualifier:null,metric:metrics.length===1?metrics[0].metric:null,
        components:(v.inputs||[]).map(input=>({label:input.label,amount:input.amount,currency:input.currency,
          amount_basis:input.amount_basis,input_role:input.input_role,payment_timing:input.payment_timing}))};});
}

function definedNameFor(detail,target){
  const rows=(detail.fallback?.owned_records||[]).filter(row=>row.concept_id==='bid.proposal'
    &&row.status==='STATED'&&!(row.held_fields||[]).length
    &&typeof row.value?.proposal_label==='string'&&row.value.proposal_label.trim()
    &&row.references?.length&&row.references.every(ref=>ref.owner_event_id===detail.event.event_id
      &&equal(ref.record_ref,target.record_ref)&&ref.evidence_span_ids?.length
      &&ref.evidence_span_ids.every(id=>target.evidence_span_ids.includes(id))));
  if(rows.length!==1)return null;
  return {text:rows[0].value.proposal_label,record_ids:[target.record_ref.record_id],
    source_units:[...new Set(rows[0].references.flatMap(ref=>ref.source_indices))]};
}

function prepareProposalHistoryPresentation({preview,details,review,sources,considerationBadgeReview}){
  if(!review||review.schema!=='reviewed-proposal-history-presentation/1'||review.reading_revision!==preview.revision
    ||review.reviewer_kind!=='AGENT_SOURCE_REVIEW'||review.fact_acceptance!==false||!Array.isArray(review.entries)
    ||new Set(review.entries.map(row=>row.event_id)).size!==review.entries.length)fail();
  const {review_id,...body}=review;if(review_id!==contentId('proposal-history-presentation-review',body))fail();
  const byId=new Map(details.map(detail=>[detail.event.event_id,detail]));
  const extra=new Map();
  for(const row of review.entries){
    const event=preview.draft.events.find(event=>event.id===row.event_id),detail=byId.get(row.event_id);
    if(!event||event.card.kind==='proposal'||!detail||detail.detail_id!==row.detail_id
      ||detail.binding.reading_revision!==preview.revision)fail();
    const {detail_id,...detailBody}=detail;if(detail_id!==contentId('combined-event-detail',detailBody))fail();
    const position=detail.negotiation?.positions.find(position=>position.references.some(ref=>equal(ref.record_ref,row.record_ref)));
    if(!position||position.fields.position_owner.status!=='STATED'||position.fields.disclosed_position.status!=='STATED'
      ||!position.references.every(ref=>ref.owner_event_id===event.id)||!row.claim_ids?.length||!row.evidence_span_ids?.length)fail();
    for(const claimId of row.claim_ids){const claim=detail.display_claims.find(claim=>claim.claim_id===claimId);
      if(!claim||claim.owner_event_id!==event.id||!claim.references.some(ref=>equal(ref.record_ref,row.record_ref)
        &&row.evidence_span_ids.every(id=>ref.evidence_span_ids.includes(id))))fail();}
    const source=sources.find(source=>source.index===row.source.index);
    if(!source||source.source_unit_id!==row.source.source_unit_id||sha(source.text)!==row.source.sha256
      ||!position.references.some(ref=>ref.source_indices.includes(source.index)&&row.evidence_span_ids.every(id=>ref.evidence_span_ids.includes(id))))fail();
    if(row.note!==undefined&&(typeof row.note!=='string'||!row.note.trim()))fail();
    extra.set(event.id,{position,recordId:row.record_ref.record_id,note:row.note||null,
      counterparty:reviewedCounterparty(row.counterparty,position,source)});
  }
  const badgeReview=considerationBadgeReview===undefined?require('../../server-data/metsera-jan23-cash-word-review.json'):considerationBadgeReview;
  let explicitBadgeChecked=false;
  const entries=preview.draft.events.flatMap(event=>{
    const detail=byId.get(event.id),selected=extra.get(event.id);
    if(event.card.kind!=='proposal'&&!selected)return [];
    if(!detail||detail.binding.reading_revision!==preview.revision)fail();
    const origin=detail.proposal?.origin,target=selected?selected.position.references.find(ref=>ref.record_ref.record_id===selected.recordId):detail.event.reference;
    const originChecked=origin?.status==='STATED'&&typeof origin.is_bidder_proposal==='boolean'
      &&Array.isArray(origin.references)&&origin.references.length>0
      &&origin.references.every(ref=>ref.owner_event_id===event.id)
      &&(!origin.is_bidder_proposal||(typeof origin.actor==='string'&&origin.actor.trim()
        &&(origin.target===null||(typeof origin.target==='string'&&origin.target.trim()&&origin.actor!==origin.target))
        &&origin.references.every(ref=>ref.record_ref?.concept_id==='bid.proposal')));
    const recordId=target.record_ref.record_id;
    const field=selected?.position.fields.disclosed_position;
    const considerationBadge=require('../storylines/reviewed-consideration-badge').reviewedConsiderationBadge({
      detail,term:event.card.terms?.find(term=>term.record_ids?.includes(badgeReview?.claim?.claim_id)),review:badgeReview});
    if(considerationBadge)explicitBadgeChecked=true;
    return [{event_id:event.id,reading_revision:preview.revision,party:selected?selected.position.fields.position_owner.value:event.card.party,
      ...(considerationBadge?{consideration_badge:considerationBadge}:{}),
      party_label:selected?'COUNTERPROPOSAL':event.card.partyLabel,values:valuesFor(detail,target),
      terms:selected?[{label:'Requested terms',prefix:null,emphasis:null,text:field.value,
        record_ids:[recordId],source_units:[...new Set(field.references.flatMap(ref=>ref.source_indices))]}]:[],
      note:selected?.note||null,is_bidder_proposal:origin?.is_bidder_proposal===true,bidder_origin_checked:Boolean(originChecked),
      defined_name:selected?null:definedNameFor(detail,target),
      ...(selected?.counterparty?{counterparty:selected.counterparty}:{}),
      eligibility:selected?'AGENT_SOURCE_REVIEW':'EXISTING_SAVED_PROPOSAL_SELECTION'}];
  });
  if(considerationBadgeReview!==undefined&&!explicitBadgeChecked)fail();
  return {reading_revision:preview.revision,review_id,entries};
}
module.exports={prepareProposalHistoryPresentation};
