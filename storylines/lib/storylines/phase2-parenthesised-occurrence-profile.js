'use strict';
const { EXPANDED_CONTEXT_PROCESS_PROFILE } = require('./phase2-expanded-context-profile');
const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
const profile = structuredClone(EXPANDED_CONTEXT_PROCESS_PROFILE);
profile.version = '2.12.0';
profile.process_contract_version = 'storylines-process-extraction/2.12.0';
profile.reported_result_occurrence_version = '2.0.0';
profile.concepts['process.consideration_calculation'].semantics += ' An exact premium clause may also end at the closing parenthesis of its enclosing parenthetical premium statement, before a separate and/semicolon continuation. Retain that closing parenthesis in reported_result_clause and reported_comparison_text. Never stop at an internal parenthesis in the comparison, omit a compound comparison, or omit approximation or dates. Numeric proof still does not establish semantic field support.';
module.exports = { PARENTHESISED_OCCURRENCE_PROCESS_PROFILE: freeze(profile),
  PARENTHESISED_OCCURRENCE_PROCESS_CONTRACT_VERSION: profile.process_contract_version };
