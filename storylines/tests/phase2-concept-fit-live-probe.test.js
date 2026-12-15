const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fixture = require('./fixtures/phase2-concept-fit-live-probe.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { deriveCandidateSourceAuditOutput } = require('../lib/storylines/phase1c-candidate-source-audit-format');
const { validateCandidateSourceAuditOutput } = require('../lib/storylines/phase1c-candidate-source-audit');

test('recorded live concept-fit response distinguishes recurring events from literal source support', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_NOT_QUALIFICATION');
  const rawDigest = crypto.createHash('sha256').update(JSON.stringify(fixture.raw_output)).digest('hex');
  assert.equal(rawDigest, 'c456d58b5908436b46d7609c6ca101a55195ee7f5a9490a68a22d8fd26c75a7d');
  assert.equal(rawDigest, fixture.raw_output_sha256);
  const { audit_batch_id: batchId, ...batchBody } = fixture.batch;
  assert.equal(batchId, contentId('candidate-source-audit-batch', batchBody));
  const derived = deriveCandidateSourceAuditOutput({ batch: fixture.batch,
    raw_output: fixture.raw_output, output_contract_version: fixture.output_contract_version,
    output_contract_digest: fixture.output_contract_digest });
  const validated = validateCandidateSourceAuditOutput({ batch: fixture.batch, output: derived.output });
  assert.equal(validated.findings.length, 6);
  for (const finding of validated.findings) {
    assert.deepEqual(finding.validation_errors, []);
    assert.deepEqual(finding.concept_fit_validation_errors, []);
  }
  const recurringContact = validated.findings.find(row => row.candidate_id
    === 'candidate:30b9a7e00c96680a04f3d84c7f3cc293fa32c0294ab813428974eaba917ac0a8');
  const recurringReview = validated.findings.find(row => row.candidate_id
    === 'candidate:35ee20fa6fba55138b00d1cfa7b6c1a27c874c4ceebc047e24f0fa4176d7dc57');
  assert.equal(recurringContact.concept_fit.state, 'UNSUPPORTED');
  assert.equal(recurringReview.concept_fit.state, 'UNSUPPORTED');
  assert.equal(recurringContact.evidence_state, 'SUPPORTED');
  assert.equal(recurringReview.evidence_state, 'SUPPORTED');
  assert.equal(recurringContact.field_support.find(row => row.json_pointer === '/subject').origin,
    'SAME_UNIT_CONTEXT');
  assert.equal(recurringContact.field_support.find(row => row.json_pointer === '/actors/1').origin,
    'SAME_UNIT_CONTEXT');
  const states = validated.findings.map(row => row.concept_fit.state);
  assert.equal(states.filter(state => state === 'UNSUPPORTED').length, 4);
  assert.equal(states.filter(state => state === 'UNCERTAIN').length, 1);
  assert.equal(states.filter(state => state === 'SUPPORTED').length, 1);
});
