const test = require('node:test');
const assert = require('node:assert/strict');

const phase1c = require('../lib/storylines/phase1c-process-profile');
const frozenPhase1C = JSON.stringify(phase1c.PROCESS_EXTRACTION_PROFILE);
const {
  PHASE2_OCCURRENCE_IDENTITY_VERSION,
  PHASE2_PROCESS_CONTRACT_VERSION,
  PHASE2_PROCESS_PROFILE,
  isPhase2ProcessConcept,
  isPhase2ProcessValueComplete,
  validatePhase2ProcessValue
} = require('../lib/storylines/phase2-process-profile');

const eventReference = { kind: 'CANDIDATE', concept_id: 'process.material_event',
  candidate_id: 'candidate:event', evidence_span_id: 'evidence:event' };
const meetingReference = { kind: 'PRIOR_CONTEXT', concept_id: 'meeting.occurrence',
  candidate_id: 'candidate:meeting', evidence_span_id: 'evidence:meeting' };
const engagementReference = { kind: 'SOURCE_ANCHOR', concept_id: 'adviser.engagement',
  quotation: 'Target retained Adviser as its financial adviser.' };

const metseraBofaSource = {
  source_unit_id: 'source-unit:e377f329101c650256fcc0c698373641d48d443286e33c42dbb782770f74e606',
  document_id: '3d7aa015e33327d27d15f8d0c2c2d25d96f28b6e7cd83f4c270f82a35dc96b0b',
  start_byte: 186330,
  end_byte: 186899,
  text_sha256: '27a2131da4d1b866a1b32e1403387b96ba3eba0eaa2e724e790b5d7216935a0b',
  text: 'Additionally on September 21, 2025, the engagement letter with BofA Securities, Inc. (“BofA Securities”) was executed, which provided that BofA Securities would be entitled to receive a fee of $10 million upon the closing of the Merger in addition to reimbursement of out-of-pocket expenses and indemnification for any liabilities incurred in connection with its engagement. BofA Securities was not engaged to, and did not, render an opinion on fairness, from a financial point of view, of the Merger Consideration to be paid to the holders of Metsera common stock.'
};
const metseraGoldmanSource = {
  source_unit_id: 'source-unit:b0b6a0cc9fa59ae13ad78728dd07f0fc3c6756cfb9d399a30a0f922938a1cd5a',
  document_id: '3d7aa015e33327d27d15f8d0c2c2d25d96f28b6e7cd83f4c270f82a35dc96b0b',
  start_byte: 193582,
  end_byte: 195045,
  text_sha256: '60fa9e24967112b505c26694c7cd2ceed9cc7db679e03a05ab42c0a452d5106b',
  text: 'Each of Goldman Sachs and Guggenheim Securities then reviewed with the Board their financial analyses of the consideration in the September 21 Pfizer Proposal, which we refer to in this proxy statement as the “Merger Consideration”. Thereafter, Goldman Sachs rendered an oral opinion, confirmed by delivery of a written opinion dated September 21, 2025, to the Board to the effect that, as of the date of such opinion and based upon and subject to the factors and assumptions set forth therein, the Merger Consideration to be paid to the holders (other than Pfizer and its affiliates) of Metsera common stock pursuant to the Pfizer merger agreement was fair from a financial point of view to such holders of Metsera common stock, and Guggenheim Securities rendered an oral opinion, confirmed by delivery of a written opinion dated September 21, 2025, to the Board to the effect that, as of that date and based on and subject to the matters considered, the procedures followed, the assumptions made and various limitations of and qualifications to the review undertaken, the Merger Consideration was fair, from a financial point of view, to the holders of Metsera common stock (other than Pfizer and its affiliates). For a detailed discussion of Goldman Sachs’ opinion and Guggenheim Securities’ opinion, please see the sections of this proxy statement entitled “—Opinion of Goldman Sachs” and “—Opinion of Guggenheim Securities”, respectively.'
};

const validValues = {
  'contact.event': { contact_date: '2025-06-01', relative_time: 'later that day',
    actors: ['Target', 'Party Alpha'], contact_form: 'telephone call', subject: 'possible transaction',
    conditions: [], related_event_references: [] },
  'negotiation.event': { negotiation_date: '2025-06-02', relative_time: null,
    actors: ['Party Alpha', 'Target'], position_owner: 'Party Alpha', subject: 'price',
    disclosed_position: 'would consider increasing its price if diligence was completed',
    conditions: ['completion of diligence'], related_event_references: [eventReference] },
  'process.deal_jump': { jump_date: '2025-06-02', relative_time: 'later that evening',
    actor: 'Party Alpha', from_subject: 'Transaction A', to_subject: 'Transaction B',
    disclosed_reason: null, conditions: [], related_event_references: [eventReference] },
  'governance.decision': { decision_date: '2025-06-03', relative_time: null,
    decision_body: 'Transaction Committee', decision_action: 'directed management to continue negotiations',
    subject: 'Party Alpha proposal', conditions: [], related_event_references: [eventReference] },
  'process.signing': { signing_date: '2025-06-10', relative_time: 'after the meeting',
    parties: ['Target', 'Party Alpha'], agreement_name: 'Merger Agreement', conditions: [],
    related_event_references: [eventReference] },
  'process.material_event': { event_date: '2025-06-04', relative_time: null,
    actors: ['Target'], subject: 'data room access', description: 'Target opened the data room.',
    conditions: ['confidentiality agreement'], related_event_references: [] },
  'adviser.engagement': { engagement_date: '2025-05-01', adviser: 'Adviser', client: 'Target',
    disclosed_role: 'financial adviser', conditions: [], related_event_reference: null },
  'adviser.advice': { advice_date: '2025-06-03', relative_time: null, adviser: 'Adviser',
    recipient: 'Board', subject: 'financial terms', disclosed_substance: 'reviewed financial considerations',
    meeting_reference: meetingReference },
  'adviser.fee': { adviser: 'Adviser', client: 'Target', amount: '25000000', currency: 'USD',
    amount_basis: 'AGGREGATE', formula: null, payment_conditions: ['payable upon closing'],
    payment_timing: 'CONTINGENT', engagement_reference: engagementReference },
  'adviser.opinion': { opinion_date: null, relative_time: null, adviser: 'Adviser', recipient: null,
    subject: 'merger consideration', disclosed_conclusion: null, opinion_form: null,
    written_opinion_date: null, delivery_state: 'EXPRESSLY_NOT_DELIVERED',
    qualifications: ['as of the stated date'], advice_reference: null },
  'process.disclosed_interest': { disclosure_date: '2025-06-03', interested_person: 'Executive A',
    interest_description: 'would receive a disclosed retention payment',
    process_relevance: 'payment depended on transaction completion', source_characterisation: null,
    conditions: ['transaction completion'], related_event_references: [eventReference] },
  'projection.version_count': { disclosure_date: '2025-06-03', preparer: 'Management',
    version_count: 3, count_basis: 'the source expressly states that three versions were prepared',
    related_event_reference: null },
  'process.consideration_calculation': { calculation_kind: 'PREMIUM',
    subject: 'premium to unaffected share price',
    inputs: [
      { label: 'transaction consideration', input_role: 'CONSIDERATION_COMPONENT',
        amount: '48', currency: 'USD',
        amount_basis: 'PER_SHARE', payment_timing: 'UPFRONT' },
      { label: 'unaffected share price', input_role: 'COMPARISON_PRICE', amount: '32', currency: 'USD',
        amount_basis: 'PER_SHARE', payment_timing: null }
    ], formula: '((transaction consideration - unaffected share price) / unaffected share price) × 100',
    result_amount: '50', result_unit: 'PERCENT', result_currency: null, result_basis: null,
    conversion_inputs: [], conversion_formula: null, result_origin: 'SOURCE_REPORTED',
    related_event_references: [eventReference] },
  'process.important_event': { event_date: '2025-06-05', relative_time: null, actors: ['Target'],
    subject: 'process scope', description: 'Target expanded the process.',
    importance_reason: 'The event changed which parties could participate.', conditions: [],
    related_event_references: [eventReference] }
};

test('Phase 2 composes the frozen Phase 1C profile under new explicit versions', () => {
  assert.equal(JSON.stringify(phase1c.PROCESS_EXTRACTION_PROFILE), frozenPhase1C);
  assert.equal(PHASE2_PROCESS_PROFILE.version, '2.0.0');
  assert.equal(PHASE2_PROCESS_PROFILE.process_contract_version, PHASE2_PROCESS_CONTRACT_VERSION);
  assert.equal(PHASE2_PROCESS_PROFILE.occurrence_identity_version,
    PHASE2_OCCURRENCE_IDENTITY_VERSION);
  assert.equal(PHASE2_PROCESS_CONTRACT_VERSION, 'storylines-process-extraction/2.0.0');
  assert.equal(PHASE2_OCCURRENCE_IDENTITY_VERSION, '4.0.0');
  assert.deepEqual(PHASE2_PROCESS_PROFILE.concepts['bid.proposal'],
    phase1c.PROCESS_EXTRACTION_PROFILE.concepts['bid.proposal']);
  assert.equal(Object.isFrozen(PHASE2_PROCESS_PROFILE), true);
  assert.equal(Object.isFrozen(phase1c.PROCESS_EXTRACTION_PROFILE), true);
});

test('all remaining fact groups have one schema used by profile and runtime validation', () => {
  assert.deepEqual(Object.keys(validValues).sort(), Object.keys(PHASE2_PROCESS_PROFILE.concepts)
    .filter(isPhase2ProcessConcept).sort());
  for (const [conceptId, value] of Object.entries(validValues)) {
    assert.deepEqual(validatePhase2ProcessValue(conceptId, value), value);
    assert.equal(isPhase2ProcessValueComplete(conceptId, value), true);
    const definition = PHASE2_PROCESS_PROFILE.concepts[conceptId];
    assert.ok(definition.semantics.length > 0);
    assert.deepEqual(definition.required_value_fields,
      Object.entries(definition.value_schema).filter(([, field]) => field.required_for_completeness)
        .map(([field]) => field));
  }
});

test('nullable unknowns remain proposed but incomplete and malformed shapes fail closed', () => {
  const contact = structuredClone(validValues['contact.event']);
  contact.contact_date = null;
  contact.relative_time = null;
  assert.deepEqual(validatePhase2ProcessValue('contact.event', contact), contact);
  assert.equal(isPhase2ProcessValueComplete('contact.event', contact), false);
  contact.relative_time = 'after the Board meeting';
  assert.equal(isPhase2ProcessValueComplete('contact.event', contact), true);

  for (const mutate of [
    value => { delete value.subject; },
    value => { value.unusual = true; },
    value => { value.actors = ['Target', '']; },
    value => { value.related_event_references = [JSON.stringify(eventReference)]; },
    value => { value.related_event_references = [{ ...eventReference, extra: true }]; },
    value => { value.related_event_references = [{ ...eventReference, concept_id: 'adviser.fee' }]; }
  ]) {
    const changed = structuredClone(validValues['contact.event']);
    mutate(changed);
    assert.throws(() => validatePhase2ProcessValue('contact.event', changed),
      /PHASE2_PROCESS_VALUE_INVALID/);
  }
});

test('each timed event accepts exact or relative timing but not an unstated time', () => {
  for (const [conceptId, definition] of Object.entries(PHASE2_PROCESS_PROFILE.concepts)) {
    const rule = definition.completeness_rules?.find(item => item.type === 'DATE_OR_RELATIVE');
    if (!rule) continue;
    const withoutTiming = structuredClone(validValues[conceptId]);
    for (const field of rule.fields) withoutTiming[field] = null;
    assert.equal(isPhase2ProcessValueComplete(conceptId, withoutTiming), false, conceptId);
    withoutTiming[rule.fields[1]] = 'after the Board meeting';
    assert.equal(isPhase2ProcessValueComplete(conceptId, withoutTiming), true, conceptId);
  }
});

test('fees retain decimal strings, currency, basis, formula and payment conditions separately', () => {
  const fee = validValues['adviser.fee'];
  for (const invalidAmount of [25000000, '$25000000', '25,000,000', '01.0', '-1']) {
    assert.throws(() => validatePhase2ProcessValue('adviser.fee', { ...fee, amount: invalidAmount }),
      /PHASE2_PROCESS_VALUE_INVALID/);
  }
  const formulaFee = { ...fee, amount: null, currency: 'USD', amount_basis: 'AGGREGATE',
    formula: '1.0% of aggregate consideration' };
  assert.equal(isPhase2ProcessValueComplete('adviser.fee', formulaFee), true);
  assert.equal(isPhase2ProcessValueComplete('adviser.fee', { ...fee, amount: null, formula: null }), false);
  assert.equal(isPhase2ProcessValueComplete('adviser.fee', { ...fee, currency: null }), false);
  assert.equal(isPhase2ProcessValueComplete('adviser.fee', {
    ...fee, amount: null, currency: null, amount_basis: 'AGGREGATE', formula: '1% of value'
  }), false);
  assert.throws(() => validatePhase2ProcessValue('adviser.fee', {
    ...fee, amount_basis: 'FORMULA'
  }), /PHASE2_PROCESS_VALUE_INVALID/);
});

test('engagement and fee do not create an opinion and express non-delivery stays distinct from missing disclosure', () => {
  assert.equal(isPhase2ProcessValueComplete('adviser.engagement', validValues['adviser.engagement']), true);
  assert.equal(isPhase2ProcessValueComplete('adviser.fee', validValues['adviser.fee']), true);
  assert.equal(Object.hasOwn(validValues['adviser.engagement'], 'delivery_state'), false);
  assert.equal(Object.hasOwn(validValues['adviser.fee'], 'delivery_state'), false);
  const unknown = { ...validValues['adviser.opinion'], delivery_state: null };
  assert.deepEqual(validatePhase2ProcessValue('adviser.opinion', unknown), unknown);
  assert.equal(isPhase2ProcessValueComplete('adviser.opinion', unknown), false);
  assert.throws(() => validatePhase2ProcessValue('adviser.opinion', {
    ...validValues['adviser.opinion'], delivery_state: 'INFERRED_NOT_FOUND'
  }), /PHASE2_PROCESS_VALUE_INVALID/);
  for (const field of ['opinion_date', 'relative_time', 'recipient', 'disclosed_conclusion',
    'opinion_form', 'written_opinion_date']) {
    const invalid = structuredClone(validValues['adviser.opinion']);
    invalid[field] = field.includes('date') ? '2025-06-10' : field === 'opinion_form' ? 'ORAL' : 'invented';
    assert.throws(() => validatePhase2ProcessValue('adviser.opinion', invalid),
      /PHASE2_PROCESS_VALUE_INVALID/, field);
  }
});

test('opinion form and written date combinations fail closed', () => {
  const delivered = { ...validValues['adviser.opinion'], opinion_date: '2025-06-10',
    recipient: 'Board', disclosed_conclusion: 'fair from a financial point of view',
    delivery_state: 'EXPRESSLY_DELIVERED' };
  assert.throws(() => validatePhase2ProcessValue('adviser.opinion', {
    ...delivered, opinion_form: 'ORAL', written_opinion_date: '2025-06-10'
  }), /PHASE2_PROCESS_VALUE_INVALID/);
  const incompleteWritten = { ...delivered, opinion_form: 'WRITTEN', written_opinion_date: null };
  assert.deepEqual(validatePhase2ProcessValue('adviser.opinion', incompleteWritten), incompleteWritten);
  assert.equal(isPhase2ProcessValueComplete('adviser.opinion', incompleteWritten), false);
  assert.equal(isPhase2ProcessValueComplete('adviser.opinion', {
    ...delivered, opinion_form: 'ORAL_CONFIRMED_IN_WRITING', written_opinion_date: null
  }), false);
});

test('calculation fact requires each visible monetary input and preserves timing and basis', () => {
  const calculation = validValues['process.consideration_calculation'];
  assert.equal(isPhase2ProcessValueComplete('process.consideration_calculation', calculation), true);
  for (const field of ['amount', 'currency', 'amount_basis', 'payment_timing']) {
    const incomplete = structuredClone(calculation);
    incomplete.inputs[0][field] = null;
    assert.deepEqual(validatePhase2ProcessValue('process.consideration_calculation', incomplete), incomplete);
    assert.equal(isPhase2ProcessValueComplete('process.consideration_calculation', incomplete), false, field);
  }
  assert.equal(isPhase2ProcessValueComplete('process.consideration_calculation', {
    ...calculation, inputs: []
  }), false);
  assert.throws(() => validatePhase2ProcessValue('process.consideration_calculation', {
    ...calculation, inputs: [{ ...calculation.inputs[0], amount: 48 }]
  }), /PHASE2_PROCESS_VALUE_INVALID/);
  const unknownMoneyResult = { ...calculation, result_unit: 'MONEY', result_currency: null,
    result_basis: null };
  assert.deepEqual(validatePhase2ProcessValue('process.consideration_calculation', unknownMoneyResult),
    unknownMoneyResult);
  assert.equal(isPhase2ProcessValueComplete('process.consideration_calculation', unknownMoneyResult), false);
  const mismatched = structuredClone(calculation);
  mismatched.inputs[1].currency = 'EUR';
  assert.equal(isPhase2ProcessValueComplete('process.consideration_calculation', mismatched), false);
  mismatched.conversion_inputs = [{ label: 'EUR to USD disclosed exchange rate', from_unit: 'EUR',
    to_unit: 'USD', factor: '1.1' }];
  mismatched.conversion_formula = 'EUR amount × 1.1';
  assert.equal(isPhase2ProcessValueComplete('process.consideration_calculation', mismatched), false);
  mismatched.conversion_inputs = [{ label: 'unrelated rate', from_unit: 'GBP',
    to_unit: 'JPY', factor: '0' }];
  mismatched.conversion_formula = 'GBP amount × 0';
  assert.equal(isPhase2ProcessValueComplete('process.consideration_calculation', mismatched), false);
  const mismatchedBasis = structuredClone(calculation);
  mismatchedBasis.inputs[1].amount_basis = 'AGGREGATE';
  assert.equal(isPhase2ProcessValueComplete('process.consideration_calculation', mismatchedBasis), false);
  const moneyResult = { ...calculation, calculation_kind: 'PRICE', result_unit: 'MONEY',
    result_currency: 'EUR', result_basis: 'AGGREGATE' };
  assert.equal(isPhase2ProcessValueComplete('process.consideration_calculation', moneyResult), false);
  assert.throws(() => validatePhase2ProcessValue('process.consideration_calculation', {
    ...calculation, inputs: [{ ...calculation.inputs[1], payment_timing: 'UPFRONT' },
      calculation.inputs[0]]
  }), /PHASE2_PROCESS_VALUE_INVALID/);
  assert.throws(() => validatePhase2ProcessValue('process.consideration_calculation', {
    ...calculation, result_origin: 'VERIFIED_CALCULATION'
  }), /PHASE2_PROCESS_VALUE_INVALID/);
  for (const conceptId of ['adviser.fee']) {
    for (const field of ['amount_basis', 'payment_timing']) {
      assert.throws(() => validatePhase2ProcessValue(conceptId, {
        ...validValues[conceptId], [field]: 'OTHER'
      }), /PHASE2_PROCESS_VALUE_INVALID/);
    }
  }
});

test('calculation completeness requires inputs for the stated calculation kind', () => {
  const premium = validValues['process.consideration_calculation'];
  for (const role of ['COMPARISON_PRICE', 'CONSIDERATION_COMPONENT']) {
    const missingRole = { ...premium, inputs: premium.inputs.filter(item => item.input_role !== role) };
    assert.deepEqual(validatePhase2ProcessValue('process.consideration_calculation', missingRole), missingRole);
    assert.equal(isPhase2ProcessValueComplete('process.consideration_calculation', missingRole), false);
  }
  for (const calculation_kind of ['PRICE', 'CONSIDERATION']) {
    const comparisonOnly = { ...premium, calculation_kind,
      inputs: premium.inputs.filter(item => item.input_role === 'COMPARISON_PRICE'),
      result_unit: 'MONEY', result_amount: '32', result_currency: 'USD', result_basis: 'PER_SHARE' };
    assert.equal(isPhase2ProcessValueComplete('process.consideration_calculation', comparisonOnly), false);
  }
});

test('calculation nested field schemas are included in the model-facing profile', () => {
  const schema = PHASE2_PROCESS_PROFILE.concepts['process.consideration_calculation'].value_schema;
  assert.deepEqual(Object.keys(schema.inputs.item_schema).sort(),
    ['label', 'input_role', 'amount', 'currency', 'amount_basis', 'payment_timing'].sort());
  assert.deepEqual(schema.inputs.item_schema.input_role.values,
    ['COMPARISON_PRICE', 'CONSIDERATION_COMPONENT']);
  assert.equal(schema.inputs.item_schema.amount.type, 'decimal_string');
  assert.deepEqual(Object.keys(schema.conversion_inputs.item_schema).sort(),
    ['label', 'from_unit', 'to_unit', 'factor'].sort());
  const value = structuredClone(validValues['process.consideration_calculation']);
  value.inputs[0].extra_field = 'not in the schema';
  assert.throws(() => validatePhase2ProcessValue('process.consideration_calculation', value),
    /PHASE2_PROCESS_VALUE_INVALID/);
});

test('exact Metsera passage leaves engagement role incomplete but supports fee and non-rendering', () => {
  assert.equal(metseraBofaSource.text_sha256,
    require('node:crypto').createHash('sha256').update(metseraBofaSource.text).digest('hex'));
  assert.equal(Buffer.byteLength(metseraBofaSource.text),
    metseraBofaSource.end_byte - metseraBofaSource.start_byte);
  const engagement = { engagement_date: '2025-09-21', adviser: 'BofA Securities',
    client: 'Metsera', disclosed_role: null, conditions: [],
    related_event_reference: null };
  const fee = { adviser: 'BofA Securities', client: 'Metsera', amount: '10000000', currency: 'USD',
    amount_basis: 'AGGREGATE', formula: null, payment_conditions: ['upon the closing of the Merger'],
    payment_timing: 'CONTINGENT', engagement_reference: null };
  const nonRendering = { opinion_date: null, relative_time: null, adviser: 'BofA Securities',
    recipient: null, subject: 'fairness of the Merger Consideration to Metsera stockholders',
    disclosed_conclusion: null, opinion_form: null, written_opinion_date: null,
    delivery_state: 'EXPRESSLY_NOT_DELIVERED', qualifications: [], advice_reference: null };
  assert.deepEqual(validatePhase2ProcessValue('adviser.engagement', engagement), engagement);
  assert.equal(isPhase2ProcessValueComplete('adviser.engagement', engagement), false);
  for (const [conceptId, value] of [['adviser.fee', fee], ['adviser.opinion', nonRendering]]) {
    assert.deepEqual(validatePhase2ProcessValue(conceptId, value), value);
    assert.equal(isPhase2ProcessValueComplete(conceptId, value), true);
  }
  assert.match(metseraBofaSource.text, /fee of \$10 million upon the closing of the Merger/);
  assert.match(metseraBofaSource.text, /was not engaged to, and did not, render an opinion/);
});

test('exact Metsera passage preserves Goldman oral opinion, written confirmation, conclusion and qualification', () => {
  assert.equal(metseraGoldmanSource.text_sha256,
    require('node:crypto').createHash('sha256').update(metseraGoldmanSource.text).digest('hex'));
  assert.equal(Buffer.byteLength(metseraGoldmanSource.text),
    metseraGoldmanSource.end_byte - metseraGoldmanSource.start_byte);
  const opinion = { opinion_date: '2025-09-21', relative_time: 'Thereafter',
    adviser: 'Goldman Sachs', recipient: 'Metsera Board', subject: 'Merger Consideration',
    disclosed_conclusion: 'fair from a financial point of view to holders of Metsera common stock other than Pfizer and its affiliates',
    opinion_form: 'ORAL_CONFIRMED_IN_WRITING', written_opinion_date: '2025-09-21',
    delivery_state: 'EXPRESSLY_DELIVERED',
    qualifications: ['based upon and subject to the factors and assumptions set forth therein'],
    advice_reference: null };
  assert.deepEqual(validatePhase2ProcessValue('adviser.opinion', opinion), opinion);
  assert.equal(isPhase2ProcessValueComplete('adviser.opinion', opinion), true);
  assert.equal(isPhase2ProcessValueComplete('adviser.opinion', {
    ...opinion, written_opinion_date: null
  }), false);
  assert.match(metseraGoldmanSource.text, /oral opinion, confirmed by delivery of a written opinion/);
  assert.match(metseraGoldmanSource.text, /based upon and subject to the factors and assumptions/);
});

test('projection counts are positive integers and residual events cannot claim unusualness', () => {
  const projection = validValues['projection.version_count'];
  for (const invalid of [0, -1, 3.0.toString(), 2.5]) {
    assert.throws(() => validatePhase2ProcessValue('projection.version_count', {
      ...projection, version_count: invalid
    }), /PHASE2_PROCESS_VALUE_INVALID/);
  }
  assert.throws(() => validatePhase2ProcessValue('process.important_event', {
    ...validValues['process.important_event'], unusual: true
  }), /PHASE2_PROCESS_VALUE_INVALID/);
});
