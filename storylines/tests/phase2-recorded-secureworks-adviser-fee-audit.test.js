'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');

const { contentId } = require('../lib/storylines/phase0-analysis');

const fixturePath = process.env.STORYLINES_SECUREWORKS_ADVISER_FEE_FIXTURE
  || path.join(__dirname, 'fixtures/phase2-recorded-secureworks-adviser-fee-audit.json');
const lateFixturePath = process.env.STORYLINES_SECUREWORKS_LATE_ADVISER_FIXTURE
  || path.join(__dirname, 'fixtures/phase2-recorded-secureworks-late-adviser.json');
const fixture = require(fixturePath);
const lateFixture = require(lateFixturePath);

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function candidateIdentity(candidate) {
  return {
    concept_id: candidate.concept_id,
    value: candidate.value,
    document_id: candidate.document_id,
    source_unit_id: candidate.source_unit_id,
    evidence: candidate.evidence,
    producer_model_run_id: candidate.producer_model_run_id,
    extraction_profile_id: candidate.extraction_profile_id,
    extraction_profile_version: candidate.extraction_profile_version,
    field_evidence: candidate.field_evidence
  };
}

function evidenceIdentity(evidence) {
  const { evidence_span_id: ignored, ...identity } = evidence;
  return identity;
}

function assertExactEvidence(evidence, sources) {
  const source = sources.get(evidence.source_unit_id);
  assert.ok(source);
  assert.equal(evidence.document_id, source.document_id);
  assert.ok(evidence.start_byte >= source.start_byte);
  assert.ok(evidence.end_byte > evidence.start_byte && evidence.end_byte <= source.end_byte);
  assert.equal(Buffer.from(source.text).subarray(evidence.start_byte - source.start_byte,
    evidence.end_byte - source.start_byte).toString('utf8'), evidence.quotation);
  assert.equal(sha256(evidence.quotation), evidence.quotation_sha256);
}

function citations(value, output = []) {
  if (Array.isArray(value)) value.forEach(item => citations(item, output));
  else if (value && typeof value === 'object') {
    if (typeof value.source_unit_id === 'string' && typeof value.quotation === 'string') {
      output.push(value);
    }
    Object.values(value).forEach(item => citations(item, output));
  }
  return output;
}

test('recorded SecureWorks fee rows preserve exact source and content identities', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.equal(fixture.saved_model_material_scope,
    'SELECTED_FINDINGS_ONLY_NOT_COMPLETE_REQUEST_OR_RESPONSE_REPLAY');
  const sources = new Map(fixture.source_units.map(source => [source.source_unit_id, source]));
  assert.equal(sources.size, 4);
  for (const source of sources.values()) {
    assert.equal(Buffer.byteLength(source.text), source.end_byte - source.start_byte);
    assert.equal(sha256(source.text), source.text_sha256);
  }
  assert.equal(fixture.candidates.length, 6);
  for (const candidate of fixture.candidates) {
    assert.equal(candidate.candidate_id, contentId('candidate', candidateIdentity(candidate)));
    assert.ok(sources.has(candidate.source_unit_id));
    for (const evidence of [candidate.evidence, ...(candidate.supporting_evidence || [])]) {
      assert.equal(evidence.evidence_span_id, contentId('evidence-span', evidenceIdentity(evidence)));
      assertExactEvidence(evidence, sources);
    }
  }
  for (const evidence of fixture.evidence_spans) {
    assert.equal(evidence.evidence_span_id,
      contentId('candidate-source-audit-evidence', evidenceIdentity(evidence)));
    assertExactEvidence(evidence, sources);
  }
});

test('selected recorded findings and assessments retain their exact candidate and quotation links', () => {
  const candidates = new Map(fixture.candidates.map(candidate => [candidate.candidate_id, candidate]));
  const sources = new Map(fixture.source_units.map(source => [source.source_unit_id, source]));
  const evidence = new Map(fixture.evidence_spans.map(row => [row.evidence_span_id, row]));
  const selectedFindings = fixture.saved_audit_findings.flatMap(record => record.findings);
  assert.equal(selectedFindings.length, candidates.size);
  assert.deepEqual(new Set(selectedFindings.map(row => row.candidate_id)), new Set(candidates.keys()));
  for (const finding of selectedFindings) {
    assert.ok(candidates.has(finding.candidate_id));
    for (const citation of citations(finding)) {
      assert.ok(sources.get(citation.source_unit_id).text.includes(citation.quotation));
    }
  }
  assert.equal(fixture.field_support_assessments.length, candidates.size);
  assert.deepEqual(new Set(fixture.field_support_assessments.map(row => row.candidate_id)),
    new Set(candidates.keys()));
  for (const assessment of fixture.field_support_assessments) {
    const candidate = candidates.get(assessment.candidate_id);
    assert.ok(candidate);
    assert.equal(assessment.candidate_evidence_span_id, candidate.evidence.evidence_span_id);
    const linkedIds = [
      ...assessment.field_support.flatMap(row => row.evidence_span_ids),
      ...(assessment.concept_fit?.evidence_span_ids || []),
      ...assessment.source_findings.flatMap(row => row.evidence_span_ids || [])
    ];
    linkedIds.forEach(id => assert.ok(evidence.has(id), id));
  }
});

test('recorded audit retains known currency and payment-condition defects', () => {
  const currency = fixture.field_support_assessments.map(assessment => ({
    candidate_id: assessment.candidate_id,
    ...assessment.field_support.find(row => row.json_pointer === '/currency')
  }));
  assert.equal(currency.filter(row => row.origin === 'UNSUPPORTED').length, 4);
  assert.equal(currency.filter(row => row.origin === 'CANDIDATE_QUOTATION').length, 2);
  assert.deepEqual(new Set(currency.map(row => row.origin)),
    new Set(['UNSUPPORTED', 'CANDIDATE_QUOTATION']));

  const piperEstimate = fixture.candidates.find(candidate =>
    candidate.candidate_id === 'candidate:9427ca6adb18ebe7e2ff7b8595326f0448d3558060a87376a44f18116a2d5512');
  assert.equal(piperEstimate.value.amount, '6500000');
  assert.equal(piperEstimate.value.formula, null);
  assert.ok(piperEstimate.value.payment_conditions
    .includes('Currently estimated to be approximately $6.5 million.'));

  const morgan = fixture.candidates.find(candidate =>
    candidate.candidate_id === 'candidate:9bba149c2b743df9a7ca5adacb9c8cbcba24a4428763f006677bf8ca49742090');
  assert.ok(morgan.value.payment_conditions
    .includes('Approximately $1.0 million was earned following delivery of the opinion.'));
  assert.deepEqual(fixture.preservation_constraints, [{
    code: 'PRESERVE_EARNED_NOT_PAID',
    candidate_ids: [morgan.candidate_id],
    detail: 'The saved value correctly states that approximately $1.0 million was earned following opinion delivery. Do not change this to paid.'
  }]);

  for (const id of [
    'candidate:a2662590a0d8ffd8b1fe5ca42df219b4d2cc3d42cb70a6e0b791efdecbc34e42',
    'candidate:0f26e25c50e8775fbcc7419e9089e41d7526e7f30aef4a810c96e1c90a535e9a'
  ]) assert.equal(fixture.candidates.find(candidate => candidate.candidate_id === id).value.amount, null);
});

test('overlapping late-adviser snapshot projections and candidate rows remain exact', () => {
  const sourceIds = new Set(fixture.source_units.map(source => source.source_unit_id));
  const candidateIds = new Set(fixture.candidates.map(candidate => candidate.candidate_id));
  const overlappingSources = lateFixture.source_units.filter(source => sourceIds.has(source.source_unit_id));
  const overlappingCandidates = lateFixture.candidates.filter(candidate => candidateIds.has(candidate.candidate_id));
  assert.equal(overlappingSources.length, 2);
  assert.equal(overlappingCandidates.length, 3);
  for (const source of overlappingSources) {
    const selected = fixture.source_units.find(row => row.source_unit_id === source.source_unit_id);
    const snapshotFields = ['source_unit_id', 'document_id', 'start_byte', 'end_byte',
      'text_sha256', 'text'];
    assert.deepEqual(Object.keys(selected).sort(), [...snapshotFields].sort());
    assert.deepEqual(Object.fromEntries(snapshotFields.map(field => [field, selected[field]])),
      Object.fromEntries(snapshotFields.map(field => [field, source[field]])));
    assert.deepEqual(Object.keys(source).filter(key => !snapshotFields.includes(key)).sort(),
      ['paragraph_ref', 'range_ref']);
    assert.ok(source.paragraph_ref);
    assert.ok(source.range_ref);
  }
  for (const candidate of overlappingCandidates) {
    assert.deepEqual(fixture.candidates.find(row => row.candidate_id === candidate.candidate_id), candidate);
  }
});
