const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/phase2-recorded-secureworks-advice.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { isDisclosureProcessValueComplete, validateDisclosureProcessValue }
  = require('../lib/storylines/phase2-disclosure-profile');
const { sha256 } = require('../lib/storylines/utf8-coordinates');

const CANDIDATE_ID = 'candidate:66f124c96ea852c2a9808975f02a523921f06133ad299cace6d38adcfa3aeeb7';
const SOURCE_UNIT_ID = 'source-unit:70bf591026007de4a5d9761bc52026237e490f65c743a0c59e4eaeb0bcacf272';
const AUDIT_FINDING_ID
  = 'recorded-audit-finding:bbafaf77aa2297359a94b0605329556722536f33a9d8bb7f63ca8d0faec18dee';

function assertRecordedAuditFinding(finding) {
  assert.equal(contentId('recorded-audit-finding', finding), AUDIT_FINDING_ID);
}

function assertExactCitation(citation, unit) {
  assert.equal(citation.source_unit_id, SOURCE_UNIT_ID);
  const first = unit.text.indexOf(citation.quotation);
  assert.ok(first >= 0, citation.quotation);
  assert.equal(unit.text.indexOf(citation.quotation, first + 1), -1, citation.quotation);
}

test('recorded SecureWorks advice preserves the exact saved candidate and source bytes', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.equal(fixture.analysis_snapshot_id,
    'analysis-snapshot:d84611f30a07f757028dcb60976819ee0d235c86726f80fbe0f085df9e7d02a0');
  assert.equal(fixture.candidates.length, 1);
  assert.equal(fixture.source_units.length, 1);
  const candidate = fixture.candidates[0];
  const unit = fixture.source_units[0];
  assert.equal(candidate.candidate_id, CANDIDATE_ID);
  assert.equal(candidate.source_unit_id, SOURCE_UNIT_ID);
  assert.equal(unit.source_unit_id, SOURCE_UNIT_ID);
  assert.equal(sha256(unit.text), unit.text_sha256);
  assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
  const identity = Object.fromEntries([
    'concept_id', 'value', 'document_id', 'source_unit_id', 'evidence',
    'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version', 'field_evidence',
  ].map(key => [key, candidate[key]]));
  assert.equal(contentId('candidate', identity), CANDIDATE_ID);
  assert.deepEqual(validateDisclosureProcessValue(candidate.concept_id, candidate.value),
    candidate.value);
  assert.equal(isDisclosureProcessValueComplete(candidate.concept_id, candidate.value), true);
  for (const evidence of [candidate.evidence, ...candidate.supporting_evidence]) {
    const body = Object.fromEntries(Object.entries(evidence)
      .filter(([key]) => key !== 'evidence_span_id'));
    assert.equal(contentId('evidence-span', body), evidence.evidence_span_id);
    assert.equal(sha256(evidence.quotation), evidence.quotation_sha256);
    assert.equal(Buffer.from(unit.text).subarray(evidence.start_byte - unit.start_byte,
      evidence.end_byte - unit.start_byte).toString('utf8'), evidence.quotation);
  }
});

test('recorded SecureWorks advice preserves the exact successful audit result', () => {
  assert.equal(fixture.audit_batch_id,
    'candidate-source-audit-batch:9a30a15a4928ca8e9037b9fba1dfbe5ba628afebb363714595dadcf9cf19a455');
  assert.equal(fixture.audit_request_binding.model_run_id,
    'candidate-source-audit-model-run:2dcc237f9e7e9b1e0d90603be1c7ef005e08e56b8416da6fc65dbd68aa43e6da');
  assert.equal(fixture.audit_request_binding.request_digest,
    'model-request:5ec7197b40709fc193d5ead10a8d6336493d3a2ef48302263211b05d8594fd9b');
  assert.equal(modelRequestDigest(fixture.audit_request),
    fixture.audit_request_binding.request_digest);
  assert.equal(fixture.audit_request.audit_batch_id, fixture.audit_batch_id);
  assert.equal(fixture.audit_request_binding.contract_version,
    'storylines-candidate-source-audit/2.1.0');
  assert.deepEqual(fixture.audit_proposals, []);
  assert.equal(fixture.audit_findings.length, 1);
  const finding = fixture.audit_findings[0];
  assertRecordedAuditFinding(finding);
  assert.equal(finding.candidate_id, CANDIDATE_ID);
  assert.deepEqual(finding.source_findings, []);
  assert.equal(finding.concept_fit.state, 'SUPPORTED');
  assert.deepEqual(finding.field_support.map(row => row.json_pointer), [
    '/advice_date', '/relative_time', '/adviser', '/recipient', '/subject',
    '/disclosed_substance', '/meeting_reference', '/substance_disclosure',
  ]);
  const unit = fixture.source_units[0];
  for (const support of finding.field_support) {
    assert.notEqual(support.origin, 'UNSUPPORTED');
    for (const citation of support.citations) assertExactCitation(citation, unit);
  }
  for (const citation of finding.concept_fit.citations) assertExactCitation(citation, unit);
});

test('recorded SecureWorks advice rejects changes to audit meaning or provenance', () => {
  const mutations = [
    finding => { finding.field_support[0].origin = 'UNSUPPORTED'; },
    finding => { finding.concept_fit.reason = `${finding.concept_fit.reason} Changed.`; },
    finding => { finding.concept_fit.citations[0].quotation += ' Changed.'; },
  ];
  for (const mutate of mutations) {
    const finding = structuredClone(fixture.audit_findings[0]);
    mutate(finding);
    assert.throws(() => assertRecordedAuditFinding(finding));
  }
});
