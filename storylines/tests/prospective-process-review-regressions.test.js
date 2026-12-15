'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { CLARIFIED_PROCESS_PROFILE: clarified, validateClarifiedProcessValue,
  isClarifiedProcessValueComplete } = require('../lib/storylines/phase2-clarified-profile');
const { AGGREGATE_PROCESS_PROFILE: aggregate, CONCEPT, validateAggregateProcessValue }
  = require('../lib/storylines/phase2-aggregate-process-profile');
const { DISCLOSURE_PROCESS_PROFILE: historical } = require('../lib/storylines/phase2-disclosure-profile');
const { processOccurrenceProjectionForProfile } = require('../lib/storylines/process-profile-runtime');
const { validateProcessValueForProfile } = require('../lib/storylines/process-profile-runtime');
const { CHECKED_PROPOSAL_RESPONSE_PROFILE } = require('../lib/storylines/phase2-checked-proposal-response-profile');

test('non-response Board decisions retain nullable response fields without inventing proposal rejection', () => {
  const value = { ...blank(CHECKED_PROPOSAL_RESPONSE_PROFILE, 'governance.decision'),
    decision_date: 'November 3, 2019', decision_body: 'the Board',
    decision_action: 'Consider authorisation of Goldman Sachs’ engagement at a subsequent meeting',
    subject: 'Goldman Sachs’ engagement',
    conditions: ['The terms of Goldman Sachs’ engagement were still being negotiated'] };
  assert.equal(value.proposal_response_category, null);
  assert.equal(value.proposal_response_stated_reason, null);
  assert.deepEqual(validateProcessValueForProfile(CHECKED_PROPOSAL_RESPONSE_PROFILE,
    'governance.decision', value), value);
  assert.deepEqual(value.related_event_references, []);
});

function blank(profile, concept) {
  return Object.fromEntries(Object.entries(profile.concepts[concept].value_schema)
    .map(([key, schema]) => [key, schema.type.endsWith('_array') ? [] : null]));
}
function briefing() {
  return { ...blank(clarified, 'adviser.advice'), advice_date: '2020-10-23',
    adviser: 'Qatalyst Partners', recipient: 'Inphi Board',
    subject: 'Status of due diligence investigations', disclosed_substance: null,
    substance_disclosure: 'ADVICE_REPORTED_ONLY', occurrence_scope: 'INDIVIDUAL_EVENT',
    attribution_mode: 'ADVISER_ONLY' };
}

test('prospective briefing validity is separate from substantive completeness and source truth', () => {
  const value = briefing();
  assert.deepEqual(validateClarifiedProcessValue('adviser.advice', value), value);
  assert.equal(isClarifiedProcessValueComplete('adviser.advice', value), false);
  assert.throws(() => validateClarifiedProcessValue('adviser.advice', {
    ...value, disclosed_substance: 'The proposal should be accepted'
  }));
  assert.throws(() => validateClarifiedProcessValue('adviser.advice', {
    ...value, substance_disclosure: 'SUBSTANCE_STATED'
  }));
  const substantive = { ...value, substance_disclosure: 'SUBSTANCE_STATED',
    disclosed_substance: 'Subject to the stated assumptions, the consideration was fair to the specified holders.' };
  assert.equal(isClarifiedProcessValueComplete('adviser.advice', substantive), true);
  assert.match(clarified.concepts['adviser.advice'].semantics, /Professional briefings may be ADVICE_REPORTED_ONLY/);
  assert.match(clarified.concepts['adviser.advice'].semantics, /not the fact that advice was given or its topic/);
  // Structural completeness does not independently verify this synthetic conclusion.
  assert.equal(historical.version, '2.1.0');
  assert.equal(Object.hasOwn(historical.concepts['adviser.advice'].value_schema, 'occurrence_scope'), false);
});

test('prospective recurring activity remains an undated summary with unknown count, not a contact event', () => {
  const value = { activity_kind: 'DILIGENCE', activity_description: 'Multiple due diligence discussions and exchanges',
    reported_count: null, count_unit: 'CONTACTS', count_qualifier: 'UNKNOWN',
    period: 'from time to time', known_participants: [], conditions: [] };
  assert.deepEqual(validateAggregateProcessValue(CONCEPT, value), value);
  assert.equal(processOccurrenceProjectionForProfile(aggregate, { concept_id: CONCEPT, value }).event_anchor, null);
  assert.throws(() => validateAggregateProcessValue('contact.event', value));
  for (const patch of [{ reported_count: 1 }, { count_qualifier: 'EXACT' },
    { event_date: '2020-10-23' }, { known_participants: ['A', 'A'] }]) {
    assert.throws(() => validateAggregateProcessValue(CONCEPT, { ...value, ...patch }));
  }
  const recurring = { ...briefing(), advice_date: null, relative_time: 'from time to time',
    occurrence_scope: 'RECURRING_ACTIVITY' };
  assert.deepEqual(validateClarifiedProcessValue('adviser.advice', recurring), recurring);
  assert.throws(() => validateClarifiedProcessValue('adviser.advice', { ...recurring, advice_date: '2020-10-23' }));
  assert.equal(historical.concepts[CONCEPT], undefined);
  assert.match(aggregate.concepts[CONCEPT].semantics, /not an individual event/);
  assert.match(aggregate.concepts[CONCEPT].semantics, /not an inferred date/);
});

const retained = path.resolve(__dirname, '../.extract-runs/inphi-full-source-review-20261019/reported-adviser-update-comparison.json');
const taleo = path.resolve(__dirname, '../.extract-runs/taleo-candidate-review-20261019-v3/snapshot.json');
test('prospective advice reclassification preserves separately attributed third-party positions and report timing',
  { skip: !fs.existsSync(taleo) }, () => {
    const bytes = fs.readFileSync(taleo), snapshot = JSON.parse(bytes);
    const original = snapshot.candidates.find(c => c.candidate_id ===
      'candidate:e15b79b0f0575e541b305b68a462f71b06510f7f95a9172f9fe4f37deae5550b');
    const quotation = 'Representatives of Qatalyst Partners reported that, after initial meetings, Party D and Party B had declined to pursue transaction discussions with Taleo at this time.';
    assert.equal(original.evidence.quotation, quotation);
    assert.equal(original.value.substance_disclosure, 'SUBSTANCE_STATED');
    const prospective = { ...original.value, disclosed_substance: null, substance_disclosure: 'ADVICE_REPORTED_ONLY' };
    assert.deepEqual(validateClarifiedProcessValue('adviser.advice', prospective), prospective);
    assert.equal(isClarifiedProcessValueComplete('adviser.advice', prospective), false);
    assert.equal(prospective.adviser, 'Qatalyst Partners');
    assert.equal(prospective.advice_date, 'January 13, 2012');
    for (const [id, party] of [
      ['candidate:81eaad72eaba900e33c972dad9eea8369a6de2ec6756c742057773d4b9a4c301', 'Party D'],
      ['candidate:86c1d7691a2dd0b48084dca6242aa919eea5429c028ef87d06aabb44d00d3b8e', 'Party B']
    ]) {
      const row = snapshot.candidates.find(c => c.candidate_id === id);
      assert.equal(row.concept_id, 'negotiation.event');
      assert.equal(row.value.position_owner, party);
      assert.equal(row.value.negotiation_date, null);
      assert.equal(row.value.relative_time, 'After initial meetings, before the January 13, 2012 board report');
      assert.equal(row.value.disclosed_position, 'Declined to pursue transaction discussions with Taleo at this time.');
      assert.deepEqual(row.value.conditions, ['at this time']);
      assert.equal(row.evidence.quotation, quotation);
      assert.deepEqual(validateClarifiedProcessValue(row.concept_id, row.value), row.value);
    }
    assert.deepEqual(fs.readFileSync(taleo), bytes);
  });
test('retained six briefing cases can be tested prospectively without changing historical findings',
  { skip: !fs.existsSync(retained) }, () => {
    const bytes = fs.readFileSync(retained);
    const packet = JSON.parse(bytes);
    assert.equal(packet.cases.length, 6);
    assert.equal(packet.acceptance, false);
    assert.equal(packet.qualification, false);
    for (const row of packet.cases) {
      assert.equal(row.original_value.substance_disclosure, 'ADVICE_REPORTED_ONLY');
      assert.equal(row.original_value.disclosed_substance, null);
      const prospective = { ...row.original_value, occurrence_scope: 'INDIVIDUAL_EVENT',
        attribution_mode: 'ADVISER_ONLY', joint_attributors: [] };
      assert.deepEqual(validateClarifiedProcessValue('adviser.advice', prospective), prospective);
      assert.equal(isClarifiedProcessValueComplete('adviser.advice', prospective), false);
    }
    assert.deepEqual(fs.readFileSync(retained), bytes);
  });
