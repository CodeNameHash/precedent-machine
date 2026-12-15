'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const fixture = require('./fixtures/phase2-recorded-metsera-exclusivity-lifecycle.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');

const CONCEPTS = [
  'exclusivity.conditional_authorisation',
  'exclusivity.proposed_term_change',
  'exclusivity.entered',
];

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function verifyEvidence(evidence, units) {
  const unit = units.get(evidence.source_unit_id);
  assert.ok(unit);
  assert.equal(evidence.document_id, unit.document_id);
  assert.ok(evidence.start_byte >= unit.start_byte);
  assert.ok(evidence.end_byte > evidence.start_byte);
  assert.ok(evidence.end_byte <= unit.end_byte);
  const quotation = Buffer.from(unit.text).subarray(
    evidence.start_byte - unit.start_byte,
    evidence.end_byte - unit.start_byte,
  ).toString('utf8');
  assert.equal(quotation, evidence.quotation);
  assert.equal(sha256(evidence.quotation), evidence.quotation_sha256);
}

test('recorded Metsera exclusivity candidates retain exact source and candidate identities', () => {
  assert.equal(fixture.fixture_schema,
    'storylines-recorded-metsera-exclusivity-lifecycle/1.0.0');
  assert.equal(fixture.base_analysis_snapshot_id,
    'analysis-snapshot:dc52063ee8a9a5d491a2faab6c62dd5e6d7e2a098439e6ae9786bc120e54a348');
  assert.equal(fixture.candidate_source_audit_id,
    'candidate-source-audit:d8cd064d1f070c9705b9db4e359d7bcad7da3e2e3fa4d612ec4c781ab278f73a');
  assert.deepEqual(fixture.candidates.map(row => row.concept_id), CONCEPTS);
  const units = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  for (const unit of fixture.source_units) {
    assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
    assert.equal(sha256(unit.text), unit.text_sha256);
  }
  for (const candidate of fixture.candidates) {
    const identity = Object.fromEntries(['concept_id', 'value', 'document_id', 'source_unit_id',
      'evidence', 'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version',
      'field_evidence'].map(key => [key, candidate[key]]));
    assert.equal(contentId('candidate', identity), candidate.candidate_id);
    assert.equal(candidate.review_state, 'PROPOSED');
    verifyEvidence(candidate.evidence, units);
    for (const evidence of candidate.supporting_evidence) verifyEvidence(evidence, units);
  }
});

test('saved audit field support and evidence remain closed over the three candidates', () => {
  const candidateIds = new Set(fixture.candidates.map(row => row.candidate_id));
  assert.equal(fixture.field_support_assessments.length, 3);
  assert.deepEqual(new Set(fixture.field_support_assessments.map(row => row.candidate_id)),
    candidateIds);
  assert.ok(fixture.field_support_assessments.every(row => row.evidence_state === 'SUPPORTED'));
  assert.ok(fixture.field_support_assessments.every(row => row.concept_fit.state === 'SUPPORTED'));
  const referenced = new Set((JSON.stringify(fixture.field_support_assessments)
    .match(/candidate-source-audit-evidence:[a-f0-9]{64}/g) || []));
  assert.deepEqual(new Set(fixture.audit_evidence_spans.map(row => row.evidence_span_id)),
    referenced);
  const units = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  for (const evidence of fixture.audit_evidence_spans) {
    verifyEvidence(evidence, units);
    const { evidence_span_id: evidenceId, ...body } = evidence;
    assert.equal(contentId('candidate-source-audit-evidence', body), evidenceId);
  }
});

test('complete relevant audit records and known failures retain their saved identities', () => {
  assert.deepEqual(fixture.saved_audit_records.map(row => row.model_run_id), [
    'candidate-source-audit-model-run:00533c5405f091b220a4c91b7928c44ff1b0ae30b22b1f06e9ac4d03234a5e39',
    'candidate-source-audit-model-run:6ff248921229318ae3b5b2cbf01a9b6fea6d17ab92a424b6ef8b7d7f7823e57e',
    'candidate-source-audit-model-run:898172d3cecefa260743a5568bc3d5a8b1802bda6b748cae94e43de521c8ec4a',
  ]);
  for (const record of fixture.saved_audit_records) {
    assert.equal(record.status, 'COMPLETED');
    assert.equal(modelRequestDigest(record.request), record.request_digest);
    assert.equal(contentId('model-response', record.raw_response), record.response_digest);
    assert.ok(record.request.target_candidate_ids.some(id =>
      fixture.candidates.some(candidate => candidate.candidate_id === id)));
  }
  assert.equal(fixture.known_audit_failures.length, 4);
  for (const record of fixture.known_audit_failures) {
    assert.equal(record.status, 'FAILED');
    assert.equal(record.error_code, 'SOURCE_AUDIT_PROVIDER_CALL_FAILED');
    assert.equal(modelRequestDigest(record.request), record.request_digest);
    assert.equal(Object.hasOwn(record, 'raw_response'), false);
    assert.equal(Object.hasOwn(record, 'response_digest'), false);
  }
});

test('fixture remains proposed, unaccepted and outside qualification', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.equal(fixture.acceptance_state, 'NOT_ACCEPTED');
  assert.equal(fixture.legal_meaning_state, 'PROPOSED');
  assert.deepEqual(fixture.identity_scope, {
    state: 'EXACT_INCLUDED_SAVED_OBJECTS_ONLY',
    full_analysis_snapshot_embedded: false,
    full_candidate_source_audit_embedded: false,
    limitation: 'The fixture preserves the included saved objects exactly. It does not establish the content identity of either complete parent object.',
  });
  assert.equal(Object.hasOwn(fixture, 'accepted_value'), false);
  assert.equal(Object.hasOwn(fixture, 'review_decision'), false);
});

test('extension is only a zero observation in the two named saved snapshots', () => {
  assert.deepEqual(fixture.extension_observation, {
    concept_id: 'exclusivity.extension',
    state: 'ZERO_OBSERVED_IN_TWO_NAMED_SAVED_SNAPSHOTS',
    flags: ['OBSERVATION_ONLY', 'NOT_LEGAL_ABSENCE', 'NOT_CORPUS_WIDE_ABSENCE'],
    snapshots: [
      {
        analysis_snapshot_id: fixture.base_analysis_snapshot_id,
        total_candidates: 533,
        observed_candidate_count: 0,
        source_unit_ids: [],
      },
      {
        analysis_snapshot_id: 'analysis-snapshot:d84611f30a07f757028dcb60976819ee0d235c86726f80fbe0f085df9e7d02a0',
        total_candidates: 510,
        observed_candidate_count: 0,
        source_unit_ids: [],
      },
    ],
  });
  assert.equal(fixture.preservation_constraints.includes('NO_LEGAL_ABSENCE_INFERENCE'), true);
  assert.equal(fixture.candidates.some(row => row.concept_id === 'exclusivity.extension'), false);
});
