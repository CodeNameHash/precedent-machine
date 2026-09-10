'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { PROCESS_EXTRACTION_PROFILE } = require('../lib/storylines/phase1c-process-profile');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { SAME_UNIT_SOURCE_ANCHOR_VERSION } = require('../lib/storylines/process-same-unit-source-anchor');
const { assertCandidateExclusion, assertCandidateExclusionCoverage, partitionProcessCandidateProposals }
  = require('../lib/storylines/phase1a-candidate-exclusion');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { createMemoryPhase1AStore, createPhase1AAnalysis, verifyQuotation }
  = require('../lib/storylines/phase1a-analysis');
const { createOrderedSectionFixture, createOrderedSectionSourceCore }
  = require('./helpers/phase1c-ordered-section-fixture');

const quotations = [
  'The parties negotiated the merger price.',
  'The Board approved the merger price.',
  'Morgan Stanley advised the Board about the merger price.',
  'Morgan Stanley provided financial advice to the Board during these negotiations but did not recommend a specific consideration.',
  'Morgan Stanley’s opinion did not address alternative transactions.',
  'Morgan Stanley delivered its opinion to the Board.'
];
const unitText = quotations.join(' ');
const packet = {
  model_run_id: 'model-run:secureworks-unit-257',
  request: { source_unit: { source_unit_id: 'source-unit:secureworks-257',
    document_id: 'document:secureworks', start_byte: 212111,
    end_byte: 212111 + Buffer.byteLength(unitText),
    text_sha256: require('../lib/storylines/utf8-coordinates').sha256(Buffer.from(unitText)),
    text: unitText } },
  exact_output: { candidates: [], proposed_coverage: { state: 'PARTIAL', concept_ids: [] } }
};

function blankValue(conceptId) {
  const schema = DISCLOSURE_PROCESS_PROFILE.concepts[conceptId]?.value_schema;
  if (!schema) return { adviser: 'Morgan Stanley', excluded_subjects: [], opinion_reference: null };
  return Object.fromEntries(Object.entries(schema).map(([field, definition]) => [field,
    ['string_array', 'reference_array', 'money_component_array', 'conversion_input_array']
      .includes(definition.type) ? [] : null]));
}

const concepts = ['negotiation.event', 'governance.decision', 'adviser.advice', 'adviser.opinion',
  'adviser.opinion_scope', 'adviser.opinion'];
packet.exact_output.candidates = concepts.map((conceptId, index) => {
  const value = blankValue(conceptId);
  if (conceptId === 'adviser.advice') value.substance_disclosure = null;
  if (conceptId === 'adviser.opinion') value.delivery_state = index === 3
    ? 'EXPRESSLY_NOT_DELIVERED' : 'EXPRESSLY_DELIVERED';
  if (index === 3) value.relative_time = 'during these negotiations';
  return { concept_id: conceptId, value, quotation: quotations[index],
    field_evidence: Object.fromEntries(Object.keys(value).map(field => [field,
      { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) };
});

function partition(proposals = structuredClone(packet.exact_output.candidates)) {
  return partitionProcessCandidateProposals({ proposals,
    unit: packet.request.source_unit, model_run_id: packet.model_run_id,
    extraction_profile: DISCLOSURE_PROCESS_PROFILE, verify_quotation: verifyQuotation });
}

test('one known invalid model row is retained as evidence while five unchanged rows survive', () => {
  const proposals = structuredClone(packet.exact_output.candidates);
  const result = partition(proposals);
  assert.deepEqual(result.survivors, [proposals[0], proposals[1], proposals[2], proposals[4], proposals[5]]);
  assert.equal(result.exclusions.length, 1);
  const exclusion = result.exclusions[0];
  assert.equal(exclusion.output_candidate_index, 3);
  assert.deepEqual(exclusion.raw_candidate, proposals[3]);
  assert.equal(exclusion.validation_error, 'PHASE2_PROCESS_VALUE_INVALID:adviser.opinion');
  assert.equal(exclusion.candidate_identity_state, 'NOT_MINTED');
  assert.equal(exclusion.occurrence_identity_state, 'NOT_MINTED');
  assert.equal(exclusion.source_audit_scope, 'NOT_AUDITED');
  assert.deepEqual(assertCandidateExclusion({ exclusion, source_unit: packet.request.source_unit,
    extraction_profile: DISCLOSURE_PROCESS_PROFILE }), exclusion);
});

test('a survivor cannot use an excluded row as a same-unit source-anchor dependency', () => {
  const proposals = structuredClone(packet.exact_output.candidates);
  proposals[4].value.opinion_reference = { kind: 'SOURCE_ANCHOR', concept_id: 'adviser.opinion',
    quotation: proposals[3].quotation };
  proposals[4].field_evidence.opinion_reference = { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] };
  assert.throws(() => partition(proposals), /CANDIDATE_EXCLUSION_DEPENDENCY_INVALID/);
});

test('database object field ordering preserves exclusion validity but changed content is refused', () => {
  const original = partition().exclusions[0];
  const reorder = value => Array.isArray(value) ? value.map(reorder)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reorder(item)]))
      : value;
  const exclusion = reorder(original);
  assert.deepEqual(exclusion, original);
  assert.deepEqual(assertCandidateExclusion({ exclusion,
    source_unit: reorder(packet.request.source_unit),
    extraction_profile: reorder(DISCLOSURE_PROCESS_PROFILE) }), original);
  for (const mutate of [
    row => { row.extraction_profile_binding.version = 'changed'; },
    row => { row.evidence.start_byte += 1; },
    row => { row.evidence.extra = 'unexpected'; }
  ]) {
    const changed = structuredClone(exclusion);
    mutate(changed);
    const { candidate_exclusion_id: omitted, ...body } = changed;
    void omitted;
    changed.candidate_exclusion_id = contentId('candidate-exclusion', body);
    assert.throws(() => assertCandidateExclusion({ exclusion: changed,
      source_unit: packet.request.source_unit, extraction_profile: DISCLOSURE_PROCESS_PROFILE }),
    /CANDIDATE_EXCLUSION/);
  }
});

test('unknown validation failures and unverifiable quotations still fail the whole source unit', () => {
  const wrongShape = structuredClone(packet.exact_output.candidates);
  wrongShape[4].value = null;
  assert.throws(() => partition(wrongShape), /ATOMIC_CANDIDATE_INVALID/);

  const missingQuote = structuredClone(packet.exact_output.candidates);
  missingQuote[3].quotation = 'This text is not in the source unit.';
  assert.throws(() => partition(missingQuote), /PHASE2_PROCESS_VALUE_INVALID:adviser\.opinion/);
});

test('the partition itself refuses missing provenance on the containable invalid row', () => {
  const proposals = structuredClone(packet.exact_output.candidates);
  proposals[3].field_evidence = null;
  assert.throws(() => partition(proposals), /FIELD_EVIDENCE_INCOMPLETE/);
  const addedKey = structuredClone(packet.exact_output.candidates);
  addedKey[3].field_evidence.relative_time.extra = 'malformed';
  assert.throws(() => partition(addedKey), /FIELD_EVIDENCE_INVALID/);
});

test('an exclusion fails closed after any saved evidence, profile or raw-row change', () => {
  const exclusion = partition().exclusions[0];
  for (const mutate of [
    row => { row.evidence.quotation += ' changed'; },
    row => { row.raw_candidate.value.relative_time = null; },
    row => { row.raw_candidate.field_evidence = null; },
    row => { row.extraction_profile_binding.version = 'wrong'; }
  ]) {
    const changed = structuredClone(exclusion);
    mutate(changed);
    assert.throws(() => assertCandidateExclusion({ exclusion: changed,
      source_unit: packet.request.source_unit, extraction_profile: DISCLOSURE_PROCESS_PROFILE }),
    /CANDIDATE_EXCLUSION/);
  }
  const coverage = { state: 'PARTIAL', basis: 'PROFILE_VALUE_EXCLUSIONS',
    candidate_exclusion_ids: [exclusion.candidate_exclusion_id],
    affected_source_unit_ids: [exclusion.source_unit_id], absence_of_other_exclusions: 'NOT_CLAIMED' };
  assert.deepEqual(assertCandidateExclusionCoverage({ candidate_exclusions: [exclusion],
    semantic_coverage: coverage }), coverage);
  assert.throws(() => assertCandidateExclusionCoverage({ candidate_exclusions: [exclusion],
    semantic_coverage: { ...coverage, state: 'COMPLETE' } }), /CANDIDATE_EXCLUSION_COVERAGE_INVALID/);
  const forgedPrior = structuredClone(exclusion);
  forgedPrior.raw_candidate.field_evidence.adviser = { origin: 'PRIOR_CONTEXT',
    evidence_span_ids: ['evidence-span:unknown'] };
  delete forgedPrior.candidate_exclusion_id;
  const forgedBody = structuredClone(forgedPrior);
  forgedPrior.candidate_exclusion_id = contentId('candidate-exclusion', forgedBody);
  assert.throws(() => assertCandidateExclusion({ exclusion: forgedPrior,
    source_unit: packet.request.source_unit, extraction_profile: DISCLOSURE_PROCESS_PROFILE,
    allowed_prior_evidence_span_ids: [] }), /CANDIDATE_EXCLUSION_INVALID/);
});

function exclusionAnalysisFixture(texts = [unitText, 'A second source unit has no candidate.',
  'A third source unit has no candidate.']) {
  const fixture = createOrderedSectionFixture();
  let offset = 0;
  fixture.source_units = fixture.source_units.map((unit, index) => {
    const text = texts[index];
    const start_byte = offset;
    const end_byte = start_byte + Buffer.byteLength(text);
    offset = end_byte + (index < texts.length - 1 ? 1 : 0);
    return { ...unit, start_byte, end_byte, text,
      text_sha256: require('../lib/storylines/utf8-coordinates').sha256(Buffer.from(text)) };
  });
  fixture.bytes = Buffer.from(texts.join('\n'));
  fixture.document.canonical_sha256 = require('../lib/storylines/utf8-coordinates').sha256(fixture.bytes);
  fixture.document.canonical_byte_derivation.canonical_byte_length = fixture.bytes.length;
  fixture.orderedSection = { ...fixture.orderedSection, end_byte: fixture.bytes.length,
    source_unit_ids: fixture.source_units.map(row => row.source_unit_id),
    structural_segments: fixture.source_units.slice(0, -1).map(row => ({ kind: 'separator',
      start_byte: row.end_byte, end_byte: row.end_byte + 1,
      text_sha256: require('../lib/storylines/utf8-coordinates').sha256(Buffer.from('\n')) })) };
  fixture.profile = { ...DISCLOSURE_PROCESS_PROFILE,
    same_unit_source_anchor_version: SAME_UNIT_SOURCE_ANCHOR_VERSION };
  return fixture;
}

async function analyseFixture(fixture, complete, idempotencyKey) {
  const provider = createModelProvider({ provider: 'recorded-fixture', model: idempotencyKey,
    parameters: { live: false }, complete,
    usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }) });
  const store = createMemoryPhase1AStore();
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture),
    provider, store, extractionProfile: fixture.profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: fixture.profile.profile_id,
    idempotency_key: idempotencyKey, ordered_section: fixture.orderedSection });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  return { analysis, result, started, store };
}

test('optional proposal labels stay optional across supported process profiles', async () => {
  for (const profile of [PROCESS_EXTRACTION_PROFILE, PHASE2_PROCESS_PROFILE, DISCLOSURE_PROCESS_PROFILE]) {
    for (const proposalLabel of [undefined, null, 'Initial IOI']) {
      const fixture = exclusionAnalysisFixture();
      fixture.profile = profile;
      const value = { bidder: 'Pfizer', target: 'Metsera', proposal_date: null, consideration: null,
        ...(proposalLabel === undefined ? {} : { proposal_label: proposalLabel }),
        ...(profile === DISCLOSURE_PROCESS_PROFILE ? { source_binding_characterisation: null } : {}) };
      const rawOutput = { candidates: [{ concept_id: 'bid.proposal', value, quotation: quotations[0],
        field_evidence: Object.fromEntries(Object.keys(value).map(field => [field,
          { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) }],
      unresolved_references: [], proposed_coverage: { state: 'PARTIAL', concept_ids: ['bid.proposal'] } };
      const { result, store, started } = await analyseFixture(fixture, async request => request.sequence_index === 0
        ? structuredClone(rawOutput)
        : { candidates: [], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } },
      `optional-proposal-label:${profile.version}:${proposalLabel}`);
      assert.equal(result.status, 'ready', `profile ${profile.version} label ${proposalLabel}`);
      const snapshot = store.getSnapshot(result.analysis_snapshot_id);
      assert.equal(snapshot.candidates.length, 1);
      assert.deepEqual(snapshot.candidates[0].value, value);
      assert.equal(Object.hasOwn(snapshot, 'candidate_exclusions'), false);
      assert.deepEqual(store.listModelRuns(started.analysis_run_id)[0].response.output, rawOutput);
    }
  }
});

test('required proposal fields and unknown proposal keys remain structurally invalid', () => {
  const validValue = { bidder: 'Pfizer', target: 'Metsera', proposal_date: null, consideration: null,
    proposal_label: null, source_binding_characterisation: null };
  const valid = { concept_id: 'bid.proposal', value: validValue, quotation: quotations[0],
    field_evidence: Object.fromEntries(Object.keys(validValue).map(field => [field,
      { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) };
  const missingRequired = structuredClone(valid);
  delete missingRequired.value.bidder;
  delete missingRequired.field_evidence.bidder;
  assert.throws(() => partition([missingRequired]), /PROCESS_VALUE_INVALID:bid\.proposal:STRUCTURAL_SHAPE/);
  const unknownKey = structuredClone(valid);
  unknownKey.value.unexpected = 'refused';
  unknownKey.field_evidence.unexpected = { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] };
  assert.throws(() => partition([unknownKey]), /PROCESS_VALUE_INVALID:bid\.proposal:STRUCTURAL_SHAPE/);
});

test('inherited wrong-concept references remain unresolved without accepting a link', async () => {
  for (const profile of [PROCESS_EXTRACTION_PROFILE, PHASE2_PROCESS_PROFILE, DISCLOSURE_PROCESS_PROFILE]) {
    const fixture = exclusionAnalysisFixture();
    fixture.profile = profile;
    const bid = { bidder: 'Pfizer', target: 'Metsera', proposal_date: null, consideration: null,
      ...(profile === DISCLOSURE_PROCESS_PROFILE ? { source_binding_characterisation: null } : {}) };
    const attendance = { attendee_name: 'Management', attendee_role: null,
      meeting_reference: { kind: 'SOURCE_ANCHOR', concept_id: 'bid.proposal', quotation: quotations[0] } };
    const output = { candidates: [['bid.proposal', bid], ['meeting.attendance', attendance]]
      .map(([concept_id, value]) => ({ concept_id, value, quotation: quotations[0],
        field_evidence: Object.fromEntries(Object.keys(value).map(field => [field,
          { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) })),
    unresolved_references: [], proposed_coverage: { state: 'PARTIAL', concept_ids: ['bid.proposal', 'meeting.attendance'] } };
    const { result, store, started } = await analyseFixture(fixture, async request =>
      request.purpose === 'section-reconciliation'
        ? { resolved_reference_ids: [], clarifications: [], links: [] }
        : request.sequence_index === 0 ? structuredClone(output)
          : { candidates: [], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } },
    `wrong-concept-provenance:${profile.version}`);
    assert.equal(result.status, 'ready');
    const snapshot = store.getSnapshot(result.analysis_snapshot_id);
    const candidate = snapshot.candidates.find(row => row.concept_id === 'meeting.attendance');
    assert.equal(candidate.value.meeting_reference, null);
    assert.equal(candidate.disposition, 'review_queue');
    assert.equal(snapshot.unresolved_references.length, 1);
    assert.equal(snapshot.unresolved_references[0].related_candidate_id, candidate.candidate_id);
    assert.equal(snapshot.unresolved_references[0].state, 'UNRESOLVED');
    assert.deepEqual(store.listModelRuns(started.analysis_run_id)[0].response.output, output);
    assert.equal(Object.hasOwn(snapshot, 'candidate_exclusions'), false);
  }
  const malformed = { concept_id: 'meeting.attendance', quotation: quotations[0], value: {
    attendee_name: 'Management', attendee_role: null,
    meeting_reference: { kind: 'SOURCE_ANCHOR', concept_id: 'meeting.occurrence',
      quotation: quotations[0], extra: true }
  }, field_evidence: Object.fromEntries(['attendee_name', 'attendee_role', 'meeting_reference']
    .map(field => [field, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) };
  assert.throws(() => partition([malformed]), /PROCESS_VALUE_INVALID:meeting\.attendance:STRUCTURAL_SHAPE/);
});

test('analysis retains the raw response, mints only survivors and separates semantic coverage', async () => {
  const fixture = exclusionAnalysisFixture();
  const exactFirstOutput = { candidates: structuredClone(packet.exact_output.candidates.slice(0, 4)
    .filter((_row, index) => [0, 3].includes(index))), unresolved_references: [],
  proposed_coverage: { state: 'PARTIAL', concept_ids: ['negotiation.event', 'adviser.opinion'] } };
  const { result, started, store } = await analyseFixture(fixture,
    async request => request.sequence_index === 0
      ? structuredClone(exactFirstOutput)
      : { candidates: [], unresolved_references: [],
        proposed_coverage: { state: 'COMPLETE', concept_ids: [] } },
    'secureworks-exclusion-fixture');
  assert.equal(result.status, 'ready');
  const snapshot = store.getSnapshot(result.analysis_snapshot_id);
  assert.equal(snapshot.execution_coverage.status, 'COMPLETE');
  assert.equal(snapshot.semantic_coverage.state, 'PARTIAL');
  assert.equal(snapshot.candidate_exclusions.length, 1);
  assert.equal(snapshot.candidates.length, 1);
  assert.equal(snapshot.occurrences.length, 1);
  assert.equal(snapshot.revisions.length, 1);
  const record = store.listModelRuns(started.analysis_run_id)
    .find(row => row.request.source_unit?.source_unit_id === fixture.source_units[0].source_unit_id);
  assert.deepEqual(record.response.output, exactFirstOutput);
  const candidate = snapshot.candidates[0];
  const identityBody = { concept_id: candidate.concept_id, value: candidate.value,
    document_id: candidate.document_id, source_unit_id: candidate.source_unit_id,
    evidence: candidate.evidence, producer_model_run_id: record.model_run_id,
    extraction_profile_id: fixture.profile.profile_id,
    extraction_profile_version: fixture.profile.version, field_evidence: candidate.field_evidence };
  assert.equal(candidate.candidate_id, contentId('candidate', identityBody));
  assert.equal(snapshot.trust_envelope.semantic_coverage_state, 'PARTIAL');
  assert.deepEqual(snapshot.trust_envelope.candidate_exclusion_ids,
    [snapshot.candidate_exclusions[0].candidate_exclusion_id]);
});

test('the unmodified disclosure profile contains semantic invalidity but not malformed references', async () => {
  const fixture = exclusionAnalysisFixture();
  fixture.profile = DISCLOSURE_PROCESS_PROFILE;
  assert.equal(Object.hasOwn(fixture.profile, 'same_unit_source_anchor_version'), false);
  const semanticOutput = { candidates: structuredClone([packet.exact_output.candidates[0],
    packet.exact_output.candidates[3]]), unresolved_references: [],
  proposed_coverage: { state: 'PARTIAL', concept_ids: ['negotiation.event', 'adviser.opinion'] } };
  const semantic = await analyseFixture(fixture, async request => request.sequence_index === 0
    ? structuredClone(semanticOutput)
    : { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } },
  'secureworks-exclusion-default-profile');
  assert.equal(semantic.result.status, 'ready');
  const snapshot = semantic.store.getSnapshot(semantic.result.analysis_snapshot_id);
  assert.equal(snapshot.candidate_exclusions.length, 1);
  assert.equal(snapshot.candidates.length, 1);
  const record = semantic.store.listModelRuns(semantic.started.analysis_run_id)[0];
  assert.deepEqual(record.request.extraction_profile, DISCLOSURE_PROCESS_PROFILE);
  assert.deepEqual(record.response.output, semanticOutput);
  assert.equal(snapshot.candidates[0].producer_model_run_id, record.model_run_id);

  const malformedFixture = exclusionAnalysisFixture();
  malformedFixture.profile = DISCLOSURE_PROCESS_PROFILE;
  const malformedValue = blankValue('process.important_event');
  malformedValue.related_event_references = [{ kind: 'SOURCE_ANCHOR',
    concept_id: 'meeting.occurrence', quotation: quotations[0], extra_key: true }];
  const malformed = { concept_id: 'process.important_event', value: malformedValue,
    quotation: quotations[0], field_evidence: Object.fromEntries(Object.keys(malformedValue)
      .map(field => [field, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) };
  const failed = await analyseFixture(malformedFixture, async request => request.sequence_index === 0
    ? { candidates: [malformed], unresolved_references: [],
      proposed_coverage: { state: 'PARTIAL', concept_ids: ['process.important_event'] } }
    : { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } },
  'secureworks-malformed-default-profile');
  assert.equal(failed.result.status, 'partial');
  const failedSnapshot = failed.store.getSnapshot(failed.result.analysis_snapshot_id);
  assert.match(failedSnapshot.trust_envelope.failure.message,
    /PROCESS_VALUE_INVALID:process\.important_event:STRUCTURAL_SHAPE/);
  assert.equal(Object.hasOwn(failedSnapshot, 'candidate_exclusions'), false);
});

test('an invalid value cannot use exclusion to bypass ordered field-evidence provenance', async () => {
  const invalid = structuredClone(packet.exact_output.candidates[3]);
  const cases = [
    { name: 'missing', mutate: row => { delete row.field_evidence; }, error: 'FIELD_EVIDENCE_INCOMPLETE' },
    { name: 'malformed', mutate: row => { row.field_evidence = null; }, error: 'FIELD_EVIDENCE_INCOMPLETE' },
    { name: 'extra-evidence-field', mutate: row => {
      row.field_evidence.relative_time.extra = 'malformed';
    }, error: 'FIELD_EVIDENCE_INVALID' },
    { name: 'unknown-prior', mutate: row => {
      row.field_evidence.relative_time = { origin: 'PRIOR_CONTEXT', evidence_span_ids: ['evidence-span:unknown'] };
    }, error: 'CONTEXT_FIELD_SUPPORT_INVALID' }
  ];
  for (const item of cases) {
    const fixture = exclusionAnalysisFixture();
    const row = structuredClone(invalid);
    item.mutate(row);
    const { result, store } = await analyseFixture(fixture, async request => request.sequence_index === 0
      ? { candidates: [row], unresolved_references: [],
        proposed_coverage: { state: 'PARTIAL', concept_ids: ['adviser.opinion'] } }
      : { candidates: [], unresolved_references: [],
        proposed_coverage: { state: 'COMPLETE', concept_ids: [] } }, `excluded-provenance:${item.name}`);
    assert.equal(result.status, 'partial');
    const snapshot = store.getSnapshot(result.analysis_snapshot_id);
    assert.equal(snapshot.trust_envelope.failure.message, item.error);
    assert.equal(Object.hasOwn(snapshot, 'candidate_exclusions'), false);
  }
});

test('context-only prior evidence cannot support an otherwise containable invalid row', async () => {
  const first = 'Repeated reference. Repeated reference.';
  const second = quotations[3];
  const fixture = exclusionAnalysisFixture([first, second, 'No third candidate.']);
  const invalid = structuredClone(packet.exact_output.candidates[3]);
  invalid.quotation = second;
  const { result, store } = await analyseFixture(fixture, async request => {
    if (request.sequence_index === 0) return { candidates: [], unresolved_references: [{
      reference_text: 'repeated reference', quotation: 'Repeated reference'
    }], proposed_coverage: { state: 'PARTIAL', concept_ids: [] } };
    if (request.sequence_index === 1) {
      const contextOnly = request.section_context.unresolved_references[0];
      invalid.field_evidence.relative_time = { origin: 'PRIOR_CONTEXT',
        evidence_span_ids: [contextOnly.evidence_span_id] };
      return { candidates: [invalid], unresolved_references: [],
        proposed_coverage: { state: 'PARTIAL', concept_ids: ['adviser.opinion'] } };
    }
    return { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  }, 'excluded-provenance:context-only');
  assert.equal(result.status, 'partial');
  const snapshot = store.getSnapshot(result.analysis_snapshot_id);
  assert.equal(snapshot.trust_envelope.failure.message, 'CONTEXT_FIELD_SUPPORT_INVALID');
  assert.equal(Object.hasOwn(snapshot, 'candidate_exclusions'), false);
});
