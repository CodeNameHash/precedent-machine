const test = require('node:test');
const assert = require('node:assert/strict');
const { createOccurrenceId, createPhase1AAnalysis,
  createMemoryPhase1AStore } = require('../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const {
  PROCESS_EXTRACTION_PROFILE,
  PROCESS_OCCURRENCE_IDENTITY_VERSION,
  validateProcessClarification,
  validateProcessValue
} = require('../lib/storylines/phase1c-process-profile');
const { createOrderedSectionFixture, createOrderedSectionSourceCore } = require('./helpers/phase1c-ordered-section-fixture');
const excerpts = require('./fixtures/metsera-phase1c-process-excerpts.json');

function sourceAnchor(conceptId, quotation) {
  return { kind: 'SOURCE_ANCHOR', concept_id: conceptId, quotation };
}

async function runProcess(complete, key = 'phase1c-process-test') {
  const fixture = createOrderedSectionFixture();
  const profile = structuredClone(PROCESS_EXTRACTION_PROFILE);
  const provider = createModelProvider({ provider: 'offline-test', model: key,
    parameters: { live_call: false }, complete,
    usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }) });
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture),
    provider, store: createMemoryPhase1AStore(), extractionProfile: profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: profile.profile_id,
    idempotency_key: key, ordered_section: fixture.orderedSection });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  return { analysis, fixture, provider, result,
    snapshot: analysis.store.getSnapshot(result.analysis_snapshot_id) };
}

test('process profile keeps legacy bid fields and validates typed nullable process values', () => {
  assert.deepEqual(PROCESS_EXTRACTION_PROFILE.concepts['bid.proposal'].required_value_fields,
    ['bidder', 'target', 'proposal_date', 'consideration']);
  assert.equal(PROCESS_EXTRACTION_PROFILE.occurrence_identity_version,
    PROCESS_OCCURRENCE_IDENTITY_VERSION);
  assert.deepEqual(validateProcessValue('meeting.occurrence', {
    meeting_date: '2025-06-03', meeting_label: null
  }), { meeting_date: '2025-06-03', meeting_label: null });
  assert.throws(() => validateProcessValue('meeting.attendance', {
    meeting_reference: '{"candidate_id":"not-typed"}', attendee_name: 'Metsera management',
    attendee_role: null
  }), /PROCESS_VALUE_INVALID/);
  for (const concept of Object.values(PROCESS_EXTRACTION_PROFILE.concepts)) {
    assert.equal(typeof concept.semantics, 'string');
    assert.ok(concept.semantics.length > 0);
    for (const [field, schema] of Object.entries(concept.value_schema)) {
      assert.equal(schema.required_for_completeness, concept.required_value_fields.includes(field));
      assert.equal(schema.required, field !== 'proposal_label');
      if (schema.type === 'reference') assert.equal(schema.nullable, true);
      if (schema.type === 'enum') assert.ok(Array.isArray(schema.values) && schema.values.length > 0);
    }
  }
  assert.equal(validateProcessValue('bid.change', { change_date: null, prior_bid_reference: null,
    revised_bid_reference: null, change_type: null, description: null }).change_type, null);
  assert.throws(() => validateProcessValue('process.unknown_example', []), /PROCESS_VALUE_INVALID/);
});

test('exact Metsera excerpts support distinct attendance and exclusivity lifecycle shapes', () => {
  const attendance = excerpts.excerpts.find(row => row.example_labels.includes('explicit_meeting_attendance'));
  const entered = excerpts.excerpts.find(row => row.example_labels.includes('party_2_exclusivity_entered'));
  const terminated = excerpts.excerpts.find(row => row.example_labels.includes('party_2_exclusivity_termination'));
  assert.match(attendance.text, /members of Metsera management were present/);
  assert.match(entered.text, /entered into an exclusivity agreement/);
  assert.match(terminated.text, /agreement should be terminated, which occurred/);
  assert.deepEqual(validateProcessValue('exclusivity.entered', {
    entered_date: '2025-08-17', parties: ['Metsera', 'Party 2'], related_bid_reference: null,
    scheduled_end_at: '2025-09-08T09:00:00-04:00'
  }), {
    entered_date: '2025-08-17', parties: ['Metsera', 'Party 2'], related_bid_reference: null,
    scheduled_end_at: '2025-09-08T09:00:00-04:00'
  });
  assert.deepEqual(validateProcessValue('exclusivity.termination', {
    termination_date: '2025-09-03', parties: ['Metsera', 'Party 2'], agreement_reference: null,
    prior_scheduled_end_at: '2025-09-08T09:00:00-04:00', actual_end_at: '2025-09-03'
  }).actual_end_at, '2025-09-03');
});

test('each exclusivity stage has its own typed value shape', () => {
  const stages = {
    'exclusivity.request': { request_date: '2025-08-15', requester: 'Party 2', counterparty: 'Metsera',
      related_bid_reference: null, scheduled_end_at: '2025-09-15T09:00:00-04:00' },
    'exclusivity.conditional_authorisation': { authorisation_date: '2025-08-16', decision_maker: 'The Board',
      authorised_counterparty: 'Party 2', related_bid_reference: null,
      scheduled_end_at: '2025-09-08T09:00:00-04:00', conditions: ['alignment on CVR milestones'] },
    'exclusivity.entered': { entered_date: '2025-08-17', parties: ['Metsera', 'Party 2'],
      related_bid_reference: null, scheduled_end_at: '2025-09-08T09:00:00-04:00' },
    'exclusivity.proposed_term_change': { proposal_date: '2025-08-17', proposer: 'Party 2',
      agreement_reference: null, change_type: 'SHORTEN',
      proposed_scheduled_end_at: '2025-09-08T09:00:00-04:00' },
    'exclusivity.extension': { extension_date: '2025-09-01', parties: ['Metsera', 'Party 2'],
      agreement_reference: null, prior_scheduled_end_at: '2025-09-08T09:00:00-04:00',
      scheduled_end_at: '2025-09-15T09:00:00-04:00' },
    'exclusivity.termination': { termination_date: '2025-09-03', parties: ['Metsera', 'Party 2'],
      agreement_reference: null, prior_scheduled_end_at: '2025-09-08T09:00:00-04:00',
      actual_end_at: '2025-09-03' }
  };
  for (const [conceptId, value] of Object.entries(stages)) {
    assert.deepEqual(validateProcessValue(conceptId, value), value);
  }
  assert.throws(() => validateProcessValue('exclusivity.proposed_term_change', {
    ...stages['exclusivity.proposed_term_change'], change_type: 'EXTENSION_ALREADY_AGREED'
  }), /PROCESS_VALUE_INVALID/);
});

test('same quotation can produce one meeting and distinct attendees without inferred attendance', async () => {
  const run = await runProcess(async request => {
    if (request.purpose === 'section-reconciliation') {
      return { resolved_reference_ids: [], clarifications: [], links: [] };
    }
    if (request.sequence_index !== 0) {
      return { candidates: [], unresolved_references: [],
        proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    }
    const quotation = request.source_unit.text;
    return { candidates: [
      { concept_id: 'meeting.occurrence', value: { meeting_date: '2025-06-03', meeting_label: null },
        quotation, field_evidence: {
          meeting_date: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
          meeting_label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }
        } },
      ...['Metsera management', 'The Board'].map(attendee_name => ({
        concept_id: 'meeting.attendance', value: {
          meeting_reference: sourceAnchor('meeting.occurrence', quotation), attendee_name, attendee_role: null
        }, quotation, field_evidence: {
          meeting_reference: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
          attendee_name: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
          attendee_role: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }
        }
      }))
    ], unresolved_references: [],
    proposed_coverage: { state: 'COMPLETE', concept_ids: ['meeting.occurrence', 'meeting.attendance'] } };
  }, 'phase1c-attendance');
  assert.equal(run.result.status, 'ready');
  assert.equal(run.snapshot.occurrence_identity_version, PROCESS_OCCURRENCE_IDENTITY_VERSION);
  const attendance = run.snapshot.candidates.filter(row => row.concept_id === 'meeting.attendance');
  assert.equal(attendance.length, 2);
  assert.equal(new Set(attendance.map(row => row.evidence.evidence_span_id)).size, 1);
  assert.equal(new Set(run.snapshot.occurrences.map(row => row.occurrence_id)).size, 3);
  assert.equal(attendance.some(row => row.value.attendee_name === 'Pfizer'), false);
  assert.ok(attendance.every(row => row.value.meeting_reference.kind === 'SOURCE_ANCHOR'));
});

test('candidate order and model identity do not define process occurrence identity', async () => {
  async function output(request, reversed) {
    if (request.purpose === 'section-reconciliation') {
      return { resolved_reference_ids: [], clarifications: [], links: [] };
    }
    if (request.sequence_index !== 0) return { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    const quotation = request.source_unit.text;
    const rows = ['Metsera management', 'The Board'].map(attendee_name => ({
      concept_id: 'meeting.attendance', value: {
        meeting_reference: sourceAnchor('meeting.occurrence', quotation), attendee_name, attendee_role: null
      }, quotation, field_evidence: Object.fromEntries(['meeting_reference', 'attendee_name', 'attendee_role']
        .map(field => [field, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }]))
    }));
    rows.push({ concept_id: 'meeting.occurrence', value: { meeting_date: '2025-06-03', meeting_label: null },
      quotation, field_evidence: Object.fromEntries(['meeting_date', 'meeting_label']
        .map(field => [field, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) });
    return { candidates: reversed ? rows.reverse() : rows, unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: ['meeting.occurrence', 'meeting.attendance'] } };
  }
  const first = await runProcess(request => output(request, false), 'phase1c-order-a');
  const second = await runProcess(request => output(request, true), 'phase1c-order-b');
  assert.deepEqual(first.snapshot.occurrences.map(row => row.occurrence_id).sort(),
    second.snapshot.occurrences.map(row => row.occurrence_id).sort());
});

test('process identity preserves bid v2 and ignores non-identity answer edits', () => {
  const evidence = { verification_state: 'EXACT_UNIQUE_MATCH', evidence_span_id: 'evidence:one' };
  const bid = { concept_id: 'bid.proposal', document_id: 'doc', source_unit_id: 'unit', evidence,
    value: { bidder: 'Party 2', target: 'Metsera', proposal_date: '2025-08-15', consideration: '$95.00' } };
  assert.equal(createOccurrenceId(bid, '3.0.0'), createOccurrenceId(bid, '2.0.0'));
  const attendance = { concept_id: 'meeting.attendance', document_id: 'doc', source_unit_id: 'unit', evidence,
    value: { meeting_reference: { kind: 'SOURCE_ANCHOR', concept_id: 'meeting.occurrence',
      evidence_span_id: 'evidence:meeting' }, attendee_name: 'Metsera management', attendee_role: null } };
  assert.equal(createOccurrenceId(attendance, '3.0.0'), createOccurrenceId({ ...attendance,
    candidate_id: 'candidate:different-model', value: { ...attendance.value, attendee_role: 'management' }
  }, '3.0.0'));
  assert.notEqual(createOccurrenceId(attendance, '3.0.0'), createOccurrenceId({ ...attendance,
    value: { ...attendance.value, attendee_name: 'The Board' }
  }, '3.0.0'));
  const priorAttendance = { ...attendance, value: { ...attendance.value, meeting_reference: {
    kind: 'CANDIDATE', candidate_id: 'candidate:first-model', concept_id: 'meeting.occurrence',
    evidence_span_id: 'evidence:meeting'
  } } };
  assert.equal(createOccurrenceId(priorAttendance, '3.0.0'), createOccurrenceId({ ...priorAttendance,
    value: { ...priorAttendance.value, meeting_reference: {
      ...priorAttendance.value.meeting_reference, candidate_id: 'candidate:second-model'
    } }
  }, '3.0.0'));
  assert.notEqual(createOccurrenceId(priorAttendance, '3.0.0'), createOccurrenceId({ ...priorAttendance,
    value: { ...priorAttendance.value, meeting_reference: {
      ...priorAttendance.value.meeting_reference, evidence_span_id: 'evidence:other-meeting'
    } }
  }, '3.0.0'));
  for (const candidate of [
    { concept_id: 'bid.change', value: { change_date: '2025-08-16',
      prior_bid_reference: { kind: 'CANDIDATE', candidate_id: 'candidate:prior',
        concept_id: 'bid.proposal', evidence_span_id: 'evidence:prior-bid' },
      revised_bid_reference: { kind: 'CANDIDATE', candidate_id: 'candidate:revised',
        concept_id: 'bid.proposal', evidence_span_id: 'evidence:revised-bid' },
      change_type: 'INCREASE', description: null } },
    { concept_id: 'exclusivity.proposed_term_change', value: { proposal_date: '2025-08-17',
      proposer: 'Party 2', agreement_reference: { kind: 'CANDIDATE', candidate_id: 'candidate:agreement',
        concept_id: 'exclusivity.entered', evidence_span_id: 'evidence:agreement-one' },
      change_type: 'SHORTEN', proposed_scheduled_end_at: '2025-09-08' } }
  ]) {
    const base = { ...candidate, document_id: 'doc', source_unit_id: 'unit', evidence };
    const referenceField = candidate.concept_id === 'bid.change' ? 'prior_bid_reference' : 'agreement_reference';
    assert.equal(createOccurrenceId(base, '3.0.0'), createOccurrenceId({ ...base, value: { ...base.value,
      [referenceField]: { ...base.value[referenceField], candidate_id: 'candidate:replacement-id' }
    } }, '3.0.0'));
    assert.notEqual(createOccurrenceId(base, '3.0.0'), createOccurrenceId({ ...base, value: { ...base.value,
      [referenceField]: { ...base.value[referenceField], evidence_span_id: 'evidence:different-target' }
    } }, '3.0.0'));
  }
  const collective = { concept_id: 'bid.collective_offer_label', document_id: 'doc', source_unit_id: 'unit',
    evidence, value: { label: 'August 11 Proposals', member_bid_references: [] } };
  assert.equal(createOccurrenceId(collective, '3.0.0'), createOccurrenceId({ ...collective, value: {
    ...collective.value, member_bid_references: [{ kind: 'CANDIDATE', candidate_id: 'candidate:new',
      concept_id: 'bid.proposal', evidence_span_id: 'evidence:bid' }]
  } }, '3.0.0'));
  const unverified = { ...attendance, candidate_id: 'candidate:first',
    evidence: { verification_state: 'NO_MATCH', evidence_span_id: null, quotation: 'claimed quote' } };
  assert.equal(createOccurrenceId(unverified, '3.0.0'), createOccurrenceId({ ...unverified,
    candidate_id: 'candidate:second'
  }, '3.0.0'));
});

test('ambiguous same-unit anchors remain unresolved instead of creating a reference', async () => {
  const run = await runProcess(async request => {
    if (request.purpose === 'section-reconciliation') {
      return { resolved_reference_ids: [], clarifications: [], links: [] };
    }
    if (request.sequence_index !== 0) return { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    const quotation = request.source_unit.text;
    const evidence = fields => Object.fromEntries(fields.map(field => [field,
      { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }]));
    return { candidates: [
      { concept_id: 'meeting.occurrence', value: { meeting_date: '2025-06-03', meeting_label: 'First' },
        quotation, field_evidence: evidence(['meeting_date', 'meeting_label']) },
      { concept_id: 'meeting.occurrence', value: { meeting_date: '2025-06-03', meeting_label: 'Second' },
        quotation, field_evidence: evidence(['meeting_date', 'meeting_label']) },
      { concept_id: 'meeting.attendance', value: {
        meeting_reference: sourceAnchor('meeting.occurrence', quotation),
        attendee_name: 'Metsera management', attendee_role: null
      }, quotation, field_evidence: evidence(['meeting_reference', 'attendee_name', 'attendee_role']) }
    ], unresolved_references: [], proposed_coverage: { state: 'COMPLETE',
      concept_ids: ['meeting.occurrence', 'meeting.attendance'] } };
  }, 'phase1c-ambiguous');
  const attendance = run.snapshot.candidates.find(row => row.concept_id === 'meeting.attendance');
  assert.equal(attendance.value.meeting_reference, null);
  assert.equal(run.snapshot.unresolved_references.length, 1);
  assert.equal(run.snapshot.unresolved_references[0].state, 'UNRESOLVED');
});

test('earlier proposal references require the exact candidate and evidence supplied in context', async () => {
  const run = await runProcess(async request => {
    if (request.purpose === 'section-reconciliation') {
      return { resolved_reference_ids: [], clarifications: [], links: [] };
    }
    if (request.sequence_index === 0) return { candidates: [{
      concept_id: 'bid.proposal', value: { bidder: 'Party 2', target: 'Metsera',
        proposal_date: '2025-08-15', consideration: 'up to $95.00', proposal_label: 'August 15 Party 2 Proposal' },
      quotation: request.source_unit.text,
      field_evidence: Object.fromEntries(['bidder', 'target', 'proposal_date', 'consideration', 'proposal_label']
        .map(field => [field, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }]))
    }], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: ['bid.proposal'] } };
    if (request.sequence_index === 1) {
      const prior = request.section_context.candidates.find(row => row.concept_id === 'bid.proposal');
      return { candidates: [{ concept_id: 'bid.change', value: {
        change_date: '2025-08-16',
        prior_bid_reference: { kind: 'PRIOR_CONTEXT', candidate_id: prior.candidate_id,
          concept_id: prior.concept_id, evidence_span_id: prior.evidence_span_id },
        revised_bid_reference: null, change_type: 'SAME_CONSIDERATION', description: null
      }, quotation: request.source_unit.text, field_evidence: {
        change_date: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
        prior_bid_reference: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [prior.evidence_span_id] },
        revised_bid_reference: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
        change_type: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
        description: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }
      } }], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: ['bid.change'] } };
    }
    return { candidates: [], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  }, 'phase1c-prior-reference');
  const change = run.snapshot.candidates.find(row => row.concept_id === 'bid.change');
  assert.equal(change.value.prior_bid_reference.kind, 'CANDIDATE');
  assert.equal(change.value.prior_bid_reference.candidate_id,
    run.snapshot.candidates.find(row => row.concept_id === 'bid.proposal').candidate_id);
  assert.deepEqual(change.supporting_evidence_span_ids,
    [change.value.prior_bid_reference.evidence_span_id]);
});

test('a collective offer label retains current and earlier offer anchors with all prior support', async () => {
  const run = await runProcess(async request => {
    if (request.purpose === 'section-reconciliation') {
      return { resolved_reference_ids: [], clarifications: [], links: [] };
    }
    const current = fields => Object.fromEntries(fields.map(field => [field,
      { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }]));
    if (request.sequence_index === 0) return { candidates: [{ concept_id: 'bid.proposal',
      value: { bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-08-11',
        consideration: 'up to $39.00', proposal_label: 'August 11 Pfizer Proposal' },
      quotation: request.source_unit.text,
      field_evidence: current(['bidder', 'target', 'proposal_date', 'consideration', 'proposal_label']) }],
    unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: ['bid.proposal'] } };
    if (request.sequence_index === 1) {
      const earlier = request.section_context.candidates.find(row => row.concept_id === 'bid.proposal');
      const quotation = request.source_unit.text;
      return { candidates: [
        { concept_id: 'bid.proposal', value: { bidder: 'Party 2', target: 'Metsera',
          proposal_date: '2025-08-11', consideration: 'up to $90.00',
          proposal_label: 'August 11 Party 2 Proposal' }, quotation,
        field_evidence: current(['bidder', 'target', 'proposal_date', 'consideration', 'proposal_label']) },
        { concept_id: 'bid.collective_offer_label', value: { label: 'August 11 Proposals',
          member_bid_references: [
            { kind: 'PRIOR_CONTEXT', candidate_id: earlier.candidate_id, concept_id: earlier.concept_id,
              evidence_span_id: earlier.evidence_span_id },
            sourceAnchor('bid.proposal', quotation)
          ] }, quotation, field_evidence: {
          label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
          member_bid_references: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [earlier.evidence_span_id] }
        } }
      ], unresolved_references: [], proposed_coverage: { state: 'COMPLETE',
        concept_ids: ['bid.proposal', 'bid.collective_offer_label'] } };
    }
    return { candidates: [], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  }, 'phase1c-collective-label');
  const collective = run.snapshot.candidates.find(row => row.concept_id === 'bid.collective_offer_label');
  assert.deepEqual(new Set(collective.value.member_bid_references.map(reference => reference.kind)),
    new Set(['CANDIDATE', 'SOURCE_ANCHOR']));
  assert.equal(collective.supporting_evidence_span_ids.length, 1);
  assert.equal(collective.value.label, 'August 11 Proposals');
});

test('a future or unavailable candidate reference is nullable and remains unresolved', async () => {
  const run = await runProcess(async request => {
    if (request.purpose === 'section-reconciliation') {
      return { resolved_reference_ids: [], clarifications: [], links: [] };
    }
    if (request.sequence_index !== 0) return { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    return { candidates: [{ concept_id: 'bid.change', value: {
      change_date: '2025-08-16', prior_bid_reference: { kind: 'PRIOR_CONTEXT',
        candidate_id: 'candidate:not-supplied', concept_id: 'bid.proposal', evidence_span_id: 'evidence:not-supplied' },
      revised_bid_reference: null, change_type: 'OTHER', description: null
    }, quotation: request.source_unit.text,
    field_evidence: Object.fromEntries(['change_date', 'prior_bid_reference', 'revised_bid_reference', 'change_type', 'description']
      .map(field => [field, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) }],
    unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: ['bid.change'] } };
  }, 'phase1c-unavailable-reference');
  const change = run.snapshot.candidates.find(row => row.concept_id === 'bid.change');
  assert.equal(change.value.prior_bid_reference, null);
  assert.equal(run.snapshot.unresolved_references.length, 1);
  assert.equal(run.snapshot.reference_resolution.state, 'UNRESOLVED');
});

test('all unavailable collective members stay incomplete and bind unresolved work to their owner', async () => {
  const run = await runProcess(async request => {
    if (request.purpose === 'section-reconciliation') {
      return { resolved_reference_ids: [], clarifications: [], links: [] };
    }
    if (request.sequence_index !== 0) return { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    const missing = index => ({ kind: 'PRIOR_CONTEXT', candidate_id: `candidate:missing-${index}`,
      concept_id: 'bid.proposal', evidence_span_id: `evidence:missing-${index}` });
    return { candidates: [{ concept_id: 'bid.collective_offer_label', value: {
      label: 'August 11 Proposals', member_bid_references: [missing(1), missing(2)]
    }, quotation: request.source_unit.text, field_evidence: {
      label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
      member_bid_references: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }
    } }], unresolved_references: [], proposed_coverage: { state: 'PARTIAL',
      concept_ids: ['bid.collective_offer_label'] } };
  }, 'phase1c-all-unavailable-collective');
  const collective = run.snapshot.candidates[0];
  assert.deepEqual(collective.value.member_bid_references, []);
  assert.equal(collective.disposition, 'review_queue');
  assert.equal(run.snapshot.unresolved_references.length, 2);
  assert.equal(new Set(run.snapshot.unresolved_references.map(reference =>
    reference.unresolved_reference_id)).size, 2);
  assert.ok(run.snapshot.unresolved_references.every(reference =>
    reference.related_candidate_id === collective.candidate_id));
});

test('a collective label with one unavailable specified member remains in review', async () => {
  const run = await runProcess(async request => {
    if (request.purpose === 'section-reconciliation') {
      return { resolved_reference_ids: [], clarifications: [], links: [] };
    }
    if (request.sequence_index !== 0) return { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    const quotation = request.source_unit.text;
    const current = fields => Object.fromEntries(fields.map(field => [field,
      { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }]));
    return { candidates: [
      { concept_id: 'bid.proposal', value: { bidder: 'Party 2', target: 'Metsera',
        proposal_date: '2025-08-11', consideration: '$90.00' }, quotation,
      field_evidence: current(['bidder', 'target', 'proposal_date', 'consideration']) },
      { concept_id: 'bid.collective_offer_label', value: { label: 'August 11 Proposals',
        member_bid_references: [sourceAnchor('bid.proposal', quotation), { kind: 'PRIOR_CONTEXT',
          candidate_id: 'candidate:missing', concept_id: 'bid.proposal', evidence_span_id: 'evidence:missing' }] },
      quotation, field_evidence: current(['label', 'member_bid_references']) }
    ], unresolved_references: [], proposed_coverage: { state: 'PARTIAL',
      concept_ids: ['bid.proposal', 'bid.collective_offer_label'] } };
  }, 'phase1c-partial-collective');
  const collective = run.snapshot.candidates.find(row => row.concept_id === 'bid.collective_offer_label');
  assert.equal(collective.value.member_bid_references.length, 1);
  assert.equal(collective.disposition, 'review_queue');
  assert.equal(collective.disposition_reason, 'PROCESS_REFERENCE_UNRESOLVED');
  assert.ok(run.snapshot.unresolved_references.some(reference =>
    reference.related_candidate_id === collective.candidate_id && reference.state === 'UNRESOLVED'));
});

test('a same-unit reference to the wrong concept is not accepted as a meeting link', async () => {
  const run = await runProcess(async request => {
    if (request.purpose === 'section-reconciliation') {
      return { resolved_reference_ids: [], clarifications: [], links: [] };
    }
    if (request.sequence_index !== 0) return { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    const quotation = request.source_unit.text;
    const current = fields => Object.fromEntries(fields.map(field => [field,
      { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }]));
    return { candidates: [
      { concept_id: 'bid.proposal', value: { bidder: 'Party 2', target: 'Metsera',
        proposal_date: '2025-08-11', consideration: '$90.00' }, quotation,
      field_evidence: current(['bidder', 'target', 'proposal_date', 'consideration']) },
      { concept_id: 'meeting.attendance', value: { meeting_reference: sourceAnchor('bid.proposal', quotation),
        attendee_name: 'Metsera management', attendee_role: null }, quotation,
      field_evidence: current(['meeting_reference', 'attendee_name', 'attendee_role']) }
    ], unresolved_references: [], proposed_coverage: { state: 'PARTIAL',
      concept_ids: ['bid.proposal', 'meeting.attendance'] } };
  }, 'phase1c-wrong-reference-concept');
  const attendance = run.snapshot.candidates.find(row => row.concept_id === 'meeting.attendance');
  assert.equal(attendance.value.meeting_reference, null);
  assert.equal(attendance.disposition, 'review_queue');
  assert.equal(run.snapshot.unresolved_references[0].related_candidate_id, attendance.candidate_id);
});

test('null unknowns and empty collective membership stay visible in review with owner-bound references', async () => {
  const run = await runProcess(async request => {
    if (request.purpose === 'section-reconciliation') {
      return { resolved_reference_ids: [], clarifications: [], links: [] };
    }
    if (request.sequence_index !== 0) return { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    const quotation = request.source_unit.text;
    const current = fields => Object.fromEntries(fields.map(field => [field,
      { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }]));
    return { candidates: [
      { concept_id: 'meeting.occurrence', value: { meeting_date: null, meeting_label: null }, quotation,
        field_evidence: current(['meeting_date', 'meeting_label']) },
      { concept_id: 'bid.collective_offer_label', value: { label: 'August 11 Proposals',
        member_bid_references: [] }, quotation,
      field_evidence: current(['label', 'member_bid_references']) }
    ], unresolved_references: [], proposed_coverage: { state: 'PARTIAL',
      concept_ids: ['meeting.occurrence', 'bid.collective_offer_label'] } };
  }, 'phase1c-null-and-empty');
  const meeting = run.snapshot.candidates.find(row => row.concept_id === 'meeting.occurrence');
  const collective = run.snapshot.candidates.find(row => row.concept_id === 'bid.collective_offer_label');
  assert.equal(meeting.value.meeting_date, null);
  assert.equal(meeting.disposition, 'review_queue');
  assert.equal(collective.disposition, 'review_queue');
  assert.equal(run.snapshot.unresolved_references.length, 1);
  assert.equal(run.snapshot.unresolved_references[0].related_candidate_id, collective.candidate_id);
});

test('open-world candidates sharing a quote stay distinct and declare provisional identity stability', async () => {
  const run = await runProcess(async request => {
    if (request.purpose === 'section-reconciliation') {
      return { resolved_reference_ids: [], clarifications: [], links: [] };
    }
    if (request.sequence_index !== 0) return { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    const quotation = request.source_unit.text;
    return { candidates: [
      { concept_id: 'process.unknown_example', value: { disclosed_value: 'first' }, quotation,
        field_evidence: { disclosed_value: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } } },
      { concept_id: 'process.unknown_example', value: { disclosed_value: 'second' }, quotation,
        field_evidence: { disclosed_value: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } } }
    ], unresolved_references: [], proposed_coverage: { state: 'PARTIAL',
      concept_ids: ['process.unknown_example'] } };
  }, 'phase1c-open-world-identity');
  const occurrences = run.snapshot.occurrences.filter(row => row.concept_id === 'process.unknown_example');
  assert.equal(new Set(occurrences.map(row => row.occurrence_id)).size, 2);
  assert.ok(occurrences.every(row => row.identity_stability === 'UNQUALIFIED_OPEN_WORLD'));
});

test('process concepts keep scheduled and actual exclusivity ends separate', async () => {
  const run = await runProcess(async request => {
    if (request.purpose === 'section-reconciliation') {
      return { resolved_reference_ids: [], clarifications: [], links: [] };
    }
    if (request.sequence_index !== 0) return { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    const quotation = request.source_unit.text;
    const current = fields => Object.fromEntries(fields.map(field => [field,
      { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }]));
    return { candidates: [
      { concept_id: 'exclusivity.entered', value: { entered_date: '2025-08-17',
        parties: ['Metsera', 'Party 2'], related_bid_reference: null,
        scheduled_end_at: '2025-09-08T09:00:00-04:00' }, quotation,
      field_evidence: current(['entered_date', 'parties', 'related_bid_reference', 'scheduled_end_at']) },
      { concept_id: 'exclusivity.termination', value: { termination_date: '2025-09-03',
        parties: ['Metsera', 'Party 2'], agreement_reference: null,
        prior_scheduled_end_at: '2025-09-08T09:00:00-04:00', actual_end_at: '2025-09-03' }, quotation,
      field_evidence: current(['termination_date', 'parties', 'agreement_reference',
        'prior_scheduled_end_at', 'actual_end_at']) },
      { concept_id: 'entity.alias', value: { entity_name: 'Paul, Weiss, Rifkind, Wharton & Garrison LLP',
        alias: 'Paul, Weiss' }, quotation, field_evidence: current(['entity_name', 'alias']) }
    ], unresolved_references: [], proposed_coverage: { state: 'COMPLETE',
      concept_ids: ['exclusivity.entered', 'exclusivity.termination', 'entity.alias'] } };
  }, 'phase1c-exclusivity-lifecycle');
  const entered = run.snapshot.candidates.find(row => row.concept_id === 'exclusivity.entered');
  const termination = run.snapshot.candidates.find(row => row.concept_id === 'exclusivity.termination');
  assert.equal(entered.value.scheduled_end_at, '2025-09-08T09:00:00-04:00');
  assert.equal(Object.hasOwn(entered.value, 'actual_end_at'), false);
  assert.equal(termination.value.actual_end_at, '2025-09-03');
  assert.equal(termination.value.prior_scheduled_end_at, entered.value.scheduled_end_at);
  assert.equal(run.snapshot.candidates.some(row => JSON.stringify(row.value).includes('Pfizer')
    && row.concept_id === 'entity.alias'), false);
});

test('reconciliation may add a bounded verified reference without changing occurrence identity', async () => {
  let reconciliationOutput;
  const run = await runProcess(async request => {
    if (request.purpose === 'section-reconciliation') {
      const change = request.evidence_index.find(row => row.concept_id === 'bid.change');
      const bid = request.evidence_index.find(row => row.concept_id === 'bid.proposal');
      const reference = request.work_items[0];
      reconciliationOutput = { resolved_reference_ids: [reference.unresolved_reference_id], clarifications: [{
        unresolved_reference_id: reference.unresolved_reference_id,
        candidate_id: change.candidate_id,
        revised_value: { change_date: '2025-08-16', prior_bid_reference: {
          kind: 'PRIOR_CONTEXT', candidate_id: bid.candidate_id, concept_id: bid.concept_id,
          evidence_span_id: bid.evidence_span_id
        }, revised_bid_reference: null, change_type: 'OTHER', description: null },
        field_evidence: {
          change_date: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
          prior_bid_reference: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [bid.evidence_span_id] },
          revised_bid_reference: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
          change_type: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
          description: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }
        }
      }], links: [] };
      return reconciliationOutput;
    }
    if (request.sequence_index !== 0) return { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    const quotation = request.source_unit.text;
    const current = fields => Object.fromEntries(fields.map(field => [field,
      { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }]));
    return { candidates: [
      { concept_id: 'bid.proposal', value: { bidder: 'Party 2', target: 'Metsera',
        proposal_date: '2025-08-15', consideration: '$95.00' }, quotation,
      field_evidence: current(['bidder', 'target', 'proposal_date', 'consideration']) },
      { concept_id: 'bid.change', value: { change_date: '2025-08-16', prior_bid_reference: null,
        revised_bid_reference: null, change_type: 'OTHER', description: null }, quotation,
      field_evidence: current(['change_date', 'prior_bid_reference', 'revised_bid_reference',
        'change_type', 'description']) }
    ], unresolved_references: [{ reference_text: 'prior bid', quotation: 'initial approach' }],
    proposed_coverage: { state: 'COMPLETE', concept_ids: ['bid.proposal', 'bid.change'] } };
  }, 'phase1c-clarification-reference');
  assert.equal(run.result.status, 'ready');
  assert.equal(run.snapshot.clarification_queue.length, 1);
  const clarification = run.snapshot.revisions.find(row => row.prior_revision_id);
  const prior = run.snapshot.revisions.find(row => row.revision_id === clarification.prior_revision_id);
  assert.equal(clarification.occurrence_id, prior.occurrence_id);
  assert.equal(clarification.proposed_value.prior_bid_reference.kind, 'CANDIDATE');
  assert.ok(clarification.evidence_span_ids.includes(
    clarification.proposed_value.prior_bid_reference.evidence_span_id));
  assert.equal(clarification.review_state, 'PROPOSED');
  assert.equal(reconciliationOutput.clarifications[0].revised_value.prior_bid_reference.kind, 'PRIOR_CONTEXT');
});

test('clarification refuses a valid target reference with false current-evidence provenance', async () => {
  const run = await runProcess(async request => {
    if (request.purpose === 'section-reconciliation') {
      const change = request.evidence_index.find(row => row.concept_id === 'bid.change');
      const bid = request.evidence_index.find(row => row.concept_id === 'bid.proposal');
      const unrelated = request.evidence_index.find(row => row.concept_id === 'meeting.occurrence');
      const reference = request.work_items[0];
      return { resolved_reference_ids: [reference.unresolved_reference_id], clarifications: [{
        unresolved_reference_id: reference.unresolved_reference_id, candidate_id: change.candidate_id,
        revised_value: { change_date: '2025-08-16', prior_bid_reference: {
          kind: 'PRIOR_CONTEXT', candidate_id: bid.candidate_id, concept_id: bid.concept_id,
          evidence_span_id: bid.evidence_span_id
        }, revised_bid_reference: null, change_type: 'OTHER', description: 'unrelated support' },
        field_evidence: {
          change_date: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
          prior_bid_reference: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
          revised_bid_reference: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
          change_type: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
          description: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [unrelated.evidence_span_id] }
        }
      }], links: [] };
    }
    const current = fields => Object.fromEntries(fields.map(field => [field,
      { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }]));
    if (request.sequence_index === 0) return { candidates: [{ concept_id: 'bid.proposal',
      value: { bidder: 'Party 2', target: 'Metsera', proposal_date: '2025-08-15', consideration: '$95.00' },
      quotation: request.source_unit.text,
      field_evidence: current(['bidder', 'target', 'proposal_date', 'consideration']) }],
    unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: ['bid.proposal'] } };
    if (request.sequence_index === 1) return { candidates: [{ concept_id: 'bid.change', value: {
      change_date: '2025-08-16', prior_bid_reference: null, revised_bid_reference: null,
      change_type: 'OTHER', description: null }, quotation: request.source_unit.text,
    field_evidence: current(['change_date', 'prior_bid_reference', 'revised_bid_reference', 'change_type', 'description']) }],
    unresolved_references: [{ reference_text: 'prior bid', quotation: 'Board considered' }],
    proposed_coverage: { state: 'PARTIAL', concept_ids: ['bid.change'] } };
    if (request.sequence_index === 2) return { candidates: [{ concept_id: 'meeting.occurrence',
      value: { meeting_date: '2025-08-17', meeting_label: null }, quotation: request.source_unit.text,
      field_evidence: current(['meeting_date', 'meeting_label']) }], unresolved_references: [],
    proposed_coverage: { state: 'COMPLETE', concept_ids: ['meeting.occurrence'] } };
    return { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  }, 'phase1c-false-reference-provenance');
  assert.equal(run.result.status, 'partial');
  assert.equal(run.analysis.store.getRun(run.result.analysis_run_id).failure.message,
    'PROCESS_CLARIFICATION_REFERENCE_INVALID');
});

test('clarification references require one exact supplied candidate, concept and evidence tuple', () => {
  const original = { meeting_reference: null, attendee_name: 'Metsera management', attendee_role: null };
  const forged = { meeting_reference: { kind: 'PRIOR_CONTEXT', candidate_id: 'candidate:forged',
    concept_id: 'meeting.occurrence', evidence_span_id: 'evidence:real' },
  attendee_name: 'Metsera management', attendee_role: null };
  assert.throws(() => validateProcessClarification('meeting.attendance', original, forged, [{
    candidate_id: 'candidate:real', concept_id: 'meeting.occurrence', evidence_span_id: 'evidence:real'
  }]), /PROCESS_CLARIFICATION_REFERENCE_INVALID/);
});
