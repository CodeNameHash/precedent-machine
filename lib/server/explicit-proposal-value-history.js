'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const clone=value=>structuredClone(value);
const stated=row=>row?.status==='STATED'&&!row.held_fields?.length;
const fail=()=>{throw Error('EXPLICIT_PROPOSAL_HISTORY_INVALID');};
function verifyDetail(detail,revision){
  const {detail_id,...body}=detail||{};
  if(detail?.schema!=='combined-event-detail/1'||detail.binding?.reading_revision!==revision
    ||detail_id!==contentId('combined-event-detail',body))fail();
}
function candidateMatches(reference,event){
  return reference?.kind==='CANDIDATE'&&reference.concept_id==='bid.proposal'
    &&reference.candidate_id===event.reference?.record_ref?.record_id
    &&event.reference.evidence_span_ids.includes(reference.evidence_span_id);
}
function checkedBidder(detail,{allowUnknownTarget=false}={}){
  const origin=detail.proposal?.origin,anchor=detail.event.reference?.record_ref;
  if(detail.event.concept_id!=='bid.proposal'||!stated(origin)||origin.is_bidder_proposal!==true
    ||typeof origin.actor!=='string'||!origin.actor.trim()
    ||!(typeof origin.target==='string'&&origin.target.trim()||allowUnknownTarget&&origin.target==null)
    ||origin.actor===origin.target||!origin.references?.length)return false;
  const record=detail.fallback.owned_records.find(r=>r.concept_id==='bid.proposal'&&stated(r)
    &&r.value.bidder===origin.actor&&r.value.target===origin.target
    &&r.value.consideration===detail.proposal.current.consideration.value
    &&r.references?.some(ref=>equal(ref.record_ref,anchor))
    &&r.references.every(ref=>ref.owner_event_id===detail.event.event_id&&equal(ref.record_ref,anchor)));
  return !!record&&origin.references.every(ref=>ref.owner_event_id===detail.event.event_id
    &&equal(ref.record_ref,anchor)&&record.references.some(r=>equal(r,ref)));
}
function exactDay(event){
  const d=event.date;
  if(d?.precision!=='DAY'||d.start!==d.end||!/^\d{4}-\d{2}-\d{2}$/.test(d.start||''))return null;
  const time=new Date(d.start+'T00:00:00Z');
  return Number.isFinite(time.getTime())&&time.toISOString().slice(0,10)===d.start?d.start:null;
}
function rowFor(detail){
  const current=detail.proposal?.current,field=current?.consideration;
  if(!equal(current?.event,detail.event)||!stated(field)||typeof field.value!=='string'||!field.value.trim()
    ||!field.references?.length)return null;
  for(const ref of field.references){
    if(ref.owner_event_id!==detail.event.event_id||!equal(ref.record_ref,detail.event.reference.record_ref)
      ||!ref.source_indices?.length||ref.source_indices.some(i=>!Number.isSafeInteger(i)||i<0)
      ||!ref.evidence_span_ids?.length||ref.evidence_span_ids.some(id=>!detail.evidence_bank.some(
        evidence=>evidence.evidence_span_id===id&&ref.source_indices.includes(evidence.source_index))))return null;
  }
  return {event_id:detail.event.event_id,date:clone(detail.event.date),
    text:field.value,text_kind:'SAVED_CONSIDERATION_NOT_SOURCE_QUOTATION',
    source_units:[...new Set(field.references.flatMap(ref=>ref.source_indices))]};
}
function explicitHistory({eventId,details,revision},verify=verifyDetail){
  if(!Array.isArray(details)||new Set(details.map(d=>d?.event?.event_id)).size!==details.length)fail();
  const current=details.find(d=>d.event.event_id===eventId);
  if(!current)fail();
  verify(current,revision);
  const proposal=current.proposal;
  if(!proposal?.prior_offers?.length)return null;
  if(!checkedBidder(current,{allowUnknownTarget:true}))return null;
  const currentRow=rowFor(current);
  if(!currentRow)return null;
  const rows=[],seen=new Set([eventId]);
  for(const snapshot of proposal.prior_offers){
    if(!snapshot.basis?.includes('TYPED_PRIOR_AND_REVISED_REFERENCES'))continue;
    const prior=details.find(d=>d.event.event_id===snapshot.event.event_id);
    if(!prior)continue;
    verify(prior,revision);
    if(!equal(prior.binding,current.binding)||seen.has(prior.event.event_id))fail();
    if(exactDay(prior.event)&&exactDay(current.event)&&exactDay(prior.event)>exactDay(current.event))fail();
    const origin=prior.proposal?.origin;
    if(!checkedBidder(prior,{allowUnknownTarget:true})||origin.actor!==proposal.origin.actor
      ||origin.target&&proposal.origin.target&&origin.target!==proposal.origin.target
        &&![origin.target,proposal.origin.target].every(value=>/^(?:the )?company$/i.test(value))
      ||!equal(snapshot.event,prior.proposal.current.event)
      ||!equal(snapshot.consideration,prior.proposal.current.consideration)
      ||!equal(snapshot.terms_and_conditions,prior.proposal.current.terms_and_conditions))fail();
    const proof=snapshot.proofs?.find(p=>stated(p)&&p.concept_id==='bid.change'
      &&candidateMatches(p.value?.prior_bid_reference,prior.event)
      &&candidateMatches(p.value?.revised_bid_reference,current.event)
      &&proposal.explicit_changes.some(({prior_reference_status,...change})=>equal(change,p))
      &&p.references?.length&&p.references.every(ref=>ref.owner_event_id===eventId)
      &&current.fallback.owned_records.some(record=>equal(record,p)));
    if(!proof)continue;
    const row=rowFor(prior);
    if(!row)continue;
    seen.add(row.event_id);rows.push(row);
  }
  if(!rows.length)return null;
  return {schema:'explicit-proposal-value-history/1',reading_revision:revision,event_id:eventId,
    label:'Explicitly linked prior proposals',rows:[...rows,currentRow],
    limitation:'Saved consideration wording only. No inferred prior offer, equivalent value or calculated change.'};
}
function earlierHistory({eventId,details,revision},verify=verifyDetail){
  if(!Array.isArray(details)||new Set(details.map(d=>d?.event?.event_id)).size!==details.length)fail();
  const current=details.find(d=>d.event.event_id===eventId);
  if(!current)fail();
  verify(current,revision);
  if(!checkedBidder(current)||!exactDay(current.event))return null;
  const currentRow=rowFor(current);
  if(!currentRow)return null;
  const eligible=[];
  for(const detail of details){
    verify(detail,revision);
    if(!equal(detail.binding,current.binding))fail();
    if(detail.event.event_id===eventId||!checkedBidder(detail)
      ||detail.proposal.origin.actor!==current.proposal.origin.actor
      ||detail.proposal.origin.target!==current.proposal.origin.target)continue;
    const day=exactDay(detail.event);
    if(!day||day===exactDay(current.event))return null;
    if(day<exactDay(current.event))eligible.push(detail);
  }
  const latest=eligible.map(d=>exactDay(d.event)).sort().at(-1);
  const prior=eligible.filter(d=>exactDay(d.event)===latest);
  if(prior.length!==1)return null;
  const priorRow=rowFor(prior[0]);
  if(!priorRow)return null;
  return {schema:'earlier-proposal-value-history/1',reading_revision:revision,event_id:eventId,
    label:'Earlier proposals from '+current.proposal.origin.actor,rows:[priorRow,currentRow],
    selection_basis:'EXACT_OWNED_BIDDER_TARGET_AND_DISCLOSED_DATE',
    limitation:'Earlier disclosed proposal from the same bidder. No revision or response relationship is asserted. Values retain their original qualifications; no equivalence or change is calculated.'};
}
function prepareExplicitProposalValueHistory(input){return explicitHistory(input);}
function prepareEarlierProposalValueHistory(input){return earlierHistory(input);}
function prepareProposalValueHistories({details,revision}){
  if(!Array.isArray(details)||new Set(details.map(d=>d?.event?.event_id)).size!==details.length)fail();
  const checked=new Set();
  for(const detail of details){verifyDetail(detail,revision);checked.add(detail);}
  const verify=(detail,requestedRevision)=>{if(requestedRevision!==revision||!checked.has(detail))fail();};
  return Object.fromEntries(details.map(detail=>{
    const input={eventId:detail.event.event_id,details,revision};
    return [input.eventId,explicitHistory(input,verify)||earlierHistory(input,verify)];
  }).filter(([,value])=>value));
}
module.exports={prepareExplicitProposalValueHistory,prepareEarlierProposalValueHistory,prepareProposalValueHistories};
