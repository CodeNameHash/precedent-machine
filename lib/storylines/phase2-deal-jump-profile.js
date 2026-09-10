const { CLARIFIED_PROCESS_PROFILE, validateClarifiedProcessValue,
  isClarifiedProcessValueComplete } = require('./phase2-clarified-profile');

const DEAL_JUMP_PROCESS_CONTRACT_VERSION = 'storylines-process-extraction/2.3.0';

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

const profile = structuredClone(CLARIFIED_PROCESS_PROFILE);
profile.version = '2.3.0';
profile.process_contract_version = DEAL_JUMP_PROCESS_CONTRACT_VERSION;
profile.concepts['process.deal_jump'] = {
  semantics: 'One source-disclosed approach to the target after signing by a party other than the signed-up buyer. An approach before signing or by the signed-up buyer is not a process.deal_jump. A completed switch, termination, winning bid or agreement with the approaching party is not required. Preserve express party identity and the source basis for post-signing timing. Do not infer identity or timing when the source is uncertain.',
  required_value_fields: ['target', 'approaching_party', 'signed_up_buyer',
    'post_signing_basis', 'approach_description', 'signed_agreement_reference'],
  value_schema: {
    approach_date: { type: 'string', required: true, nullable: true,
      required_for_completeness: false },
    relative_time: { type: 'string', required: true, nullable: true,
      required_for_completeness: false },
    target: { type: 'string', required: true, nullable: true,
      required_for_completeness: true },
    approaching_party: { type: 'string', required: true, nullable: true,
      required_for_completeness: true },
    signed_up_buyer: { type: 'string', required: true, nullable: true,
      required_for_completeness: true },
    post_signing_basis: { type: 'string', required: true, nullable: true,
      required_for_completeness: true },
    approach_description: { type: 'string', required: true, nullable: true,
      required_for_completeness: true },
    conditions: { type: 'string_array', required: true, nullable: false,
      required_for_completeness: false },
    signed_agreement_reference: { type: 'reference', required: true, nullable: true,
      required_for_completeness: true, reference_concepts: ['process.signing'] },
    related_event_references: structuredClone(
      CLARIFIED_PROCESS_PROFILE.concepts['process.deal_jump']
        .value_schema.related_event_references)
  },
  completeness_rules: [{ type: 'DISTINCT_PARTIES',
    fields: ['target', 'approaching_party', 'signed_up_buyer'] }]
};

const DEAL_JUMP_PROCESS_PROFILE = freeze(profile);

function exactKeys(value, schema) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === Object.keys(schema).sort().join('\0');
}

function normalisedParty(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').toLowerCase() : null;
}

function validSigningReference(value) {
  if (value === null) return true;
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || value.concept_id !== 'process.signing') return false;
  if (value.kind === 'SOURCE_ANCHOR') {
    const quotation = exactKeys(value, { kind: true, concept_id: true, quotation: true })
      && typeof value.quotation === 'string' && value.quotation.trim().length > 0;
    const location = exactKeys(value, { kind: true, concept_id: true, document_id: true,
      source_unit_id: true, evidence_span_id: true })
      && ['document_id', 'source_unit_id', 'evidence_span_id']
        .every(field => typeof value[field] === 'string' && value[field].trim().length > 0);
    return quotation || location;
  }
  return ['CANDIDATE', 'PRIOR_CONTEXT'].includes(value.kind)
    && exactKeys(value, { kind: true, concept_id: true, candidate_id: true,
      evidence_span_id: true })
    && ['candidate_id', 'evidence_span_id']
      .every(field => typeof value[field] === 'string' && value[field].trim().length > 0);
}

function legacyDealJump(value) {
  const schema = DEAL_JUMP_PROCESS_PROFILE.concepts['process.deal_jump'].value_schema;
  const stringFields = ['approach_date', 'relative_time', 'target', 'approaching_party',
    'signed_up_buyer', 'post_signing_basis', 'approach_description'];
  if (!exactKeys(value, schema)
    || stringFields.some(field => value[field] !== null
      && (typeof value[field] !== 'string' || value[field].trim().length === 0))
    || !Array.isArray(value.conditions)
    || value.conditions.some(item => typeof item !== 'string' || item.trim().length === 0)
    || !Array.isArray(value.related_event_references)
    || !validSigningReference(value.signed_agreement_reference)) {
    throw new Error('DEAL_JUMP_PROCESS_VALUE_INVALID:process.deal_jump');
  }
  const parties = [value.target, value.approaching_party, value.signed_up_buyer]
    .map(normalisedParty).filter(item => item !== null);
  if (new Set(parties).size !== parties.length) {
    throw new Error('DEAL_JUMP_PROCESS_VALUE_INVALID:process.deal_jump');
  }
  const legacy = { jump_date: value.approach_date, relative_time: value.relative_time,
    actor: value.approaching_party, from_subject: value.signed_up_buyer,
    to_subject: value.target, disclosed_reason: value.approach_description,
    conditions: structuredClone(value.conditions),
    related_event_references: [value.signed_agreement_reference,
      ...value.related_event_references].filter(Boolean) };
  try { validateClarifiedProcessValue('process.deal_jump', legacy); } catch {
    throw new Error('DEAL_JUMP_PROCESS_VALUE_INVALID:process.deal_jump');
  }
  return legacy;
}

function validateDealJumpProcessValue(conceptId, value) {
  if (conceptId !== 'process.deal_jump') return validateClarifiedProcessValue(conceptId, value);
  legacyDealJump(value);
  return structuredClone(value);
}

function isDealJumpProcessValueComplete(conceptId, value) {
  if (conceptId !== 'process.deal_jump') return isClarifiedProcessValueComplete(conceptId, value);
  try {
    validateDealJumpProcessValue(conceptId, value);
    return DEAL_JUMP_PROCESS_PROFILE.concepts[conceptId].required_value_fields
      .every(field => value[field] !== null
        && (!Array.isArray(value[field]) || value[field].length > 0));
  } catch { return false; }
}

module.exports = { DEAL_JUMP_PROCESS_CONTRACT_VERSION, DEAL_JUMP_PROCESS_PROFILE,
  validateDealJumpProcessValue, isDealJumpProcessValueComplete };
