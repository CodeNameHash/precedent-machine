const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/phase2-recorded-secureworks-index54.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');

const candidateIds = [
  'candidate:08a9350d35f59fa6e29684e4f3817d93e9c6349481afd1e1f6d0412a50508834',
  'candidate:fefdfc940af8f8982d8975258b94685169b927d1a256c55478e08ca611290499',
  'candidate:ccc3ac2e70e0a6b554eab45edafa422c7f29a15396a6e095cdbddfa021cbadb4',
];

function assertCitationIsExactUnique(citation, units) {
  const unit = units.get(citation.source_unit_id);
  assert.ok(unit, `missing cited source unit ${citation.source_unit_id}`);
  const first = unit.text.indexOf(citation.quotation);
  assert.ok(first >= 0, 'citation quotation is absent from source unit');
  assert.equal(unit.text.indexOf(citation.quotation, first + 1), -1, 'citation quotation is not unique');
  const start = unit.start_byte + Buffer.byteLength(unit.text.slice(0, first));
  const end = start + Buffer.byteLength(citation.quotation);
  assert.equal(Buffer.from(unit.text).subarray(start - unit.start_byte, end - unit.start_byte).toString('utf8'), citation.quotation);
}

function assertAllCitationsExact(record, units) {
  for (const support of record.field_support || []) {
    for (const citation of support.citations || []) assertCitationIsExactUnique(citation, units);
  }
  for (const citation of record.concept_fit?.citations || []) assertCitationIsExactUnique(citation, units);
}

test('index54 fixture binds candidates, source bytes and audit batch', () => {
  assert.deepEqual(fixture.candidates.map(candidate => candidate.candidate_id), candidateIds);
  assert.equal(fixture.audit_batch_id, 'candidate-source-audit-batch:fd7dd8241551406d3216b81f557c9649c9343c130de8c4f2cf0023e53e9a06d1');
  const units = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  for (const unit of fixture.source_units) {
    assert.equal(sha256(unit.text), unit.text_sha256);
    assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
  }
  for (const candidate of fixture.candidates) {
    const identity = Object.fromEntries([
      'concept_id', 'value', 'document_id', 'source_unit_id', 'evidence',
      'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version', 'field_evidence',
    ].map(key => [key, candidate[key]]));
    assert.equal(contentId('candidate', identity), candidate.candidate_id);
    for (const evidence of [candidate.evidence, ...(candidate.supporting_evidence || [])]) {
      const unit = units.get(evidence.source_unit_id);
      assert.ok(unit);
      const evidenceBody = Object.fromEntries(Object.entries(evidence).filter(([key]) => key !== 'evidence_span_id'));
      assert.equal(contentId('evidence-span', evidenceBody), evidence.evidence_span_id);
      assert.equal(Buffer.from(unit.text).subarray(evidence.start_byte - unit.start_byte, evidence.end_byte - unit.start_byte).toString('utf8'), evidence.quotation);
      assert.equal(sha256(evidence.quotation), evidence.quotation_sha256);
    }
  }
});

test('raw index54 findings and proposals retain exact unique citations', () => {
  const units = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  for (const finding of fixture.audit_findings) assertAllCitationsExact(finding, units);
  for (const proposal of fixture.audit_proposals) assertAllCitationsExact(proposal, units);
});

test('raw index54 proposal remains separate from original', () => {
  const original = fixture.candidates[0].value;
  const proposal = fixture.audit_proposals.find(item => item.candidate_id === candidateIds[0]);
  assert.equal(original.disclosed_substance, null);
  assert.equal(original.substance_disclosure, 'ADVICE_REPORTED_ONLY');
  assert.equal(proposal.proposal_kind, 'NORMALISED_CANDIDATE_VALUE');
  assert.equal(proposal.proposed_value.substance_disclosure, 'SUBSTANCE_STATED');
  assert.match(proposal.proposed_value.disclosed_substance, /As of October 20, 2024.*Merger consideration was fair/);
  assert.notDeepEqual(proposal.proposed_value, original);
});
