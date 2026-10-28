'use strict';

function combinedReadingCardPolicy({concept_id:concept,value}={}) {
  if(concept==='bid.proposal')return {kind:'PROPOSAL',allowed_card_roles:['PROPOSAL_TERM']};
  if(concept==='negotiation.event')return {kind:'NEGOTIATION',allowed_card_roles:['PROPOSAL_TERM','EVENT_POINT']};
  if((concept==='meeting.occurrence'&&/\b(?:board|committee)\b/i.test(value?.meeting_label||''))
    ||(concept==='governance.decision'&&/\b(?:board|committee)\b/i.test(value?.decision_body||''))) {
    return {kind:'BOARD',allowed_card_roles:['BOARD_POINT','BOARD_DETERMINATION']};
  }
  if(concept==='process.signing'&&/\b(?:confidentiality|non[- ]disclosure|nondisclosure)\b|\bNDA\b/i.test(value?.agreement_name||'')) {
    return {kind:'NDA',allowed_card_roles:['NDA_STANDSTILL']};
  }
  return {kind:'EVENT',allowed_card_roles:['EVENT_POINT']};
}
module.exports={combinedReadingCardPolicy};
