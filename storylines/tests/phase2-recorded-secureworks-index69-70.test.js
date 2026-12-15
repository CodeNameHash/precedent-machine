const test = require('node:test');
const assert = require('node:assert/strict');
const index69 = require('./fixtures/phase2-recorded-secureworks-index69.json');
const index70 = require('./fixtures/phase2-recorded-secureworks-index70.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { projectOrdinaryEventAccount } = require('../lib/storylines/ordinary-event-account');
const { projectCandidateSourceAuditIssues }
  = require('../lib/storylines/phase1c-candidate-source-audit');

const fixtures = [index69, index70];
const candidateIds = [
  'candidate:f946a5944751eabb197d21cd543a292181195d4c031f425c0ff260c0f481a2d1',
  'candidate:2117e4d871d8b6ee17822c207d633e98d7eda476b21e9279a6f71d5a30733e23',
];
const batchIds = [
  'candidate-source-audit-batch:166ecf042df884d381586e14e20eec82593b69a27a746c3b5096652753c9588f',
  'candidate-source-audit-batch:61be2990c30c67b9f831b870e919cc3626dd903a6e95e4b69e476ecbee9d0260',
];

function assertCitationIsExactUnique(citation, units) {
  const unit = units.get(citation.source_unit_id);
  assert.ok(unit, `missing cited source unit ${citation.source_unit_id}`);
  const first = unit.text.indexOf(citation.quotation);
  assert.ok(first >= 0, 'citation quotation is absent from source unit');
  assert.equal(unit.text.indexOf(citation.quotation, first + 1), -1,
    'citation quotation is not unique');
}

function assertAllCitationsExact(record, units) {
  for (const support of record.field_support || []) {
    for (const citation of support.citations || []) assertCitationIsExactUnique(citation, units);
  }
  for (const citation of record.concept_fit?.citations || []) {
    assertCitationIsExactUnique(citation, units);
  }
}

function issueProjection(fixture) {
  const candidate = fixture.candidates[0];
  const finding = fixture.audit_findings[0];
  return projectCandidateSourceAuditIssues({
    schema: 'storylines-candidate-source-audit/2.1.0',
    candidates: fixture.candidates,
    field_support_assessments: [{
      candidate_id: candidate.candidate_id,
      evidence_state: 'SUPPORTED',
      source_findings: finding.source_findings,
      validation_errors: [],
      concept_fit: {
        state: finding.concept_fit.state,
        reason: finding.concept_fit.reason,
        evidence_span_ids: [],
      },
      concept_fit_validation_errors: [],
    }],
    audit_proposals: [],
  });
}

test('indices 69 and 70 bind exact target identities, source bytes, and audit citations', () => {
  fixtures.forEach((fixture, fixtureIndex) => {
    assert.equal(fixture.fixture_schema, 'storylines-phase2-recorded-fixture/1.0.0');
    assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
    assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
    assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
    assert.equal(fixture.audit_batch_id, batchIds[fixtureIndex]);
    assert.equal(fixture.candidates.length, 1);
    assert.equal(fixture.candidates[0].candidate_id, candidateIds[fixtureIndex]);
    assert.equal(fixture.audit_findings[0].candidate_id, candidateIds[fixtureIndex]);
    assert.deepEqual(fixture.audit_proposals, []);

    const units = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
    for (const unit of fixture.source_units) {
      assert.equal(sha256(unit.text), unit.text_sha256);
      assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
    }

    const candidate = fixture.candidates[0];
    const identity = Object.fromEntries([
      'concept_id', 'value', 'document_id', 'source_unit_id', 'evidence',
      'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version', 'field_evidence',
    ].map(key => [key, candidate[key]]));
    assert.equal(contentId('candidate', identity), candidate.candidate_id);
    const evidenceBody = Object.fromEntries(Object.entries(candidate.evidence)
      .filter(([key]) => key !== 'evidence_span_id'));
    assert.equal(contentId('evidence-span', evidenceBody), candidate.evidence.evidence_span_id);
    assert.equal(sha256(candidate.evidence.quotation), candidate.evidence.quotation_sha256);
    const evidenceUnit = units.get(candidate.evidence.source_unit_id);
    assert.equal(Buffer.from(evidenceUnit.text).subarray(
      candidate.evidence.start_byte - evidenceUnit.start_byte,
      candidate.evidence.end_byte - evidenceUnit.start_byte).toString('utf8'),
    candidate.evidence.quotation);
    assertAllCitationsExact(fixture.audit_findings[0], units);
  });
});

test('index 69 preserves the counterfactual termination wording without inventing an expiry', () => {
  const candidate = index69.candidates[0];
  assert.deepEqual(candidate.value, {
    agreement_name: 'Merger Agreement',
    right_holder: 'Sophos',
    trigger: 'Dell had failed to execute and deliver the Written Consent',
    deadline: 'the day following the execution of the Merger Agreement',
  });
  assert.match(candidate.evidence.quotation, /would have been permitted/);
  assert.match(candidate.evidence.quotation, /if Dell had failed/);
  assert.equal(Object.hasOwn(candidate.value, 'state'), false);
  assert.equal(Object.hasOwn(candidate.value, 'expiry'), false);
  assert.match(index69.source_units[0].text, /expired upon the delivery of the Written Consent/);
  assert.equal(index69.audit_findings[0].concept_fit.state, 'UNCERTAIN');
  assert.deepEqual(index69.audit_proposals, []);
  assert.equal(projectOrdinaryEventAccount(candidate.concept_id, candidate.value).supported, false);
  assert.deepEqual(issueProjection(index69).candidate_issues, [{
    candidate_id: candidate.candidate_id,
    issue_codes: ['CONCEPT_FIT_UNCERTAIN'],
  }]);
});

test('index 70 preserves the non-exhaustive source and rejects it as a material event', () => {
  const candidate = index70.candidates[0];
  const source = index70.source_units[0].text;
  assert.match(source, /not intended to be exhaustive/);
  assert.match(source, /may not include all of the factors considered by the Board/);
  assert.doesNotMatch(candidate.value.description, /not intended to be exhaustive|may not include all/);
  assert.equal(index70.audit_findings[0].concept_fit.state, 'UNSUPPORTED');
  assert.deepEqual(index70.audit_proposals, []);
  assert.equal(projectOrdinaryEventAccount(candidate.concept_id, candidate.value).supported, true);
  assert.deepEqual(issueProjection(index70).candidate_issues, [{
    candidate_id: candidate.candidate_id,
    issue_codes: ['CONCEPT_FIT_UNSUPPORTED'],
  }]);
});
