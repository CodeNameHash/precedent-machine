'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const fixture = require('./fixtures/phase2-recorded-metsera-counterproposal-actor.json');
const { contentId } = require('../lib/storylines/phase0-analysis');

const snapshotId = 'analysis-snapshot:dc52063ee8a9a5d491a2faab6c62dd5e6d7e2a098439e6ae9786bc120e54a348';
const auditId = 'candidate-source-audit:d8cd064d1f070c9705b9db4e359d7bcad7da3e2e3fa4d612ec4c781ab278f73a';
const falseCandidateId = 'candidate:b1e0f4d52d00d7b3e7925aab6682648cfb8b8fb7f4c334ef266f6d6f099d38a6';
const sourceUnitId = 'source-unit:dc55d2b619a76baca65c7443559ad3ad907f8f222b766adf86acd6621c9fa477';
const sourceEvidenceId = 'evidence-span:504fe62853b701b15a0004ac2a43880cbdbcb07cfb179f203f91bb92200f8953';

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function verifyCandidate(candidate, sourceUnit) {
  const identity = Object.fromEntries(['concept_id', 'value', 'document_id', 'source_unit_id',
    'evidence', 'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version',
    'field_evidence'].map(key => [key, candidate[key]]));
  assert.equal(contentId('candidate', identity), candidate.candidate_id);
  assert.equal(candidate.source_unit_id, sourceUnit.source_unit_id);
  assert.equal(candidate.evidence.evidence_span_id, sourceEvidenceId);
  assert.equal(candidate.evidence.document_id, sourceUnit.document_id);
  assert.equal(candidate.evidence.start_byte, sourceUnit.start_byte);
  assert.equal(candidate.evidence.end_byte, sourceUnit.end_byte);
  assert.equal(candidate.evidence.quotation, sourceUnit.text);
  assert.equal(candidate.evidence.quotation_sha256, sourceUnit.text_sha256);
  const { evidence_span_id: evidenceSpanId, ...evidenceBody } = candidate.evidence;
  assert.equal(contentId('evidence-span', evidenceBody), evidenceSpanId);
}

test('recorded paragraph 53 preserves the counterproposal actor mismatch without adjudication', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.equal(fixture.analysis_snapshot_id, snapshotId);
  assert.equal(fixture.candidate_source_audit_id, auditId);
  assert.equal(fixture.source_unit.source_unit_id, sourceUnitId);
  assert.equal(Buffer.byteLength(fixture.source_unit.text),
    fixture.source_unit.end_byte - fixture.source_unit.start_byte);
  assert.equal(sha256(Buffer.from(fixture.source_unit.text)), fixture.source_unit.text_sha256);
  assert.match(fixture.source_unit.text,
    /representatives of Metsera made a counterproposal that Pfizer acquire Metsera/);

  const candidate = fixture.recorded_false_candidate;
  assert.equal(candidate.candidate_id, falseCandidateId);
  assert.equal(candidate.concept_id, 'bid.proposal');
  assert.equal(candidate.value.bidder, 'Pfizer');
  verifyCandidate(candidate, fixture.source_unit);
  assert.deepEqual(fixture.expected_observation, {
    code: 'COUNTERPROPOSAL_ACTOR_MISMATCH', source_actor: 'Metsera', recorded_bidder: 'Pfizer',
    false_candidate_id: falseCandidateId,
    comparison_candidate_ids: [
      'candidate:7a82750e7e8b265c5a5e8881d861d45c8db20b45549bdc4035224e42414aa8ae',
      'candidate:ead39a3a79ba4f83ae173c01cc82684b58aca6a0423c929a91a4dda75da76c2c'
    ]
  });
});

test('the saved audit rejects proposal concept fit and retains every cited evidence row', () => {
  const assessment = fixture.field_support_assessment;
  assert.equal(assessment.candidate_id, falseCandidateId);
  assert.equal(assessment.evidence_state, 'SUPPORTED');
  assert.equal(assessment.concept_fit.state, 'UNSUPPORTED');
  assert.match(assessment.concept_fit.reason, /Metsera's counterproposal to Pfizer/);
  assert.match(assessment.concept_fit.reason, /target negotiating position/);
  assert.deepEqual(fixture.issue_projection, { candidate_id: falseCandidateId,
    issue_codes: ['CONCEPT_FIT_UNSUPPORTED', 'NEGOTIATING_POSITION_NOT_PROPOSAL',
      'PROPOSAL_BASIS_NOT_ESTABLISHED'] });

  const referenced = new Set(JSON.stringify(assessment)
    .match(/candidate-source-audit-evidence:[a-f0-9]{64}/g));
  assert.deepEqual(new Set(fixture.evidence_spans.map(row => row.evidence_span_id)), referenced);
  for (const evidence of fixture.evidence_spans) {
    assert.equal(evidence.source_unit_id, sourceUnitId);
    assert.equal(evidence.document_id, fixture.source_unit.document_id);
    assert.ok(evidence.start_byte >= fixture.source_unit.start_byte);
    assert.ok(evidence.end_byte > evidence.start_byte
      && evidence.end_byte <= fixture.source_unit.end_byte);
    assert.equal(Buffer.from(fixture.source_unit.text).subarray(
      evidence.start_byte - fixture.source_unit.start_byte,
      evidence.end_byte - fixture.source_unit.start_byte).toString('utf8'), evidence.quotation);
    assert.equal(sha256(evidence.quotation), evidence.quotation_sha256);
    const { evidence_span_id: evidenceId, ...body } = evidence;
    assert.equal(contentId('candidate-source-audit-evidence', body), evidenceId);
  }
});

test('the same saved paragraph keeps the correctly attributed negotiation and contact comparisons', () => {
  assert.deepEqual(fixture.recorded_comparison_candidates.map(candidate => candidate.concept_id),
    ['negotiation.event', 'contact.event']);
  fixture.recorded_comparison_candidates.forEach(candidate =>
    verifyCandidate(candidate, fixture.source_unit));
  const negotiation = fixture.recorded_comparison_candidates[0];
  assert.equal(negotiation.value.position_owner, 'Metsera');
  assert.match(negotiation.value.disclosed_position, /^Metsera made a counterproposal/);
  const contact = fixture.recorded_comparison_candidates[1];
  assert.deepEqual(contact.value.actors,
    ['representatives of Metsera', 'representatives of Pfizer']);
  assert.match(contact.value.subject, /^Metsera communicated a counterproposal/);
  assert.doesNotMatch(JSON.stringify(fixture), /paragraph 51|additional conditions/i);
});
