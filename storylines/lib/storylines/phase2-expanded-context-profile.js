'use strict';

const { REPORTED_OCCURRENCE_PROCESS_PROFILE } = require('./phase2-reported-occurrence-profile');
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const profile = structuredClone(REPORTED_OCCURRENCE_PROCESS_PROFILE);
profile.version = '2.11.0';
profile.process_contract_version = 'storylines-process-extraction/2.11.0';
profile.limits.max_extraction_request_bytes = 131072;

module.exports = {
  EXPANDED_CONTEXT_PROCESS_PROFILE: freeze(profile),
  EXPANDED_CONTEXT_PROCESS_CONTRACT_VERSION: profile.process_contract_version
};
