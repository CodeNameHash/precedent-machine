const test = require('node:test');
const assert = require('node:assert/strict');
const { createOccurrenceId } = require('../lib/storylines/phase1a-analysis');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { PROCESS_EXTRACTION_PROFILE } = require('../lib/storylines/phase1c-process-profile');

const candidate = { concept_id: 'bid.proposal', document_id: 'document:test',
  source_unit_id: 'source-unit:test', evidence: { verification_state: 'EXACT_UNIQUE_MATCH',
    evidence_span_id: 'evidence-span:test' }, value: { bidder: 'Pfizer', target: 'Metsera',
    proposal_date: '2025-09-21', consideration: '$70 per share', proposal_label: null } };

test('explicit stored 2.0 profile preserves the historical two-argument occurrence ID', () => {
  assert.equal(createOccurrenceId(candidate, '4.0.0'),
    'occurrence:5907c4cf55553fc0d22e812752f4e431322a63b1030cacf20be9f2d6b52dbbe0');
  assert.equal(createOccurrenceId(candidate, '4.0.0', PHASE2_PROCESS_PROFILE),
    createOccurrenceId(candidate, '4.0.0'));
});

test('2.1 proposal characterisation does not change the identity of the underlying event', () => {
  const disclosed = { ...candidate, value: { ...candidate.value,
    source_binding_characterisation: 'non-binding except for confidentiality' } };
  assert.equal(createOccurrenceId(disclosed, '4.0.0', DISCLOSURE_PROCESS_PROFILE),
    createOccurrenceId(candidate, '4.0.0'));
  assert.throws(() => createOccurrenceId(disclosed, '4.0.0'));
  assert.equal(createOccurrenceId({ ...disclosed, value: { ...disclosed.value,
    source_binding_characterisation: null } }, '4.0.0', DISCLOSURE_PROCESS_PROFILE),
  createOccurrenceId(disclosed, '4.0.0', DISCLOSURE_PROCESS_PROFILE));
});

test('explicit mismatched or altered stored profiles are refused for typed occurrence identity', () => {
  assert.throws(() => createOccurrenceId(candidate, '4.0.0', PROCESS_EXTRACTION_PROFILE),
    /OCCURRENCE_IDENTITY_PROFILE_MISMATCH/);
  assert.throws(() => createOccurrenceId(candidate, '3.0.0', PHASE2_PROCESS_PROFILE),
    /OCCURRENCE_IDENTITY_PROFILE_MISMATCH/);
  const changed = structuredClone(DISCLOSURE_PROCESS_PROFILE);
  changed.concepts['bid.proposal'].semantics += ' changed';
  assert.throws(() => createOccurrenceId(candidate, '4.0.0', changed), /PROCESS_PROFILE_UNSUPPORTED/);
});
