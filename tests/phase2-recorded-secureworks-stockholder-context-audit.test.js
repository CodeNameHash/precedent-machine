const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const fixture = require('./fixtures/phase2-recorded-secureworks-stockholder-context-audit.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');

const parentCandidateId = 'candidate:dfc1dbfa85b17157d60a6da08143ad9ce2450109d13ce321a409f7e934b71249';
const noticeCandidateId = 'candidate:72500dadafde362d387fb72e30fc173560793adada2e99de44842c84939c1cb6';
const continuationCandidateId = 'candidate:b753eb41fd54bb1160bac6040977fcf030d6f86c95ace51656ec16177a5fdb22';
const parentUnitId = 'source-unit:a630dde87da9bfd164084dfa53c0326c91b98d628d25f171c294ad4a9eb2266f';
const mistypedParentUnitId = 'source-unit:a630dde87da9bfd164dfa53c0326c91b98d628d25f171c294ad4a9eb2266f';
const noticeUnitId = 'source-unit:650ac313c7fbe8e856aec8de9cb2952eadac3326e762e532ca318d5bf0e4d5ef';
const continuationUnitId = 'source-unit:dfeb144a888c21f3ac7e0fe7a53ac8c86afccdb51c12e402f42157981ddc82c2';

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function verifyCandidate(candidate, units) {
  const identity = Object.fromEntries(['concept_id', 'value', 'document_id', 'source_unit_id',
    'evidence', 'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version',
    'field_evidence'].map(key => [key, candidate[key]]));
  assert.equal(contentId('candidate', identity), candidate.candidate_id);
  for (const evidence of [candidate.evidence, ...(candidate.supporting_evidence || [])]) {
    const unit = units.get(evidence.source_unit_id);
    assert.ok(unit);
    assert.equal(evidence.document_id, unit.document_id);
    assert.ok(evidence.start_byte >= unit.start_byte);
    assert.ok(evidence.end_byte > evidence.start_byte && evidence.end_byte <= unit.end_byte);
    assert.equal(Buffer.from(unit.text).subarray(evidence.start_byte - unit.start_byte,
      evidence.end_byte - unit.start_byte).toString('utf8'), evidence.quotation);
    assert.equal(sha256(evidence.quotation), evidence.quotation_sha256);
    const { evidence_span_id: evidenceId, ...body } = evidence;
    assert.equal(contentId('evidence-span', body), evidenceId);
  }
}

test('recorded audit retains the rejected source-id typo without changing the candidate', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  const units = new Map([fixture.parent_source_unit, ...fixture.source_units]
    .map(unit => [unit.source_unit_id, unit]));
  assert.deepEqual(fixture.candidates.map(candidate => candidate.candidate_id),
    [parentCandidateId, noticeCandidateId]);
  for (const unit of units.values()) {
    assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
    assert.equal(sha256(Buffer.from(unit.text)), unit.text_sha256);
  }
  fixture.candidates.forEach(candidate => verifyCandidate(candidate, units));
  verifyCandidate(fixture.existing_unlinked_context_candidate, units);

  const modelRun = fixture.saved_audit_model_run;
  const { model_run_id: modelRunId, ...modelRunBody } = modelRun;
  assert.equal(contentId('candidate-source-audit-model-run', modelRunBody), modelRunId);
  assert.equal(modelRequestDigest(modelRun.request), modelRun.request_digest);
  assert.equal(contentId('model-response', modelRun.raw_response), modelRun.response_digest);
  assert.ok(modelRun.request.source_units.some(unit => unit.source_unit_id === parentUnitId));
  assert.ok(!modelRun.request.source_units.some(unit => unit.source_unit_id === mistypedParentUnitId));
  const rawParent = modelRun.raw_response.output.findings.find(
    finding => finding.candidate_id === parentCandidateId);
  assert.equal(rawParent.field_support.find(row => row.json_pointer === '/subject')
    .citations[0].source_unit_id, mistypedParentUnitId);
  const assessment = fixture.field_support_assessments.find(
    row => row.candidate_id === parentCandidateId);
  assert.equal(assessment.evidence_state, 'PARTIAL');
  assert.deepEqual(assessment.validation_errors, ['SOURCE_AUDIT_CITATION_OUTSIDE_BATCH']);
  assert.ok(!assessment.field_support.some(row => row.json_pointer === '/subject'));
});

test('recorded source keeps the page break and unlinked notice continuation explicit', () => {
  assert.deepEqual(fixture.source_units.map(unit => unit.source_unit_id), [noticeUnitId,
    'source-unit:f55371a2d6ac7d3eb99850454e8e12c6f415c6b10bd942021bfd2b92a0320ad5',
    'source-unit:7dca039d9374a3497f95b9a818723a466f7c885abc419c743297494d3b17ce3a',
    continuationUnitId]);
  assert.match(fixture.source_units[0].text, /delivered to the corporation in accordance with$/);
  assert.equal(fixture.source_units[1].text, '38');
  assert.equal(fixture.source_units[2].text, 'TABLE OF CONTENTS​');
  assert.match(fixture.source_units[3].text, /^Section 228 of the DGCL\./);
  const notice = fixture.candidates.find(candidate => candidate.candidate_id === noticeCandidateId);
  assert.equal(notice.source_unit_id, noticeUnitId);
  assert.ok(![notice.evidence, ...(notice.supporting_evidence || [])]
    .some(evidence => evidence.source_unit_id === continuationUnitId));
  assert.equal(fixture.existing_unlinked_context_candidate.candidate_id, continuationCandidateId);
  assert.equal(fixture.existing_unlinked_context_candidate.source_unit_id, continuationUnitId);
  const observation = fixture.expected_observations.find(
    row => row.code === 'CROSS_PAGE_CONTINUATION_NOT_LINKED_TO_NOTICE_CANDIDATE');
  assert.equal(observation.candidate_id, noticeCandidateId);
  assert.equal(observation.continuation_source_unit_id, continuationUnitId);
  assert.equal(observation.existing_unlinked_context_candidate_id, continuationCandidateId);
});

test('selected stockholder assessments retain every exact audit evidence reference', () => {
  assert.ok(Array.isArray(fixture.evidence_spans));
  assert.equal(fixture.evidence_spans.length, 6);
  const units = new Map([fixture.parent_source_unit, ...fixture.source_units]
    .map(unit => [unit.source_unit_id, unit]));
  const referenced = new Set(JSON.stringify(fixture.field_support_assessments)
    .match(/candidate-source-audit-evidence:[a-f0-9]{64}/g));
  assert.deepEqual(new Set(fixture.evidence_spans.map(row => row.evidence_span_id)), referenced);
  for (const evidence of fixture.evidence_spans) {
    const unit = units.get(evidence.source_unit_id);
    assert.ok(unit);
    assert.equal(evidence.document_id, unit.document_id);
    assert.ok(evidence.start_byte >= unit.start_byte);
    assert.ok(evidence.end_byte > evidence.start_byte && evidence.end_byte <= unit.end_byte);
    assert.equal(Buffer.from(unit.text).subarray(evidence.start_byte - unit.start_byte,
      evidence.end_byte - unit.start_byte).toString('utf8'), evidence.quotation);
    assert.equal(sha256(evidence.quotation), evidence.quotation_sha256);
    const { evidence_span_id: evidenceId, ...body } = evidence;
    assert.equal(contentId('candidate-source-audit-evidence', body), evidenceId);
  }
});
