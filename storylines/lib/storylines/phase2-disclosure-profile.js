const { PHASE2_PROCESS_PROFILE, validatePhase2ProcessValue, isPhase2ProcessValueComplete }
  = require('./phase2-process-profile');

const DISCLOSURE_PROCESS_CONTRACT_VERSION = 'storylines-process-extraction/2.1.0';

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

const profile = structuredClone(PHASE2_PROCESS_PROFILE);
profile.version = '2.1.0';
profile.process_contract_version = DISCLOSURE_PROCESS_CONTRACT_VERSION;
const bid = profile.concepts['bid.proposal'];
bid.value_schema.source_binding_characterisation = { type: 'string', required: true,
  nullable: true, required_for_completeness: false };
bid.semantics += ' Preserve the source\'s express characterisation of this proposal\'s binding nature in source_binding_characterisation, including its scope and exceptions. Otherwise use null. This records source language, not a legal conclusion. Signing a separate agreement does not establish that the proposal is binding.';
const advice = profile.concepts['adviser.advice'];
advice.value_schema.substance_disclosure = { type: 'enum', required: true, nullable: true,
  required_for_completeness: true, values: ['SUBSTANCE_STATED', 'ADVICE_REPORTED_ONLY'] };
advice.required_value_fields.push('substance_disclosure');
advice.completeness_rules.push({ type: 'ADVICE_SUBSTANCE_DISCLOSED',
  state_field: 'substance_disclosure', substance_field: 'disclosed_substance' });
advice.semantics += ' Substance is an actual disclosed recommendation, conclusion or analytical point, not the fact that advice was given or its topic. Use SUBSTANCE_STATED only for disclosed substance. Use ADVICE_REPORTED_ONLY when advice is reported without its substance, and keep disclosed_substance null. If the disclosure state is unknown, use null for both fields. A disclosed recommendation remains substance even if its supporting analyses are not disclosed.';

const DISCLOSURE_PROCESS_PROFILE = freeze(profile);

function legacyValue(conceptId, value) {
  const addedField = conceptId === 'bid.proposal' ? 'source_binding_characterisation'
    : conceptId === 'adviser.advice' ? 'substance_disclosure' : null;
  if (!addedField) return validatePhase2ProcessValue(conceptId, value);
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || !Object.hasOwn(value, addedField)) {
    throw new Error(`DISCLOSURE_PROCESS_VALUE_INVALID:${conceptId}`);
  }
  const original = structuredClone(value);
  delete original[addedField];
  return validatePhase2ProcessValue(conceptId, original);
}

function validateDisclosureProcessValue(conceptId, value) {
  legacyValue(conceptId, value);
  if (conceptId === 'bid.proposal') {
    const characterisation = value.source_binding_characterisation;
    if (characterisation !== null
      && (typeof characterisation !== 'string' || !characterisation.trim())) {
      throw new Error(`DISCLOSURE_PROCESS_VALUE_INVALID:${conceptId}`);
    }
  }
  if (conceptId === 'adviser.advice') {
    const state = value.substance_disclosure;
    if (![null, 'SUBSTANCE_STATED', 'ADVICE_REPORTED_ONLY'].includes(state)
      || (state === 'SUBSTANCE_STATED'
        ? typeof value.disclosed_substance !== 'string' || !value.disclosed_substance.trim()
        : value.disclosed_substance !== null)) {
      throw new Error(`DISCLOSURE_PROCESS_VALUE_INVALID:${conceptId}`);
    }
  }
  return structuredClone(value);
}

function isDisclosureProcessValueComplete(conceptId, value) {
  try {
    validateDisclosureProcessValue(conceptId, value);
    if (conceptId === 'adviser.advice' && value.substance_disclosure !== 'SUBSTANCE_STATED') return false;
    return isPhase2ProcessValueComplete(conceptId, legacyValue(conceptId, value));
  } catch { return false; }
}

module.exports = { DISCLOSURE_PROCESS_CONTRACT_VERSION, DISCLOSURE_PROCESS_PROFILE,
  validateDisclosureProcessValue, isDisclosureProcessValueComplete };
