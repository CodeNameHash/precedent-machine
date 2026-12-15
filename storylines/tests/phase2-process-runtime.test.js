const test = require('node:test');
const assert = require('node:assert/strict');

const phase1c = require('../lib/storylines/phase1c-process-profile');
const phase2 = require('../lib/storylines/phase2-process-profile');
const clarified = require('../lib/storylines/phase2-clarified-profile');
const runtime = require('../lib/storylines/process-profile-runtime');

const profile2 = phase2.PHASE2_PROCESS_PROFILE;
const contact = { contact_date: null, relative_time: 'after the Board meeting',
  actors: ['Target', 'Party Alpha'], contact_form: 'telephone call', subject: 'transaction',
  conditions: [], related_event_references: [] };

test('runtime recognises the process family but fails closed for unsupported contracts', () => {
  assert.equal(runtime.isProcessProfileFamily({ profile_id: 'storylines-process-extraction' }), true);
  assert.equal(runtime.isProcessProfileFamily({ process_contract_version: 'future/9' }), true);
  assert.equal(runtime.isProcessProfileFamily({ profile_id: 'altered', process_contract_version: null }), true);
  assert.equal(runtime.isSupportedProcessProfile(profile2), true);
  assert.equal(runtime.isSupportedProcessProfile({ process_contract_version: 'future/9' }), false);
  assert.throws(() => runtime.getProcessProfileDefinition({ process_contract_version: 'future/9' }),
    /PROCESS_PROFILE_UNSUPPORTED:future\/9/);
  assert.strictEqual(runtime.getProcessProfileDefinition(profile2), profile2);
  const reordered = structuredClone(profile2);
  reordered.concepts = Object.fromEntries(Object.entries(reordered.concepts).reverse());
  reordered.limits = { ...reordered.limits, max_units: 1 };
  assert.strictEqual(runtime.getProcessProfileDefinition(reordered), profile2);
  for (const mutate of [
    profile => { profile.profile_id = 'wrong'; },
    profile => { profile.version = '1.0.0'; },
    profile => { profile.occurrence_identity_version = '3.0.0'; },
    profile => { profile.mode = 'wrong'; },
    profile => { delete profile.concepts['contact.event']; },
    profile => { profile.concepts.extra = {}; }
  ]) {
    const changed = structuredClone(profile2);
    mutate(changed);
    assert.equal(runtime.isSupportedProcessProfile(changed), false);
    assert.throws(() => runtime.getProcessProfileDefinition(changed), /PROCESS_PROFILE_UNSUPPORTED/);
  }
});

test('checked process references bind one schema field and index to current evidence', () => {
  const evidenceId = `evidence-span:${'a'.repeat(64)}`;
  const otherEvidenceId = `evidence-span:${'b'.repeat(64)}`;
  const value = { meeting_reference: { kind: 'CANDIDATE',
    candidate_id: `candidate:${'c'.repeat(64)}`, concept_id: 'meeting.occurrence',
    evidence_span_id: evidenceId }, attendee_name: 'Jane Doe', attendee_role: null };
  const row = { field: 'meeting_reference', index: 0,
    concept_id: 'meeting.occurrence', evidence_span_id: evidenceId };
  assert.equal(runtime.validateCheckedProcessReferences('meeting.attendance', value,
    [evidenceId], [row]), true);
  for (const rows of [
    [{ ...row, field: 'attendee_name' }],
    [{ ...row, index: 1 }],
    [{ ...row, concept_id: 'bid.proposal' }],
    [{ ...row, evidence_span_id: otherEvidenceId }],
    [row, structuredClone(row)],
    [{ ...row, extra: true }]
  ]) {
    assert.equal(runtime.validateCheckedProcessReferences('meeting.attendance', value,
      [evidenceId], rows), false);
  }
  for (const reference of [
    { ...value.meeting_reference, kind: 'INVENTED' },
    { ...value.meeting_reference, candidate_id: 'not-a-candidate' },
    { ...value.meeting_reference, extra: true }
  ]) {
    assert.equal(runtime.validateCheckedProcessReferences('meeting.attendance', {
      ...value, meeting_reference: reference
    }, [evidenceId], [row]), false);
  }
});

test('runtime selects only the exact clarified 2.2 profile', () => {
  const profile = clarified.CLARIFIED_PROCESS_PROFILE;
  assert.equal(runtime.isSupportedProcessProfile(profile), true);
  assert.strictEqual(runtime.getProcessProfileDefinition(profile), profile);
  const altered = structuredClone(profile);
  altered.concepts['adviser.advice'].semantics += ' changed';
  assert.equal(runtime.isSupportedProcessProfile(altered), false);
  assert.throws(() => runtime.getProcessProfileDefinition(altered), /PROCESS_PROFILE_UNSUPPORTED/);

  const advice = Object.fromEntries(Object.entries(profile.concepts['adviser.advice'].value_schema)
    .map(([field, definition]) => [field, definition.type.endsWith('_array') ? [] : null]));
  Object.assign(advice, { relative_time: 'thereafter', adviser: 'Goldman Sachs',
    recipient: 'Metsera', subject: 'various proposals',
    substance_disclosure: 'ADVICE_REPORTED_ONLY', occurrence_scope: 'RECURRING_ACTIVITY',
    attribution_mode: 'ADVISER_ONLY' });
  assert.deepEqual(runtime.validateProcessValueForProfile(profile, 'adviser.advice', advice), advice);
  assert.equal(runtime.isProcessValueCompleteForProfile(profile, 'adviser.advice', advice), false);
});

test('every Phase 1C operation delegates with its existing result and errors', () => {
  const profile1 = phase1c.PROCESS_EXTRACTION_PROFILE;
  const value = { meeting_date: '2025-09-21', meeting_label: 'Board meeting' };
  const candidate = { concept_id: 'meeting.occurrence', value };
  assert.deepEqual(runtime.validateProcessValueForProfile(profile1, candidate.concept_id, value),
    phase1c.validateProcessValue(candidate.concept_id, value));
  assert.equal(runtime.isProcessValueCompleteForProfile(profile1, candidate.concept_id, value),
    phase1c.isProcessValueComplete(candidate.concept_id, value));
  assert.deepEqual(runtime.processOccurrenceDiscriminatorForProfile(profile1, candidate),
    phase1c.processOccurrenceDiscriminator(candidate));
  assert.deepEqual(runtime.processOccurrenceProjectionForProfile(profile1, candidate),
    phase1c.processOccurrenceProjection(candidate));
  assert.deepEqual(runtime.validateProcessValueForProfile(profile1, 'unknown', {}),
    phase1c.validateProcessValue('unknown', {}));
});

test('Phase 2 validates known concepts and keeps operational IDs out of occurrence identity', () => {
  assert.equal(runtime.isKnownProcessConceptForProfile(profile2, 'contact.event'), true);
  assert.deepEqual(runtime.validateProcessValueForProfile(profile2, 'contact.event', contact), contact);
  assert.equal(runtime.isProcessValueCompleteForProfile(profile2, 'contact.event', contact), true);
  const first = runtime.processOccurrenceDiscriminatorForProfile(profile2, {
    concept_id: 'contact.event', candidate_id: 'first', model_run_id: 'run:first', value: contact
  });
  const second = runtime.processOccurrenceDiscriminatorForProfile(profile2, {
    concept_id: 'contact.event', candidate_id: 'second', model_run_id: 'run:second', value: contact
  });
  assert.deepEqual(first, second);
  assert.doesNotMatch(JSON.stringify(first), /first|second|model_run_id|candidate_id/);
  assert.deepEqual(runtime.processOccurrenceProjectionForProfile(profile2, {
    concept_id: 'contact.event', value: contact
  }), { relevant_actors: { actors: ['Target', 'Party Alpha'] },
    event_anchor: 'after the Board meeting' });
});

test('Phase 2 identity changes only for occurrence anchors and canonicalises actor order', () => {
  const advice = { advice_date: null, relative_time: 'after the meeting', adviser: 'Goldman Sachs',
    recipient: 'Board', subject: 'consideration', disclosed_substance: 'reviewed value',
    meeting_reference: null };
  const discriminator = value => runtime.processOccurrenceDiscriminatorForProfile(profile2,
    { concept_id: 'adviser.advice', value });
  assert.deepEqual(discriminator(advice), discriminator({ ...advice,
    disclosed_substance: 'reviewed value and timing' }));
  assert.notDeepEqual(discriminator(advice), discriminator({ ...advice, adviser: 'Guggenheim' }));
  assert.notDeepEqual(discriminator(advice), discriminator({ ...advice, subject: 'timing' }));

  const first = runtime.processOccurrenceDiscriminatorForProfile(profile2, {
    concept_id: 'contact.event', value: contact
  });
  const second = runtime.processOccurrenceDiscriminatorForProfile(profile2, {
    concept_id: 'contact.event', value: { ...contact, actors: [...contact.actors].reverse(),
      contact_form: 'in-person meeting' }
  });
  assert.deepEqual(first, second);
});

test('Phase 2 calculations and opinions exclude revised answers from occurrence identity', () => {
  const calculation = { calculation_kind: 'PRICE', subject: 'consideration value', inputs: [],
    formula: 'reported formula', result_amount: '50', result_unit: 'PERCENT',
    result_currency: null, result_basis: null, conversion_inputs: [], conversion_formula: null,
    result_origin: 'SOURCE_REPORTED', related_event_references: [] };
  const identity = value => runtime.processOccurrenceDiscriminatorForProfile(profile2,
    { concept_id: 'process.consideration_calculation', value });
  assert.deepEqual(identity(calculation), identity({ ...calculation, result_amount: '51',
    formula: 'corrected reported formula' }));
});

test('Phase 2 fee identity distinguishes payment events but survives amount correction', () => {
  const fee = { adviser: 'Adviser', client: 'Target', amount: '10000000', currency: 'USD',
    amount_basis: 'AGGREGATE', formula: null, payment_conditions: ['upon closing'],
    payment_timing: 'CONTINGENT', engagement_reference: null };
  const identity = value => runtime.processOccurrenceDiscriminatorForProfile(profile2,
    { concept_id: 'adviser.fee', value });
  assert.deepEqual(identity(fee), identity({ ...fee, amount: '11000000' }));
  assert.notDeepEqual(identity(fee), identity({ ...fee, payment_timing: 'UPFRONT',
    payment_conditions: ['upon signing'] }));
  assert.deepEqual(identity(fee), identity({ ...fee,
    payment_conditions: [...fee.payment_conditions].reverse() }));
});

test('Phase 2 inherited concepts retain projections and bid identity uses stable anchors', () => {
  const bid = { bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-09-21',
    consideration: '$70 per share', proposal_label: null };
  const candidate = { concept_id: 'bid.proposal', value: bid };
  assert.deepEqual(runtime.processOccurrenceDiscriminatorForProfile(profile2, candidate),
    { bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-09-21' });
  assert.deepEqual(runtime.processOccurrenceDiscriminatorForProfile(profile2, {
    ...candidate, value: { ...bid, consideration: '$71 per share' }
  }), runtime.processOccurrenceDiscriminatorForProfile(profile2, candidate));
  assert.deepEqual(runtime.processOccurrenceProjectionForProfile(profile2, candidate),
    phase1c.processOccurrenceProjection(candidate));
  assert.deepEqual(runtime.processOccurrenceProjectionForProfile(profile2, candidate).relevant_actors,
    { bidder: 'Pfizer', target: 'Metsera' });
});

test('Phase 2 resolves only one exact current-source target and reports ambiguity and self links', () => {
  const quote = 'Target opened the data room.';
  const target = { concept_id: 'process.material_event', quotation: quote,
    value: { event_date: '2025-06-04', relative_time: null, actors: ['Target'],
      subject: 'data room', description: quote, conditions: [], related_event_references: [] } };
  const owner = { concept_id: 'contact.event', quotation: 'Target called Party Alpha.',
    value: { ...contact, related_event_references: [{ kind: 'SOURCE_ANCHOR',
      concept_id: 'process.material_event', quotation: quote }] } };
  const args = { profile: profile2, proposals: [target, owner],
    unit: { document_id: 'document:1', source_unit_id: 'unit:1' }, contextPacket: { candidates: [] },
    verifyQuotation: () => ({ verification_state: 'EXACT_UNIQUE_MATCH',
      evidence_span_id: 'evidence:target' }) };
  const resolved = runtime.resolveProcessValuesForProfile(args);
  assert.deepEqual(resolved.values[1].related_event_references, [{ kind: 'SOURCE_ANCHOR',
    concept_id: 'process.material_event', document_id: 'document:1', source_unit_id: 'unit:1',
    evidence_span_id: 'evidence:target' }]);
  assert.deepEqual(resolved.unresolved_owner_indexes, []);

  const ambiguous = runtime.resolveProcessValuesForProfile({ ...args,
    proposals: [target, structuredClone(target), owner] });
  assert.deepEqual(ambiguous.unresolved_owner_indexes, [2]);
  assert.match(ambiguous.generated_unresolved_references[0].reference_text, /AMBIGUOUS_REFERENCE/);

  const self = structuredClone(owner);
  self.value.related_event_references[0].concept_id = 'contact.event';
  self.value.related_event_references[0].quotation = self.quotation;
  const selfResult = runtime.resolveProcessValuesForProfile({ ...args, proposals: [self] });
  assert.deepEqual(selfResult.unresolved_owner_indexes, [0]);
  const indistinguishable = runtime.resolveProcessValuesForProfile({ ...args,
    proposals: [self, { ...structuredClone(self), value: { ...contact, related_event_references: [] } }] });
  assert.deepEqual(indistinguishable.unresolved_owner_indexes, [0]);
  assert.match(indistinguishable.generated_unresolved_references[0].reference_text, /AMBIGUOUS_REFERENCE/);
});

test('Phase 2 event projection does not depend on model JSON field order', () => {
  const value = { ...contact, contact_date: '2025-06-01', relative_time: 'later that day' };
  const reversed = Object.fromEntries(Object.entries(value).reverse());
  const projection = runtime.processOccurrenceProjectionForProfile(profile2, {
    concept_id: 'contact.event', value
  });
  assert.equal(projection.event_anchor, '2025-06-01');
  assert.deepEqual(runtime.processOccurrenceProjectionForProfile(profile2, {
    concept_id: 'contact.event', value: reversed
  }), projection);
});

test('Phase 2 prior references require exact supplied evidence and clarification is append-only', () => {
  const prior = { candidate_id: 'candidate:event', concept_id: 'process.material_event',
    evidence: { verification_state: 'EXACT_UNIQUE_MATCH', evidence_span_id: 'evidence:event' } };
  const reference = { kind: 'PRIOR_CONTEXT', concept_id: prior.concept_id,
    candidate_id: prior.candidate_id, evidence_span_id: 'evidence:event' };
  const owner = { concept_id: 'contact.event', quotation: 'A contact occurred.',
    value: { ...contact, related_event_references: [reference] } };
  const result = runtime.resolveProcessValuesForProfile({ profile: profile2, proposals: [owner],
    unit: { document_id: 'document:1', source_unit_id: 'unit:1' },
    contextPacket: { candidates: [prior] }, verifyQuotation: () => assert.fail() });
  assert.equal(result.values[0].related_event_references[0].kind, 'CANDIDATE');

  const revised = runtime.validateProcessClarificationForProfile(profile2, 'contact.event',
    contact, { ...contact, related_event_references: [reference] }, [{ candidate_id: prior.candidate_id,
      concept_id: prior.concept_id, evidence_span_id: 'evidence:event' }]);
  assert.equal(revised.related_event_references[0].kind, 'CANDIDATE');
  assert.throws(() => runtime.validateProcessClarificationForProfile(profile2, 'contact.event',
    revised, contact, []), /PROCESS_CLARIFICATION_REFERENCE_CHANGE_REFUSED/);
  assert.throws(() => runtime.validateProcessClarificationForProfile(profile2, 'contact.event',
    contact, { ...contact, related_event_references: [{ ...reference, candidate_id: 'future' }] }, []),
  /PROCESS_CLARIFICATION_REFERENCE_INVALID/);
  assert.throws(() => runtime.validateProcessClarificationForProfile(profile2, 'contact.event',
    contact, { ...contact, related_event_references: [reference] }, [
      { candidate_id: prior.candidate_id, concept_id: prior.concept_id,
        evidence_span_id: 'evidence:event' },
      { candidate_id: prior.candidate_id, concept_id: prior.concept_id,
        evidence_span_id: 'evidence:event' }
    ]), /PROCESS_CLARIFICATION_REFERENCE_INVALID/);
});

test('Phase 2 inherited singular references resolve without weakening their Phase 1C concept', () => {
  const prior = { candidate_id: 'candidate:meeting', concept_id: 'meeting.occurrence',
    evidence: { verification_state: 'EXACT_UNIQUE_MATCH', evidence_span_id: 'evidence:meeting' } };
  const owner = { concept_id: 'meeting.attendance', quotation: 'The Board and management attended.',
    value: { meeting_reference: { kind: 'PRIOR_CONTEXT', concept_id: 'meeting.occurrence',
      candidate_id: prior.candidate_id, evidence_span_id: 'evidence:meeting' },
    attendee_name: 'management', attendee_role: null } };
  const resolved = runtime.resolveProcessValuesForProfile({ profile: profile2, proposals: [owner],
    unit: { document_id: 'document:1', source_unit_id: 'unit:2' },
    contextPacket: { candidates: [prior] }, verifyQuotation: () => assert.fail() });
  assert.equal(resolved.values[0].meeting_reference.kind, 'CANDIDATE');
  const ambiguous = runtime.resolveProcessValuesForProfile({ profile: profile2, proposals: [owner],
    unit: { document_id: 'document:1', source_unit_id: 'unit:2' },
    contextPacket: { candidates: [prior, structuredClone(prior)] },
    verifyQuotation: () => assert.fail() });
  assert.deepEqual(ambiguous.unresolved_owner_indexes, [0]);
  const evidenceAlias = structuredClone(prior);
  evidenceAlias.candidate_id = 'candidate:meeting-alias';
  const aliasResult = runtime.resolveProcessValuesForProfile({ profile: profile2, proposals: [owner],
    unit: { document_id: 'document:1', source_unit_id: 'unit:2' },
    contextPacket: { candidates: [prior, evidenceAlias] }, verifyQuotation: () => assert.fail() });
  assert.deepEqual(aliasResult.unresolved_owner_indexes, [0]);
});

test('Phase 2 preserves inherited missing-reference work for scalar and array fields', () => {
  const attendance = { concept_id: 'meeting.attendance', quotation: 'Management attended.',
    value: { meeting_reference: null, attendee_name: 'management', attendee_role: null } };
  const collective = { concept_id: 'bid.collective_offer_label', quotation: 'the proposals',
    value: { label: 'the proposals', member_bid_references: [] } };
  const result = runtime.resolveProcessValuesForProfile({ profile: profile2,
    proposals: [attendance, collective], unit: { document_id: 'document:1', source_unit_id: 'unit:2' },
    contextPacket: { candidates: [] }, verifyQuotation: () => assert.fail() });
  assert.deepEqual(result.unresolved_owner_indexes, [0, 1]);
  assert.equal(result.generated_unresolved_references.length, 2);
  assert.ok(result.generated_unresolved_references.every(row =>
    row.reference_text.includes('MISSING_REFERENCE')));
});
