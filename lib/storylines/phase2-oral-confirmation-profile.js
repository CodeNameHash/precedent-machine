'use strict';

const { DEDICATED_MEETING_OWNER_PROCESS_PROFILE: previous,
  validateDedicatedMeetingOwnerValue } = require('./phase2-dedicated-meeting-owner-profile');

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

const profile = structuredClone(previous);
profile.version = '2.15.0';
profile.process_contract_version = 'storylines-process-extraction/2.15.0';
const opinion = profile.concepts['adviser.opinion'];
opinion.semantics += ' An oral opinion subsequently confirmed in writing is one disclosed opinion, not two opinions merely because both forms are stated. For ORAL_CONFIRMED_IN_WRITING, preserve the disclosed oral timing and leave written_opinion_date null when the written confirmation date is not stated. Do not copy the oral date into written_opinion_date or infer a calendar date from subsequent confirmation. This does not establish source support or permit automatic merging of separate records.';
opinion.completeness_rules.find(rule => rule.type === 'OPINION_DISCLOSURE')
  .written_date_required_forms = ['WRITTEN'];

function validateOralConfirmationValue(conceptId, value) {
  return validateDedicatedMeetingOwnerValue(conceptId, value);
}

function isOralConfirmationValueComplete(conceptId, value) {
  const { isProcessValueCompleteForProfile } = require('./process-profile-runtime');
  if (conceptId !== 'adviser.opinion' || value?.opinion_form !== 'ORAL_CONFIRMED_IN_WRITING') {
    return isProcessValueCompleteForProfile(previous, conceptId, value);
  }
  let valid;
  try { valid = validateOralConfirmationValue(conceptId, value); } catch { return false; }
  if (opinion.required_value_fields.some(field => valid[field] === null
    || (Array.isArray(valid[field]) && valid[field].length === 0))) return false;
  const rule = opinion.completeness_rules.find(item => item.type === 'OPINION_DISCLOSURE');
  return rule.date_fields.some(field => valid[field] !== null)
    && rule.delivered_fields.every(field => valid[field] !== null);
}

module.exports = {
  ORAL_CONFIRMATION_PROCESS_PROFILE: freeze(profile),
  ORAL_CONFIRMATION_PROCESS_CONTRACT_VERSION: profile.process_contract_version,
  validateOralConfirmationValue,
  isOralConfirmationValueComplete
};
