'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fixture = require('./fixtures/phase2-recorded-metsera-adviser.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { isProcessValueCompleteForProfile } = require('../lib/storylines/process-profile-runtime');

const candidateIds = [
  'candidate:8829bf07902187a553c0d87441349c49881036e4b7f1bf099256fdda9e92af7b',
  'candidate:354e9c0a1059ebd9a46081806a6a141c8da4d57f378a71de9df33b1345516d05',
  'candidate:f6e7d7291ac435cd88e133e8248b74699ec9eee1b6540f472acd37a987d86ad5',
  'candidate:79662fe8564146c2a8dacfc33fe4890e8e8881fd43a8029c7f3741be559fff67',
];
const assessmentHashes = {
  [candidateIds[0]]: '273b85a358fe07f1f35cb1921e913183159a2a881a02130594c66711d1106636',
  [candidateIds[1]]: 'b9bb1bbda3f81271446a152875104b293d2d9a187a873feab78aaa00983b27b4',
  [candidateIds[2]]: '01401ad8fe530d5609fd1927ec6c439f454d89906f5e88ba688cdf8f88a92cdb',
  [candidateIds[3]]: '5b14dcb8b452a7abeb7710b4ddc435d250afe5267e33a52b34b88d3d4661cd42',
};

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function assertEvidenceIdentityAndSlice(evidence, units) {
  const body = Object.fromEntries(Object.entries(evidence).filter(([key]) => key !== 'evidence_span_id'));
  assert.equal(contentId(evidence.evidence_span_id.split(':')[0], body), evidence.evidence_span_id);
  const unit = units.get(evidence.source_unit_id);
  assert.ok(unit, `missing supporting unit ${evidence.source_unit_id}`);
  assert.equal(evidence.document_id, unit.document_id);
  assert.ok(evidence.start_byte >= unit.start_byte);
  assert.ok(evidence.end_byte <= unit.end_byte);
  assert.ok(evidence.end_byte >= evidence.start_byte);
  const quote = Buffer.from(unit.text).subarray(
    evidence.start_byte - unit.start_byte,
    evidence.end_byte - unit.start_byte,
  ).toString('utf8');
  assert.equal(quote, evidence.quotation);
  assert.equal(sha256(quote), evidence.quotation_sha256);
}

test('recorded authority is exact and does not claim full-request reconstruction or adjudication', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.equal(fixture.identity_scope.request, 'RECORDED_AUDIT_RUN_IDENTITY_ONLY_FULL_REQUEST_NOT_INCLUDED');
  assert.equal(fixture.identity_scope.snapshot, 'RECORDED_SNAPSHOT_IDENTITY_ONLY_FULL_SNAPSHOT_NOT_INCLUDED');
  assert.equal(fixture.audit_run_identity.audit_run_id,
    'candidate-source-audit-run:9afa778b2dc0ff3ad1c4b01d04bba0f366140dc3cc1de28f159ebfeba6b5d4a0');
  assert.equal(fixture.snapshot_identity.analysis_snapshot_id,
    'analysis-snapshot:91ac1ca117e72130667d55544a2698bd36c221064c950fd9de5cf3e7dd3f0d4b');
  assert.equal(fixture.audit_identity.candidate_source_audit_id,
    'candidate-source-audit:f344841affcd77e35906c4fbe5f0673dfa55f5ed7bc0b353b936324bf5b9306c');
  assert.equal(fixture.audit_identity.base_analysis_snapshot_id,
    fixture.snapshot_identity.analysis_snapshot_id);
});

test('four exact candidate and evidence identities remain complete under the saved profile', () => {
  assert.deepEqual(fixture.candidates.map(row => row.candidate_id), candidateIds);
  for (const candidate of fixture.candidates) {
    const identity = Object.fromEntries([
      'concept_id', 'value', 'document_id', 'source_unit_id', 'evidence',
      'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version', 'field_evidence',
    ].map(key => [key, candidate[key]]));
    assert.equal(contentId('candidate', identity), candidate.candidate_id);
    assert.equal(isProcessValueCompleteForProfile(
      fixture.snapshot_identity.extraction_profile, candidate.concept_id, candidate.value,
    ), true);
  }
  const opinions = fixture.candidates.filter(row => row.concept_id === 'adviser.opinion');
  assert.equal(opinions.length, 2);
  assert.ok(opinions.every(row => row.value.delivery_state === 'EXPRESSLY_DELIVERED'
    && row.value.opinion_form === 'ORAL_CONFIRMED_IN_WRITING'
    && row.value.written_opinion_date === 'September 21, 2025'));
});

test('candidate and audit evidence derive from all included supporting source bytes', () => {
  const units = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  for (const unit of fixture.source_units) {
    assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
    assert.equal(sha256(unit.text), unit.text_sha256);
  }
  for (const candidate of fixture.candidates) {
    assertEvidenceIdentityAndSlice(candidate.evidence, units);
    for (const evidence of candidate.supporting_evidence || []) {
      assertEvidenceIdentityAndSlice(evidence, units);
    }
  }
  for (const evidence of fixture.audit_evidence_spans) assertEvidenceIdentityAndSlice(evidence, units);
  const referenced = new Set();
  for (const finding of fixture.saved_audit_assessments) {
    for (const support of finding.field_support) {
      for (const id of support.evidence_span_ids) referenced.add(id);
    }
    for (const id of finding.concept_fit.evidence_span_ids) referenced.add(id);
  }
  const included = new Set(fixture.audit_evidence_spans.map(row => row.evidence_span_id));
  for (const id of referenced) assert.ok(included.has(id), `missing audit evidence ${id}`);
});

test('saved machine audit assessments stay pinned without implying source acceptance', () => {
  assert.deepEqual(fixture.saved_audit_assessments.map(row => row.candidate_id), candidateIds);
  for (const finding of fixture.saved_audit_assessments) {
    assert.equal(sha256(canonical(finding)), assessmentHashes[finding.candidate_id]);
    assert.equal(finding.evidence_state, 'SUPPORTED');
    assert.equal(finding.concept_fit.state, 'SUPPORTED');
    assert.deepEqual(finding.source_findings, []);
    assert.deepEqual(finding.validation_errors, []);
    assert.deepEqual(finding.concept_fit_validation_errors, []);
  }
  assert.deepEqual(fixture.audit_proposals, []);
  assert.deepEqual(fixture.candidate_issues, []);
});


test('root source review preserves recorded negative cautions without repair or acceptance', () => {
  const review = fixture.root_source_review;
  assert.equal(review.review_state, 'RECORDED_CAUTION_NOT_REPAIR_OR_ACCEPTANCE');
  assert.equal(review.machine_audit_support_is_source_acceptance, false);
  assert.deepEqual(review.cautions.map(row => [row.candidate_id, row.json_pointer, row.code]), [
    [candidateIds[3], '/currency', 'SOURCE_SUPPORT_NOT_ESTABLISHED'],
    [candidateIds[1], '/opinion_date', 'AUDIT_FIELD_ORIGIN_LESS_CLEAN'],
  ]);
  assert.match(review.cautions[0].assessment, /do not establish.*USD/);
  assert.match(review.cautions[0].effect, /negative source-review example/);
  assert.match(review.cautions[1].assessment, /full meeting context/);
  assert.ok(review.cautions.every(row => /Preserve the recorded candidate and saved machine assessment unchanged/.test(row.effect)));
});
