const test = require('node:test');
const assert = require('node:assert/strict');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { verifyQuotation } = require('../lib/storylines/phase1a-analysis');
const {
  SAME_UNIT_SOURCE_ANCHOR_VERSION,
  normaliseSameUnitSourceAnchors
} = require('../lib/storylines/process-same-unit-source-anchor');

const unit = { document_id: 'document:one', source_unit_id: 'source-unit:one', start_byte: 100,
  text: 'The engagement letter with BofA Securities was executed. BofA earned a fee.' };
const profile = { ...structuredClone(PHASE2_PROCESS_PROFILE),
  same_unit_source_anchor_version: SAME_UNIT_SOURCE_ANCHOR_VERSION };

function target(quotation = 'The engagement letter with BofA Securities was executed.') {
  return { concept_id: 'adviser.engagement', quotation, value: {} };
}

function owner(anchor = 'engagement letter with BofA Securities') {
  return { concept_id: 'adviser.fee', quotation: 'BofA earned a fee.', value: {
    engagement_reference: { kind: 'SOURCE_ANCHOR', concept_id: 'adviser.engagement',
      quotation: anchor }
  } };
}

test('a contained exact anchor resolves to one other verified candidate primary span', () => {
  const proposals = [owner(), target()];
  const before = structuredClone(proposals);
  const result = normaliseSameUnitSourceAnchors({ profile,
    proposals, unit, verifyQuotation });
  assert.deepEqual(proposals, before);
  assert.equal(result.proposals[0].value.engagement_reference.quotation, proposals[1].quotation);
  assert.deepEqual(result.derivations, [{ owner_index: 0, field: 'engagement_reference',
    reference_index: null, concept_id: 'adviser.engagement',
    original_anchor: verifyQuotation(unit, 'engagement letter with BofA Securities'),
    target_primary_evidence: verifyQuotation(unit, proposals[1].quotation),
    version: SAME_UNIT_SOURCE_ANCHOR_VERSION }]);
  assert.deepEqual(result.issues, []);
});

test('proposal order does not change contained-anchor resolution', () => {
  const proposals = [target(), owner()];
  const result = normaliseSameUnitSourceAnchors({ profile,
    proposals, unit, verifyQuotation });
  assert.equal(result.proposals[1].value.engagement_reference.quotation, proposals[0].quotation);
  assert.equal(result.derivations[0].owner_index, 1);
});

test('an equal exact anchor resolves through the same explicit rule', () => {
  const proposals = [owner(target().quotation), target()];
  const result = normaliseSameUnitSourceAnchors({ profile,
    proposals, unit, verifyQuotation });
  assert.equal(result.proposals[0].value.engagement_reference.quotation, target().quotation);
  assert.equal(result.derivations.length, 1);
  assert.deepEqual(result.issues, []);
});

test('ambiguous, wrong-concept, outside-span and self anchors remain unresolved with exact reasons', () => {
  const cases = [
    { proposals: [owner(), target(), target()], reason: 'AMBIGUOUS_REFERENCE' },
    { proposals: [{ ...owner(), value: { engagement_reference: { kind: 'SOURCE_ANCHOR',
      concept_id: 'meeting.occurrence', quotation: 'engagement letter with BofA Securities' } } },
    target()], reason: 'WRONG_REFERENCE_CONCEPT' },
    { proposals: [owner('BofA earned a fee'), target()], reason: 'UNAVAILABLE_REFERENCE' },
    { proposals: [{ concept_id: 'contact.event', quotation: target().quotation, value: {
      related_event_references: [{ kind: 'SOURCE_ANCHOR', concept_id: 'contact.event',
        quotation: 'engagement letter with BofA Securities' }]
    } }],
      reason: 'SELF_REFERENCE' }
  ];
  for (const item of cases) {
    const result = normaliseSameUnitSourceAnchors({ profile,
      proposals: item.proposals, unit, verifyQuotation });
    assert.deepEqual(result.derivations, []);
    assert.equal(result.issues[0].reason, item.reason);
  }
});

test('one exact target and one containing target stay ambiguous and suppress the failed anchor', () => {
  const localUnit = { ...unit,
    text: 'The engagement letter with BofA Securities was executed and later amended. BofA earned a fee.' };
  const exact = target('engagement letter with BofA Securities');
  const containing = target('The engagement letter with BofA Securities was executed and later amended.');
  const result = normaliseSameUnitSourceAnchors({ profile,
    proposals: [owner('engagement letter with BofA Securities'), exact, containing],
    unit: localUnit, verifyQuotation });
  assert.equal(result.proposals[0].value.engagement_reference, null);
  assert.deepEqual(result.derivations, []);
  assert.equal(result.issues[0].reason, 'AMBIGUOUS_REFERENCE');
  assert.deepEqual(result.issues[0].original_reference,
    owner('engagement letter with BofA Securities').value.engagement_reference);
});

test('the owner counts as a competing same-concept containment match', () => {
  const localUnit = { ...unit, text: 'The parties called and discussed the sale process.' };
  const reference = { kind: 'SOURCE_ANCHOR', concept_id: 'contact.event', quotation: 'The parties called' };
  const targetProposal = { concept_id: 'contact.event', quotation: reference.quotation,
    value: { related_event_references: [] } };
  const ownerProposal = { concept_id: 'contact.event', quotation: localUnit.text,
    value: { related_event_references: [reference] } };
  const result = normaliseSameUnitSourceAnchors({ profile,
    proposals: [targetProposal, ownerProposal], unit: localUnit, verifyQuotation });
  assert.deepEqual(result.proposals[1].value.related_event_references, []);
  assert.equal(result.issues[0].reference_index, 0);
  assert.equal(result.issues[0].reason, 'AMBIGUOUS_REFERENCE');
});

test('the deep resolver refuses use without the exact opt-in version', () => {
  assert.throws(() => normaliseSameUnitSourceAnchors({ profile: PHASE2_PROCESS_PROFILE,
    proposals: [owner(), target()], unit, verifyQuotation }),
  /PROCESS_SAME_UNIT_SOURCE_ANCHOR_NOT_ENABLED/);
});
