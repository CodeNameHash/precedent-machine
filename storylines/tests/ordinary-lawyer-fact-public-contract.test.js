'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { assertLawyerFactPublicRequest, assertLawyerFactPublicAcknowledgement,
  assertLawyerFactPublicProjection }
  = require('../lib/storylines/ordinary-lawyer-fact-public-contract');

const id = (kind, character) => `${kind}:${character.repeat(64)}`;
const ids = { job: id('ordinary-analysis-job', '1'), batch: id('ordinary-selected-review-batch', '2'),
  snapshot: id('analysis-snapshot', '3'), candidate: id('candidate', '4'),
  revision: id('revision', '5'), value: id('ordinary-draft-value', '6'),
  fact: id('lawyer-authored-fact', '7'), authored: id('lawyer-authored-revision', '8'),
  evidence: id('evidence-span', '9'), otherEvidence: id('evidence-span', 'a'),
  unit: id('source-unit', 'b') };
function request(overrides = {}) {
  return { action: 'append_lawyer_authored_fact', job_id: ids.job,
    analysis_snapshot_id: ids.snapshot, selected_review_batch_id: ids.batch,
    authoring_request_id: '11111111-1111-4111-8111-111111111111',
    effect: 'ADD_MISSING_FACT', source_candidate_id: null,
    expected_source_revision_id: null, expected_source_value_id: null,
    previous_lawyer_fact_id: null, expected_authored_revision_id: null,
    expected_authored_value_id: null, concept_id: 'entity.alias',
    value: { entity_name: 'Metsera', alias: 'the Company' },
    evidence_selection: { kind: 'EXISTING_SPANS', primary_evidence_span_id: ids.evidence,
      evidence_span_ids: [ids.evidence] }, expected_overlay_head_id: null,
    expected_lawyer_fact_head_id: null, reason: 'Accept this source-backed fact.',
    ...overrides };
}
function acknowledgement(input = request(), overrides = {}) {
  return { job_id: input.job_id, analysis_snapshot_id: input.analysis_snapshot_id,
    selected_review_batch_id: input.selected_review_batch_id,
    authoring_request_id: input.authoring_request_id, effect: input.effect,
    lawyer_fact_id: id('lawyer-authored-fact', 'c'),
    authored_revision_id: id('lawyer-authored-revision', 'd'),
    prior_lawyer_fact_id: input.previous_lawyer_fact_id, concept_id: input.concept_id,
    value: input.value, primary_evidence_span_id: ids.evidence,
    evidence_span_ids: [ids.evidence], evidence_selection: input.evidence_selection,
    reviewed_at: '2026-09-09T12:00:00.000Z', reason: input.reason,
    review_state: 'ACCEPTED', ...overrides };
}

test('safe authored projections keep exact public fields and effect-specific lineage', () => {
  const source = acknowledgement();
  const fact = Object.fromEntries(['lawyer_fact_id', 'effect', 'prior_lawyer_fact_id',
    'concept_id', 'value', 'authored_revision_id', 'primary_evidence_span_id',
    'evidence_span_ids', 'reviewed_at', 'reason', 'review_state'].map(key => [key, source[key]]));
  Object.assign(fact, { reclassified_source: null, prior_authored_revision_id: null,
    occurrence_id: id('occurrence', 'e') });
  assert.deepEqual(assertLawyerFactPublicProjection(fact), fact);
  const reclassified = { ...fact, effect: 'RECLASSIFY_FINDING', reclassified_source: {
    candidate_id: ids.candidate, revision_id: ids.revision, value_id: ids.value, concept_id: 'process.event'
  } };
  assert.deepEqual(assertLawyerFactPublicProjection(reclassified), reclassified);
  const revised = { ...reclassified, effect: 'REVISE_AUTHORED_FACT',
    prior_lawyer_fact_id: ids.fact, prior_authored_revision_id: ids.authored };
  assert.deepEqual(assertLawyerFactPublicProjection(revised), revised);
  for (const invalid of [{ ...fact, reviewer_id: 'private' }, { ...fact, evidence_records: [] },
    { ...fact, value: { secret: 'private' } }, { ...fact, effect: 'REVISE_AUTHORED_FACT' },
    { ...reclassified, reclassified_source: null }]) {
    assert.throws(() => assertLawyerFactPublicProjection(invalid));
  }
});

test('the public request is a closed complete contract for all three effects', () => {
  const add = request();
  const reclassify = request({ effect: 'RECLASSIFY_FINDING', source_candidate_id: ids.candidate,
    expected_source_revision_id: ids.revision, expected_source_value_id: ids.value,
    concept_id: 'meeting.occurrence' });
  const revise = request({ effect: 'REVISE_AUTHORED_FACT', previous_lawyer_fact_id: ids.fact,
    expected_authored_revision_id: ids.authored, expected_authored_value_id: ids.value,
    expected_lawyer_fact_head_id: ids.fact });
  for (const value of [add, reclassify, revise]) {
    const selected = assertLawyerFactPublicRequest(value);
    assert.deepEqual(selected, value);
    assert.notEqual(selected, value);
    assert.equal(Object.hasOwn(selected, 'reviewer_id'), false);
  }
  for (const invalid of [request({ concept_id: '' }), request({ reason: '' }),
    request({ evidence_selection: null }), request({ source_candidate_id: ids.candidate }),
    { ...add, reviewer_id: 'lawyer-ben' }, request({ value: { reviewer_id: 'lawyer-ben' } })]) {
    assert.throws(() => assertLawyerFactPublicRequest(invalid), /PUBLIC_CONTRACT_/);
  }
});

test('existing-span acknowledgement is bound to the whole request and exact evidence set', () => {
  const input = request({ value: { z: 1, a: 2 } });
  const valid = acknowledgement(input, { value: { a: 2, z: 1 } });
  assert.deepEqual(assertLawyerFactPublicAcknowledgement(valid, input), valid);
  for (const changed of [
    { job_id: id('ordinary-analysis-job', 'e') },
    { analysis_snapshot_id: id('analysis-snapshot', 'e') },
    { selected_review_batch_id: id('ordinary-selected-review-batch', 'e') },
    { authoring_request_id: '22222222-2222-4222-8222-222222222222' },
    { reason: 'Different reason.' },
    { primary_evidence_span_id: ids.otherEvidence, evidence_span_ids: [ids.otherEvidence] },
    { evidence_selection: { kind: 'EXISTING_SPANS',
      primary_evidence_span_id: ids.otherEvidence, evidence_span_ids: [ids.otherEvidence] } }
  ]) assert.throws(() => assertLawyerFactPublicAcknowledgement({ ...valid, ...changed }, input),
    /ACKNOWLEDGEMENT_INVALID/);
  assert.throws(() => assertLawyerFactPublicAcknowledgement({ ...valid,
    reviewer_id: 'lawyer-ben' }, input), /PUBLIC_CONTRACT_/);
});

test('source-range acknowledgement echoes the exact selected range and safe derived IDs', () => {
  const evidenceSelection = { kind: 'SOURCE_RANGE', document_id: 'document-1',
    source_unit_id: ids.unit, start_byte: 10, end_byte: 20 };
  const input = request({ evidence_selection: evidenceSelection });
  const valid = acknowledgement(input, { primary_evidence_span_id: ids.otherEvidence,
    evidence_span_ids: [ids.otherEvidence] });
  assert.deepEqual(assertLawyerFactPublicAcknowledgement(valid, input), valid);
  assert.throws(() => assertLawyerFactPublicAcknowledgement({ ...valid,
    evidence_selection: { ...evidenceSelection, end_byte: 21 } }, input),
  /ACKNOWLEDGEMENT_INVALID/);
});

test('accessors, oversized values and malformed times fail without executing data', () => {
  let executed = false;
  const accessor = request();
  Object.defineProperty(accessor, 'reason', { enumerable: true, get() { executed = true; return 'x'; } });
  assert.throws(() => assertLawyerFactPublicRequest(accessor), /DATA_INVALID/);
  assert.equal(executed, false);
  assert.throws(() => assertLawyerFactPublicRequest(request({ reason: 'x'.repeat(131073) })),
    /DATA_INVALID/);
  assert.throws(() => assertLawyerFactPublicAcknowledgement(
    acknowledgement(request(), { reviewed_at: 'not-a-time' }), request()),
  /ACKNOWLEDGEMENT_INVALID/);
});
