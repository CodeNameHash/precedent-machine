'use strict';

const { DEAL_JUMP_PROCESS_PROFILE, validateDealJumpProcessValue,
  isDealJumpProcessValueComplete } = require('./phase2-deal-jump-profile');

const PROPOSAL_RESPONSE_PROCESS_CONTRACT_VERSION = 'storylines-process-extraction/2.4.0';
const CATEGORIES = Object.freeze([
  'OUTRIGHT_REJECTION',
  'CONDITIONAL_REFUSAL',
  'CONCERN_WITHOUT_REJECTION'
]);

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

const profile = structuredClone(DEAL_JUMP_PROCESS_PROFILE);
profile.version = '2.4.0';
profile.process_contract_version = PROPOSAL_RESPONSE_PROCESS_CONTRACT_VERSION;
const decision = profile.concepts['governance.decision'];
const materialEvent = profile.concepts['process.material_event'];
const categoryField = { type: 'enum', required: true, nullable: true,
  required_for_completeness: false, values: [...CATEGORIES] };
const reasonField = { type: 'string', required: true, nullable: true,
  required_for_completeness: false };
for (const definition of [decision, materialEvent]) {
  definition.value_schema.proposal_response_category = structuredClone(categoryField);
  definition.value_schema.proposal_response_stated_reason = structuredClone(reasonField);
}
materialEvent.value_schema.proposal_response_category.values = ['CONCERN_WITHOUT_REJECTION'];
decision.semantics += ' proposal_response_category is a source-supported draft assertion about one identified proposal. OUTRIGHT_REJECTION means an unconditional refusal of an identified proposal. CONDITIONAL_REFUSAL means a refusal unless a stated change or condition is satisfied. CONCERN_WITHOUT_REJECTION means the source expressly discloses concern about the identified proposal and discloses no refusal in the complete relevant source scope. A word such as inadequacy or concern does not by itself establish any category. Do not infer a category from keywords or from a truncated source scope. Use null when the source does not support one of these exact categories. proposal_response_stated_reason preserves an expressly stated reason or concern even when the category is null or uncertain. A non-null category requires an exact candidate or checked source-evidence reference to the identified bid.proposal; a prior-context or unresolved mention is insufficient. Preserve all express qualifications in conditions.';
materialEvent.semantics += ' Use this concept for an expressly disclosed Board or committee proposal concern only when the source discloses no Board or committee decision for that response. Adviser concern alone is insufficient. Put the disclosed action and context in description. If the source expressly discloses a Board or committee decision, emit only governance.decision for that response. Never emit the same response as both concepts. proposal_response_category is a source-supported draft assertion about one identified proposal and is null or CONCERN_WITHOUT_REJECTION only. CONCERN_WITHOUT_REJECTION means the complete relevant source scope expressly discloses concern about the identified proposal and discloses no refusal. A word such as inadequacy or concern does not by itself establish the category. Do not infer the category from keywords or from a truncated source scope. Use null when the source does not support this exact category. proposal_response_stated_reason preserves an expressly stated reason or concern even when the category is null or uncertain. A non-null category requires an exact candidate or checked source-evidence reference to the identified bid.proposal; a prior-context or unresolved mention is insufficient. Preserve all express qualifications in conditions.';

const PROPOSAL_RESPONSE_PROCESS_PROFILE = freeze(profile);

function invalid(conceptId) {
  throw new Error(`PROPOSAL_RESPONSE_PROCESS_VALUE_INVALID:${conceptId}`);
}

function validateProposalResponseProcessValue(conceptId, value) {
  if (!['governance.decision', 'process.material_event'].includes(conceptId)) {
    return validateDealJumpProcessValue(conceptId, value);
  }
  const schema = PROPOSAL_RESPONSE_PROCESS_PROFILE.concepts[conceptId].value_schema;
  const allowedCategories = conceptId === 'process.material_event'
    ? [null, 'CONCERN_WITHOUT_REJECTION'] : [null, ...CATEGORIES];
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join('\0') !== Object.keys(schema).sort().join('\0')
    || !allowedCategories.includes(value.proposal_response_category)
    || (value.proposal_response_stated_reason !== null
      && (typeof value.proposal_response_stated_reason !== 'string'
        || !value.proposal_response_stated_reason.trim()))
    || (value.proposal_response_category !== null
      && !value.related_event_references?.some(reference =>
        reference?.concept_id === 'bid.proposal'
          && ['CANDIDATE', 'SOURCE_ANCHOR'].includes(reference.kind)))) invalid(conceptId);
  const legacy = structuredClone(value);
  delete legacy.proposal_response_category;
  delete legacy.proposal_response_stated_reason;
  try { validateDealJumpProcessValue(conceptId, legacy); } catch { invalid(conceptId); }
  return structuredClone(value);
}

function isProposalResponseProcessValueComplete(conceptId, value) {
  try {
    validateProposalResponseProcessValue(conceptId, value);
    if (!['governance.decision', 'process.material_event'].includes(conceptId)) {
      return isDealJumpProcessValueComplete(conceptId, value);
    }
    const legacy = structuredClone(value);
    delete legacy.proposal_response_category;
    delete legacy.proposal_response_stated_reason;
    return isDealJumpProcessValueComplete(conceptId, legacy);
  } catch { return false; }
}

module.exports = { CATEGORIES, PROPOSAL_RESPONSE_PROCESS_CONTRACT_VERSION,
  PROPOSAL_RESPONSE_PROCESS_PROFILE, validateProposalResponseProcessValue,
  isProposalResponseProcessValueComplete };
