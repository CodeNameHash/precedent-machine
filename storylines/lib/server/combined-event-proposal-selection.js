'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const POLICY='CURRENT_CONTACT_OWNED_PROPOSAL_V1';
const valueOf=record=>record?.record?.value||record?.value;
const evidenceOf=record=>record?.selected_evidence_span_ids||record?.evidence_span_ids||[];
const text=value=>typeof value==='string'&&value.trim().length>0;
function day(value){
  if(!text(value))return null;
  const date=value.trim();
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)&&!/^(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}$/.test(date))return null;
  const stamp=Date.parse(date);if(!Number.isFinite(stamp))return null;
  const iso=new Date(stamp).toISOString().slice(0,10);
  const normalised=/^\d{4}-\d{2}-\d{2}$/.test(date)?iso:new Date(stamp).toLocaleDateString('en-US',{
    month:'long',day:'numeric',year:'numeric',timeZone:'UTC'});
  return normalised===date?iso:null;
}
function selectEventProposalRecord({event,records,heldFields=()=>[]}={}){
  const byId=records instanceof Map?records:new Map((records||[]).map(record=>[record.record_ref.record_id,record]));
  const anchor=byId.get(event?.anchor?.record_ref?.record_id);
  if(!anchor||!equal(anchor.record_ref,event.anchor.record_ref))return null;
  if(['bid.proposal','negotiation.event'].includes(anchor.record_ref.concept_id))return anchor;
  if(anchor.record_ref.concept_id!=='contact.event'||!Array.isArray(event.members))return null;
  const memberOf=record=>event.members.find(member=>equal(member.record_ref,record.record_ref));
  const held=(record,fields)=>(heldFields(record.record_ref.record_id)||[])
    .some(row=>fields.includes(typeof row==='string'?row:row.field));
  const safe=record=>record.checks?.structural?.state==='PASS'
    &&['SUPPORTED','NOT_CHECKED'].includes(record.checks?.model?.state)&&evidenceOf(record).length
    &&memberOf(record)?.evidence_span_ids?.length;
  if(!safe(anchor)||held(anchor,['concept_id','contact_date','related_event_references']))return null;
  const contactDay=day(valueOf(anchor)?.contact_date);if(!contactDay)return null;
  function pointsTo(from,to){
    return (valueOf(from)?.related_event_references||[]).some(reference=>reference?.kind==='CANDIDATE'
      &&reference.candidate_id===to.record_ref.record_id&&reference.concept_id===to.record_ref.concept_id
      &&[from,to].every(record=>evidenceOf(record).includes(reference.evidence_span_id)
        &&memberOf(record).evidence_span_ids.includes(reference.evidence_span_id)));
  }
  const candidates=event.members.map(member=>byId.get(member.record_ref.record_id)).filter(record=>{
    if(!record||!safe(record))return false;
    const concept=record.record_ref.concept_id,value=valueOf(record);
    if(concept==='bid.proposal'){
      if(!text(value.bidder)||!text(value.consideration)||day(value.proposal_date)!==contactDay
        ||held(record,['concept_id','bidder','target','consideration','proposal_date','related_event_references']))return false;
    }else if(concept==='negotiation.event'){
      if(!text(value.position_owner)||day(value.negotiation_date)!==contactDay
        ||!/\bcounter[- ]?(?:offer|proposal)\b/i.test(`${value.subject||''} ${value.disclosed_position||''}`)
        ||held(record,['concept_id','position_owner','subject','disclosed_position','negotiation_date','related_event_references']))return false;
    }else return false;
    return pointsTo(anchor,record)||pointsTo(record,anchor);
  });
  return candidates.length===1?candidates[0]:null;
}
module.exports={OWNED_PROPOSAL_CARD_POLICY:POLICY,selectEventProposalRecord,selectedCalendarDay:day};
