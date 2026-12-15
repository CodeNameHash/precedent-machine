const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/phase2-recorded-secureworks-interest.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { validatePhase2ProcessValue } = require('../lib/storylines/phase2-process-profile');

test('recorded SecureWorks disclosed interest preserves null date and exact byte evidence', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.analysis_snapshot_id,
    'analysis-snapshot:d7e32567e1160bb0a8ce9e586c99493054063621f8874c528323f481562a85b3');
  const { candidate, source_unit: unit } = fixture;
  assert.equal(candidate.candidate_id,
    'candidate:07b5c6a87907969bfec21576654cbbce3b802f562679e5724210dde774631ec8');
  assert.equal(candidate.source_unit_id, unit.source_unit_id);
  const identity = Object.fromEntries(['concept_id', 'value', 'document_id', 'source_unit_id',
    'evidence', 'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version',
    'field_evidence'].map(key => [key, candidate[key]]));
  assert.equal(contentId('candidate', identity), candidate.candidate_id);
  assert.equal(candidate.value.disclosure_date, null);
  assert.match(candidate.value.interested_person, /^some of the Company/);
  assert.match(candidate.value.interest_description, /including those resulting from employment and compensation arrangements/);
  assert.deepEqual(validatePhase2ProcessValue(candidate.concept_id, candidate.value), candidate.value);
  assert.equal(sha256(unit.text), unit.text_sha256);
  assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
  assert.equal(candidate.document_id, unit.document_id);
  assert.equal(candidate.evidence.document_id, unit.document_id);
  assert.equal(candidate.evidence.source_unit_id, unit.source_unit_id);
  const evidence = candidate.evidence;
  const { evidence_span_id: evidenceId, ...evidenceBody } = evidence;
  assert.equal(contentId('evidence-span', evidenceBody), evidenceId);
  assert.ok(evidence.start_byte >= unit.start_byte);
  assert.ok(evidence.end_byte > evidence.start_byte && evidence.end_byte <= unit.end_byte);
  assert.equal(Buffer.from(unit.text).subarray(evidence.start_byte - unit.start_byte,
    evidence.end_byte - unit.start_byte).toString('utf8'), evidence.quotation);
  assert.equal(sha256(evidence.quotation), evidence.quotation_sha256);
});
