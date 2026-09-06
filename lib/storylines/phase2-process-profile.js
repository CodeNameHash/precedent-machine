const { PROCESS_EXTRACTION_PROFILE,
  isProcessValueComplete, validateProcessValue } = require('./phase1c-process-profile');

const PHASE2_PROCESS_CONTRACT_VERSION = 'storylines-process-extraction/2.0.0';
const PHASE2_OCCURRENCE_IDENTITY_VERSION = '4.0.0';

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

const string = (requiredForCompleteness = false) => ({ type: 'string', required: true,
  nullable: true, required_for_completeness: requiredForCompleteness });
const strings = (requiredForCompleteness = false) => ({ type: 'string_array', required: true,
  nullable: false, required_for_completeness: requiredForCompleteness });
const reference = referenceConcepts => ({ type: 'reference', required: true, nullable: true,
  required_for_completeness: false, reference_concepts: referenceConcepts });
const references = referenceConcepts => ({ type: 'reference_array', required: true, nullable: false,
  required_for_completeness: false, reference_concepts: referenceConcepts });
const enumeration = (values, requiredForCompleteness = false) => ({ type: 'enum', required: true,
  nullable: true, required_for_completeness: requiredForCompleteness, values });
const decimal = requiredForCompleteness => ({ type: 'decimal_string', required: true, nullable: true,
  required_for_completeness: requiredForCompleteness });
const count = requiredForCompleteness => ({ type: 'positive_integer', required: true, nullable: true,
  required_for_completeness: requiredForCompleteness });
const moneyComponents = requiredForCompleteness => ({ type: 'money_component_array', required: true,
  nullable: false, required_for_completeness: requiredForCompleteness });
const conversions = () => ({ type: 'conversion_input_array', required: true, nullable: false,
  required_for_completeness: false });

const EVENT_REFERENCES = ['contact.event', 'negotiation.event', 'governance.decision', 'process.signing',
  'process.deal_jump', 'process.material_event', 'meeting.occurrence', 'bid.proposal', 'exclusivity.entered'];

function concept(semantics, valueSchema, completenessRules = []) {
  return { semantics, required_value_fields: Object.entries(valueSchema)
    .filter(([, field]) => field.required_for_completeness).map(([name]) => name),
  value_schema: valueSchema, completeness_rules: completenessRules };
}

const dateOrRelative = (dateField, relativeField = 'relative_time') => ({
  type: 'DATE_OR_RELATIVE', fields: [dateField, relativeField]
});

const PHASE2_CONCEPTS = {
  'contact.event': concept('One disclosed contact. It is not a negotiation, offer or agreement unless the source states that separately.', {
    contact_date: string(), relative_time: string(), actors: strings(true), contact_form: string(),
    subject: string(true), conditions: strings(), related_event_references: references(EVENT_REFERENCES)
  }, [dateOrRelative('contact_date')]),
  'negotiation.event': concept('One disclosed negotiation or negotiating position. Keep willingness, direction and execution distinct.', {
    negotiation_date: string(), relative_time: string(), actors: strings(true),
    position_owner: string(true), subject: string(true), disclosed_position: string(true),
    conditions: strings(), related_event_references: references(EVENT_REFERENCES)
  }, [dateOrRelative('negotiation_date')]),
  'process.deal_jump': concept('One expressly disclosed change from one transaction path or counterparty to another. Preserve the source reason without inferring it.', {
    jump_date: string(), relative_time: string(), actor: string(true), from_subject: string(true),
    to_subject: string(true), disclosed_reason: string(), conditions: strings(),
    related_event_references: references(EVENT_REFERENCES)
  }, [dateOrRelative('jump_date')]),
  'governance.decision': concept('One expressly disclosed Board or committee decision, including its decision maker and action.', {
    decision_date: string(), relative_time: string(), decision_body: string(true),
    decision_action: string(true), subject: string(true), conditions: strings(),
    related_event_references: references(EVENT_REFERENCES)
  }, [dateOrRelative('decision_date')]),
  'process.signing': concept('One expressly disclosed signing or execution event. A direction or authorisation is not execution.', {
    signing_date: string(), relative_time: string(), parties: strings(true),
    agreement_name: string(true), conditions: strings(), related_event_references: references(EVENT_REFERENCES)
  }, [dateOrRelative('signing_date')]),
  'process.material_event': concept('One other source-disclosed material process event, without classifying it as unusual.', {
    event_date: string(), relative_time: string(), actors: strings(true), subject: string(true),
    description: string(true), conditions: strings(), related_event_references: references(EVENT_REFERENCES)
  }, [dateOrRelative('event_date')]),
  'adviser.engagement': concept('One disclosed adviser engagement, the client served and the disclosed role.', {
    engagement_date: string(), adviser: string(true), client: string(true), disclosed_role: string(true),
    conditions: strings(), related_event_reference: reference(EVENT_REFERENCES)
  }),
  'adviser.advice': concept('One disclosed advice event. Preserve adviser, recipient, subject, substance and any linked meeting.', {
    advice_date: string(), relative_time: string(), adviser: string(true), recipient: string(true),
    subject: string(true), disclosed_substance: string(true),
    meeting_reference: reference(['meeting.occurrence'])
  }, [dateOrRelative('advice_date')]),
  'adviser.fee': concept('One disclosed adviser fee. Keep amount or formula, basis and payment conditions separate from opinion delivery.', {
    adviser: string(true), client: string(true), amount: decimal(false), currency: string(false),
    amount_basis: enumeration(['PER_SHARE', 'AGGREGATE'], true),
    formula: string(false), payment_conditions: strings(),
    payment_timing: enumeration(['UPFRONT', 'CONTINGENT', 'MIXED'], false),
    engagement_reference: reference(['adviser.engagement'])
  }, [{ type: 'MONEY_AMOUNT_OR_FORMULA', amount_field: 'amount', currency_field: 'currency',
    basis_field: 'amount_basis', formula_field: 'formula' }]),
  'adviser.opinion': concept('One expressly disclosed opinion delivery or non-delivery. Missing disclosure is not non-delivery.', {
    opinion_date: string(), relative_time: string(), adviser: string(true), recipient: string(),
    subject: string(true), disclosed_conclusion: string(),
    opinion_form: enumeration(['ORAL', 'WRITTEN', 'ORAL_CONFIRMED_IN_WRITING']),
    written_opinion_date: string(),
    delivery_state: enumeration(['EXPRESSLY_DELIVERED', 'EXPRESSLY_NOT_DELIVERED'], true),
    qualifications: strings(), advice_reference: reference(['adviser.advice'])
  }, [{ type: 'OPINION_DISCLOSURE', delivery_state_field: 'delivery_state',
    date_fields: ['opinion_date', 'relative_time'], delivered_fields: ['recipient', 'opinion_form'] }]),
  'process.disclosed_interest': concept('One source-disclosed conflict or process interest. Preserve the disclosure without inventing a legal classification.', {
    disclosure_date: string(), interested_person: string(true), interest_description: string(true),
    process_relevance: string(true), source_characterisation: string(), conditions: strings(),
    related_event_references: references(EVENT_REFERENCES)
  }),
  'projection.version_count': concept('One count of projection versions expressly stated by the source. Draft references are not counted.', {
    disclosure_date: string(), preparer: string(), version_count: count(true),
    count_basis: string(true), related_event_reference: reference(EVENT_REFERENCES)
  }),
  'process.consideration_calculation': concept('One expressly disclosed price, consideration or premium calculation. Preserve visible inputs and formula without calculating or classifying legal value.', {
    calculation_kind: enumeration(['PRICE', 'CONSIDERATION', 'PREMIUM'], true),
    subject: string(true), inputs: moneyComponents(true), formula: string(true),
    result_amount: decimal(true), result_unit: enumeration(['MONEY', 'PERCENT'], true),
    result_currency: string(), result_basis: enumeration(['PER_SHARE', 'AGGREGATE']),
    conversion_inputs: conversions(), conversion_formula: string(),
    result_origin: enumeration(['SOURCE_REPORTED'], true),
    related_event_references: references(EVENT_REFERENCES)
  }, [{ type: 'COMPLETE_MONEY_COMPONENTS', field: 'inputs' },
    { type: 'CONSISTENT_CALCULATION_UNITS', field: 'inputs',
      conversion_inputs_field: 'conversion_inputs', conversion_formula_field: 'conversion_formula' },
    { type: 'COMPLETE_CALCULATION_RESULT' }]),
  'process.important_event': concept('One residual important process event with a proposed importance reason. It is not labelled unusual.', {
    event_date: string(), relative_time: string(), actors: strings(true), subject: string(true),
    description: string(true), importance_reason: string(true), conditions: strings(),
    related_event_references: references(EVENT_REFERENCES)
  }, [dateOrRelative('event_date')])
};

const PHASE2_PROCESS_PROFILE = deepFreeze({
  ...structuredClone(PROCESS_EXTRACTION_PROFILE),
  version: '2.0.0',
  process_contract_version: PHASE2_PROCESS_CONTRACT_VERSION,
  occurrence_identity_version: PHASE2_OCCURRENCE_IDENTITY_VERSION,
  concepts: { ...structuredClone(PROCESS_EXTRACTION_PROFILE.concepts), ...PHASE2_CONCEPTS }
});

function exactKeys(value, schema) {
  return Object.keys(value).sort().join('\0') === Object.keys(schema).sort().join('\0');
}

function validReference(value, allowedConcepts) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const common = typeof value.concept_id === 'string' && allowedConcepts.includes(value.concept_id);
  if (!common) return false;
  if (value.kind === 'SOURCE_ANCHOR') {
    const quotation = exactKeys(value, { kind: true, concept_id: true, quotation: true })
      && typeof value.quotation === 'string' && value.quotation.length > 0;
    const location = exactKeys(value, { kind: true, concept_id: true, document_id: true,
      source_unit_id: true, evidence_span_id: true })
      && ['document_id', 'source_unit_id', 'evidence_span_id']
        .every(field => typeof value[field] === 'string' && value[field].length > 0);
    return quotation || location;
  }
  return ['CANDIDATE', 'PRIOR_CONTEXT'].includes(value.kind)
    && exactKeys(value, { kind: true, concept_id: true, candidate_id: true, evidence_span_id: true })
    && typeof value.candidate_id === 'string' && value.candidate_id.length > 0
    && typeof value.evidence_span_id === 'string' && value.evidence_span_id.length > 0;
}

function validField(field, value) {
  if (value === null) return field.nullable;
  if (field.type === 'string') return typeof value === 'string' && value.length > 0;
  if (field.type === 'string_array') return Array.isArray(value)
    && value.every(item => typeof item === 'string' && item.length > 0);
  if (field.type === 'enum') return field.values.includes(value);
  if (field.type === 'decimal_string') return typeof value === 'string'
    && /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value);
  if (field.type === 'positive_integer') return Number.isSafeInteger(value) && value > 0;
  if (field.type === 'money_component_array') return Array.isArray(value) && value.every(item =>
    item && typeof item === 'object' && !Array.isArray(item)
    && exactKeys(item, { label: true, input_role: true, amount: true, currency: true,
      amount_basis: true, payment_timing: true })
    && typeof item.label === 'string' && item.label.length > 0
    && ['COMPARISON_PRICE', 'CONSIDERATION_COMPONENT'].includes(item.input_role)
    && (item.amount === null || (typeof item.amount === 'string'
      && /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(item.amount)))
    && (item.currency === null || (typeof item.currency === 'string' && item.currency.length > 0))
    && (item.amount_basis === null || ['PER_SHARE', 'AGGREGATE'].includes(item.amount_basis))
    && (item.payment_timing === null || ['UPFRONT', 'CONTINGENT'].includes(item.payment_timing))
    && (item.input_role !== 'COMPARISON_PRICE' || item.payment_timing === null));
  if (field.type === 'conversion_input_array') return Array.isArray(value) && value.every(item =>
    item && typeof item === 'object' && !Array.isArray(item)
    && exactKeys(item, { label: true, from_unit: true, to_unit: true, factor: true })
    && ['label', 'from_unit', 'to_unit'].every(name =>
      typeof item[name] === 'string' && item[name].length > 0)
    && typeof item.factor === 'string' && /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(item.factor));
  if (field.type === 'reference') return validReference(value, field.reference_concepts);
  if (field.type === 'reference_array') return Array.isArray(value)
    && value.every(item => validReference(item, field.reference_concepts));
  return false;
}

function isPhase2ProcessConcept(conceptId) {
  return Object.hasOwn(PHASE2_CONCEPTS, conceptId);
}

function validatePhase2ProcessValue(conceptId, value) {
  if (!isPhase2ProcessConcept(conceptId)) return validateProcessValue(conceptId, value);
  const schema = PHASE2_CONCEPTS[conceptId].value_schema;
  if (!value || typeof value !== 'object' || Array.isArray(value) || !exactKeys(value, schema)
    || Object.entries(schema).some(([field, definition]) => !validField(definition, value[field]))) {
    throw new Error(`PHASE2_PROCESS_VALUE_INVALID:${conceptId}`);
  }
  if (conceptId === 'adviser.opinion') {
    const deliveryFields = ['opinion_date', 'relative_time', 'recipient', 'disclosed_conclusion',
      'opinion_form', 'written_opinion_date'];
    if (value.delivery_state === 'EXPRESSLY_NOT_DELIVERED'
      && deliveryFields.some(field => value[field] !== null)) {
      throw new Error(`PHASE2_PROCESS_VALUE_INVALID:${conceptId}`);
    }
    if (value.opinion_form === 'ORAL' && value.written_opinion_date !== null) {
      throw new Error(`PHASE2_PROCESS_VALUE_INVALID:${conceptId}`);
    }
  }
  if (conceptId === 'process.consideration_calculation') {
    if (value.result_unit === 'PERCENT'
        && (value.result_currency !== null || value.result_basis !== null)) {
      throw new Error(`PHASE2_PROCESS_VALUE_INVALID:${conceptId}`);
    }
  }
  return structuredClone(value);
}

function isPhase2ProcessValueComplete(conceptId, value) {
  let valid;
  try { valid = validatePhase2ProcessValue(conceptId, value); } catch { return false; }
  if (!isPhase2ProcessConcept(conceptId)) return isProcessValueComplete(conceptId, valid);
  const definition = PHASE2_CONCEPTS[conceptId];
  if (definition.required_value_fields.some(field => valid[field] === null
    || (Array.isArray(valid[field]) && valid[field].length === 0))) return false;
  for (const rule of definition.completeness_rules) {
    if (rule.type === 'DATE_OR_RELATIVE'
      && rule.fields.every(field => valid[field] === null)) return false;
    if (rule.type === 'MONEY_AMOUNT_OR_FORMULA') {
      const amount = valid[rule.amount_field];
      const formula = valid[rule.formula_field];
      if (amount === null && formula === null) return false;
      if (valid[rule.currency_field] === null || valid[rule.basis_field] === null) return false;
    }
    if (rule.type === 'OPINION_DISCLOSURE'
      && valid[rule.delivery_state_field] === 'EXPRESSLY_DELIVERED') {
      if (rule.date_fields.every(field => valid[field] === null)) return false;
      if (rule.delivered_fields.some(field => valid[field] === null)) return false;
      if (['WRITTEN', 'ORAL_CONFIRMED_IN_WRITING'].includes(valid.opinion_form)
        && valid.written_opinion_date === null) return false;
    }
    if (rule.type === 'COMPLETE_MONEY_COMPONENTS'
      && (valid[rule.field].length === 0 || valid[rule.field].some(item =>
        ['amount', 'currency', 'amount_basis'].some(field => item[field] === null)
        || (item.input_role === 'CONSIDERATION_COMPONENT' && item.payment_timing === null)))) return false;
    if (rule.type === 'CONSISTENT_CALCULATION_UNITS') {
      const roles = new Set(valid[rule.field].map(item => item.input_role));
      if (!roles.has('CONSIDERATION_COMPONENT')
        || (valid.calculation_kind === 'PREMIUM' && !roles.has('COMPARISON_PRICE'))) return false;
      const currencies = new Set(valid[rule.field].map(item => item.currency));
      const bases = new Set(valid[rule.field].map(item => item.amount_basis));
      if (currencies.size > 1 || bases.size > 1) return false;
      if (valid.result_unit === 'MONEY'
        && (!currencies.has(valid.result_currency) || !bases.has(valid.result_basis))) return false;
    }
    if (rule.type === 'COMPLETE_CALCULATION_RESULT' && valid.result_unit === 'MONEY'
      && (valid.result_currency === null || valid.result_basis === null)) return false;
  }
  return true;
}

module.exports = {
  PHASE2_OCCURRENCE_IDENTITY_VERSION,
  PHASE2_PROCESS_CONTRACT_VERSION,
  PHASE2_PROCESS_PROFILE,
  isPhase2ProcessConcept,
  isPhase2ProcessValueComplete,
  validatePhase2ProcessValue
};
