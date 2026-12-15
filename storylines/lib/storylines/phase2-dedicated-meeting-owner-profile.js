'use strict';
const {RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE}=require('./phase2-recent-meeting-occurrence-profile');
const {validateMeetingDetailProcessValue}=require('./phase2-meeting-detail-profile');
const {validateReportedOccurrenceValue}=require('./phase2-reported-occurrence-profile');
function freeze(value){if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;}
const profile=structuredClone(RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE);
profile.version='2.14.0';
profile.process_contract_version='storylines-process-extraction/2.14.0';
profile.meeting_detail_version='2.0.0';
profile.concepts['process.material_event'].semantics+=' In this version, meeting_reference alone identifies the owner of MEETING_DETAIL. References to earlier meetings in related_event_references are contextual links, not additional owners. Preserve those links without moving the detail to a prior meeting. The dedicated owner must still resolve uniquely to an eligible meeting with matching source evidence. A missing, unresolved or conflicting owner cannot become a standalone event.';
function validateDedicatedMeetingOwnerValue(conceptId,value){
  return conceptId==='process.material_event'
    ?validateMeetingDetailProcessValue(conceptId,value,'2.0.0')
    :validateReportedOccurrenceValue(conceptId,value);
}
module.exports={
  DEDICATED_MEETING_OWNER_PROCESS_PROFILE:freeze(profile),
  DEDICATED_MEETING_OWNER_PROCESS_CONTRACT_VERSION:profile.process_contract_version,
  validateDedicatedMeetingOwnerValue
};
