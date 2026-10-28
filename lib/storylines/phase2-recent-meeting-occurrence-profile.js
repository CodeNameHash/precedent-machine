'use strict';
const { PARENTHESISED_OCCURRENCE_PROCESS_PROFILE } = require('./phase2-parenthesised-occurrence-profile');
const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
const profile = structuredClone(PARENTHESISED_OCCURRENCE_PROCESS_PROFILE);
profile.version = '2.13.0';
profile.process_contract_version = 'storylines-process-extraction/2.13.0';
profile.context_selector_version = 'ordered-section-context/3.2.0';
module.exports = { RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE: freeze(profile),
  RECENT_MEETING_OCCURRENCE_PROCESS_CONTRACT_VERSION: profile.process_contract_version };
