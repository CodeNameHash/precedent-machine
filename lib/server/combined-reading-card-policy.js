'use strict';
const {selectedCalendarDay}=require('./combined-event-proposal-selection');

function sourceBoardMeeting(record,evidence=[],heldFields=[]){
  const value=record?.record?.value||record?.value,ids=record?.selected_evidence_span_ids||record?.evidence_span_ids||[];
  if(record?.record_ref?.concept_id!=='meeting.occurrence'||record.checks?.structural?.state!=='PASS'
    ||!['SUPPORTED','NOT_CHECKED'].includes(record.checks?.model?.state)
    ||heldFields.some(row=>['concept_id','meeting_label','meeting_date'].includes(typeof row==='string'?row:row.field)))return false;
  const date=selectedCalendarDay(value?.meeting_date);if(!date)return false;
  return ids.some(id=>{
    const spans=evidence.filter(span=>span.evidence_span_id===id);if(spans.length!==1)return false;
    const quote=spans[0].quotation;if(typeof quote!=='string')return false;
    const first=quote.split(/[.!?](?:\s|$)/u)[0];
    const meeting=first.match(/\b(?:board(?: of directors)?|special committee|transaction committee)\s+(?:held|convened)\s+(?:a |an |the )?(?:(?:telephonic|virtual|special|regular|in-person) )?meeting\b/i);
    if(!meeting||/\b(?:FDA|Food and Drug Administration|Oncologic Drugs Advisory Committee|would|might|could|not)\b/i.test(first.slice(0,meeting.index)))return false;
    const dates=first.match(/\b(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}\b|\b\d{4}-\d{2}-\d{2}\b/g)||[];
    return dates.length===1&&selectedCalendarDay(dates[0])===date;
  });
}

function combinedReadingCardPolicy({concept_id:concept,value,owned_records:owned=[],source_record:sourceRecord=null,source_evidence:evidence=[],held_fields:heldFields=[]}={}) {
  if(concept==='bid.proposal')return {kind:'PROPOSAL',allowed_card_roles:['PROPOSAL_TERM']};
  if(concept==='negotiation.event')return {kind:'NEGOTIATION',allowed_card_roles:['PROPOSAL_TERM','EVENT_POINT']};
  const body=concept==='meeting.occurrence'?value?.meeting_label:concept==='governance.decision'?value?.decision_body:null;
  const governingBody=typeof body==='string'?body.match(/\b(?:board|committee)\b/i):null;
  const regulator=typeof body==='string'?body.match(/\b(?:FDA|Food and Drug Administration|Oncologic Drugs Advisory Committee)\b/i):null;
  if(governingBody&&(!regulator||regulator.index>governingBody.index)) {
    return {kind:'BOARD',allowed_card_roles:['BOARD_POINT','BOARD_DETERMINATION']};
  }
  if(concept==='meeting.occurrence'&&(typeof body!=='string'||!body.trim())
    &&(owned.some(record=>record.concept_id==='governance.decision'&&combinedReadingCardPolicy(record).kind==='BOARD')
      ||sourceBoardMeeting(sourceRecord,evidence,heldFields))) {
    return {kind:'BOARD',allowed_card_roles:['BOARD_POINT','BOARD_DETERMINATION']};
  }
  if(concept==='process.signing'&&/\b(?:confidentiality|non[- ]disclosure|nondisclosure)\b|\bNDA\b/i.test(value?.agreement_name||'')) {
    return {kind:'NDA',allowed_card_roles:['NDA_STANDSTILL']};
  }
  return {kind:'EVENT',allowed_card_roles:['EVENT_POINT']};
}
module.exports={combinedReadingCardPolicy,sourceBoardMeeting};
