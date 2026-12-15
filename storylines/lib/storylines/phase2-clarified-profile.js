const { DISCLOSURE_PROCESS_PROFILE, validateDisclosureProcessValue,
  isDisclosureProcessValueComplete } = require('./phase2-disclosure-profile');

const CLARIFIED_PROCESS_CONTRACT_VERSION = 'storylines-process-extraction/2.2.0';

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

const profile = structuredClone(DISCLOSURE_PROCESS_PROFILE);
profile.version = '2.2.0';
profile.process_contract_version = CLARIFIED_PROCESS_CONTRACT_VERSION;
const advice = profile.concepts['adviser.advice'];
advice.value_schema.occurrence_scope = { type: 'enum', required: true, nullable: true,
  required_for_completeness: true, values: ['INDIVIDUAL_EVENT', 'RECURRING_ACTIVITY'] };
advice.value_schema.attribution_mode = { type: 'enum', required: true, nullable: true,
  required_for_completeness: true, values: ['ADVISER_ONLY', 'JOINT_ATTRIBUTION'] };
advice.value_schema.joint_attributors = { type: 'string_array', required: true, nullable: false,
  required_for_completeness: false };
advice.required_value_fields.push('occurrence_scope', 'attribution_mode');
advice.semantics = advice.semantics.replace('One disclosed advice event.',
  'One disclosed advice event or one source-disclosed recurring advisory activity.');
advice.semantics += ' occurrence_scope distinguishes one disclosed occurrence from recurring advisory activity. '
  + 'Keep adviser limited to the professional adviser. Use JOINT_ATTRIBUTION and joint_attributors when '
  + 'the source attributes the statement jointly to the adviser and other speakers. Do not infer adviser-only '
  + 'attribution from a composite source clause. Do not invent an advice_date for recurring activity. Do not treat '
  + 'the Board or management as the professional adviser merely because the source jointly attributes a statement '
  + 'to them and an adviser. Do not use the recipient as its own adviser. Professional briefings may be '
  + 'ADVICE_REPORTED_ONLY; a recommendation is not required. Counterparty professional communications are not '
  + 'advice unless the source states an advice relationship.';
const calculation = profile.concepts['process.consideration_calculation'];
const component = calculation.value_schema.inputs.item_schema;
delete component.payment_timing;
component.contingency_state = { type: 'enum', required: true, nullable: true,
  required_for_completeness: true, values: ['FIXED', 'CONTINGENT'] };
component.payment_time_text = { type: 'string', required: true, nullable: true,
  required_for_completeness: false };
component.disclosed_qualifiers = { type: 'string_array', required: true, nullable: false,
  required_for_completeness: false };
calculation.semantics += ' contingency_state distinguishes a disclosed base or non-milestone component from a '
  + 'contingent component; FIXED does not mean unconditional or paid at a particular time. Use null when the '
  + 'source does not support either classification. payment_time_text contains only express payment-time wording. '
  + 'Keep express tranche conditions and deadlines in disclosed_qualifiers; qualifier amounts are descriptive '
  + 'and are not additional arithmetic inputs.';
const DURATION_FIELDS = Object.freeze({
  'exclusivity.request': ['scheduled_duration'],
  'exclusivity.conditional_authorisation': ['scheduled_duration'],
  'exclusivity.entered': ['scheduled_duration'],
  'exclusivity.proposed_term_change': ['proposed_scheduled_duration'],
  'exclusivity.extension': ['prior_scheduled_duration', 'scheduled_duration'],
  'exclusivity.termination': ['prior_scheduled_duration']
});
for (const [conceptId, fields] of Object.entries(DURATION_FIELDS)) {
  const definition = profile.concepts[conceptId];
  for (const field of fields) definition.value_schema[field] = { type: 'string', required: true,
    nullable: true, required_for_completeness: false };
  definition.semantics += ' Keep an express duration separate from an express scheduled end. A duration is source '
    + 'period wording, such as seven days. A scheduled end is a source date or timestamp. Never calculate one '
    + 'from the other; preserve both when both are stated.';
}

const CLARIFIED_PROCESS_PROFILE = freeze(profile);

function exactKeys(value, schema) {
  return Object.keys(value).sort().join('\0') === Object.keys(schema).sort().join('\0');
}

function invalid(conceptId) {
  throw new Error(`CLARIFIED_PROCESS_VALUE_INVALID:${conceptId}`);
}

function normalisedLabel(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').toLowerCase() : null;
}

const INTERNAL_ADVISER_LABELS = Object.freeze([
  'board', 'the board', 'board of directors', 'the board of directors', 'management',
  'the management', 'company management', 'the company management', "company's management",
  "the company's management"
]);

function isInternalAdviserLabel(value) {
  return INTERNAL_ADVISER_LABELS.includes(normalisedLabel(value));
}

function validateAdvice(value) {
  const schema = CLARIFIED_PROCESS_PROFILE.concepts['adviser.advice'].value_schema;
  const adviserLabel = normalisedLabel(value?.adviser);
  if (!value || typeof value !== 'object' || Array.isArray(value) || !exactKeys(value, schema)
    || ![null, 'INDIVIDUAL_EVENT', 'RECURRING_ACTIVITY'].includes(value.occurrence_scope)
    || ![null, 'ADVISER_ONLY', 'JOINT_ATTRIBUTION'].includes(value.attribution_mode)
    || !Array.isArray(value.joint_attributors)
    || value.joint_attributors.some(item => typeof item !== 'string' || !item.trim())
    || (value.attribution_mode === 'ADVISER_ONLY' && value.joint_attributors.length !== 0)
    || (value.attribution_mode === 'JOINT_ATTRIBUTION' && value.joint_attributors.length === 0)
    || (value.attribution_mode === null && value.joint_attributors.length !== 0)
    || (value.occurrence_scope === 'RECURRING_ACTIVITY' && value.advice_date !== null)
    || isInternalAdviserLabel(value.adviser)
    || (adviserLabel != null && adviserLabel === normalisedLabel(value.recipient))
    || value.joint_attributors.some(item => normalisedLabel(item) === adviserLabel)) {
    invalid('adviser.advice');
  }
  const legacy = structuredClone(value);
  delete legacy.occurrence_scope;
  delete legacy.attribution_mode;
  delete legacy.joint_attributors;
  validateDisclosureProcessValue('adviser.advice', legacy);
  return structuredClone(value);
}

function legacyCalculation(value) {
  const schema = CLARIFIED_PROCESS_PROFILE.concepts['process.consideration_calculation'].value_schema;
  const itemSchema = schema.inputs.item_schema;
  if (!value || typeof value !== 'object' || Array.isArray(value) || !exactKeys(value, schema)
    || !Array.isArray(value.inputs) || value.inputs.some(item => !item || typeof item !== 'object'
      || Array.isArray(item) || !exactKeys(item, itemSchema)
      || ![null, 'FIXED', 'CONTINGENT'].includes(item.contingency_state)
      || (item.payment_time_text !== null
        && (typeof item.payment_time_text !== 'string' || !item.payment_time_text.trim()))
      || !Array.isArray(item.disclosed_qualifiers)
      || item.disclosed_qualifiers.some(row => typeof row !== 'string' || !row.trim())
      || (item.input_role === 'COMPARISON_PRICE'
        && (item.contingency_state !== null || item.payment_time_text !== null)))) {
    invalid('process.consideration_calculation');
  }
  const legacy = structuredClone(value);
  legacy.inputs = legacy.inputs.map(item => {
    const paymentTiming = item.contingency_state === 'CONTINGENT' ? 'CONTINGENT'
      : item.contingency_state === 'FIXED' ? 'UPFRONT' : null;
    delete item.contingency_state;
    delete item.payment_time_text;
    delete item.disclosed_qualifiers;
    return { ...item, payment_timing: paymentTiming };
  });
  try { validateDisclosureProcessValue('process.consideration_calculation', legacy); } catch {
    invalid('process.consideration_calculation');
  }
  return legacy;
}

function legacyExclusivity(conceptId, value) {
  const schema = CLARIFIED_PROCESS_PROFILE.concepts[conceptId].value_schema;
  const durationFields = DURATION_FIELDS[conceptId];
  if (!value || typeof value !== 'object' || Array.isArray(value) || !exactKeys(value, schema)
    || durationFields.some(field => value[field] !== null
      && (typeof value[field] !== 'string' || !value[field].trim()))) invalid(conceptId);
  const legacy = structuredClone(value);
  durationFields.forEach(field => delete legacy[field]);
  try { validateDisclosureProcessValue(conceptId, legacy); } catch { invalid(conceptId); }
  return legacy;
}

function validateClarifiedProcessValue(conceptId, value) {
  if (conceptId === 'adviser.advice') return validateAdvice(value);
  if (conceptId === 'process.consideration_calculation') {
    legacyCalculation(value);
    return structuredClone(value);
  }
  if (Object.hasOwn(DURATION_FIELDS, conceptId)) {
    legacyExclusivity(conceptId, value);
    return structuredClone(value);
  }
  return validateDisclosureProcessValue(conceptId, value);
}

function isClarifiedProcessValueComplete(conceptId, value) {
  try {
    validateClarifiedProcessValue(conceptId, value);
    if (conceptId === 'process.consideration_calculation') {
      return isDisclosureProcessValueComplete(conceptId, legacyCalculation(value));
    }
    if (Object.hasOwn(DURATION_FIELDS, conceptId)) {
      return isDisclosureProcessValueComplete(conceptId, legacyExclusivity(conceptId, value));
    }
    if (conceptId !== 'adviser.advice') return isDisclosureProcessValueComplete(conceptId, value);
    if (value.occurrence_scope === null || value.attribution_mode === null) return false;
    const legacy = structuredClone(value);
    delete legacy.occurrence_scope;
    delete legacy.attribution_mode;
    delete legacy.joint_attributors;
    return isDisclosureProcessValueComplete(conceptId, legacy);
  } catch { return false; }
}

module.exports = { CLARIFIED_PROCESS_CONTRACT_VERSION, CLARIFIED_PROCESS_PROFILE,
  validateClarifiedProcessValue, isClarifiedProcessValueComplete };
