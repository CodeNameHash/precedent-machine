'use strict';
const { ORAL_CONFIRMATION_PROCESS_PROFILE: previous } = require('./phase2-oral-confirmation-profile');
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const profile = structuredClone(previous);
profile.version = '2.16.0';
profile.process_contract_version = 'storylines-process-extraction/2.16.0';
profile.reported_result_occurrence_version = '3.0.0';
profile.concepts['process.consideration_calculation'].semantics += ' Exact source-reported premium proof also permits premium of approximately X% over a stated comparison, with the disclosed approximation unchanged. Keep the whole sentence, complete clause and comparison including dates and punctuation. Do not calculate a missing price or premium, omit qualifications, or treat occurrence proof as source support for other fields or acceptance.';
module.exports = { PREMIUM_OF_PROCESS_PROFILE: freeze(profile),
  PREMIUM_OF_PROCESS_CONTRACT_VERSION: profile.process_contract_version };
