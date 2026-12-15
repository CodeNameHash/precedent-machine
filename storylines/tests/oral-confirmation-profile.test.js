'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DEDICATED_MEETING_OWNER_PROCESS_PROFILE: previous } = require('../lib/storylines/phase2-dedicated-meeting-owner-profile');
const previousBytes = JSON.stringify(previous);
const { ORAL_CONFIRMATION_PROCESS_PROFILE: profile, validateOralConfirmationValue,
  isOralConfirmationValueComplete: complete } = require('../lib/storylines/phase2-oral-confirmation-profile');
const runtime = require('../lib/storylines/process-profile-runtime');
const concept = 'adviser.opinion';
function value() {
  return { opinion_date: 'October 28, 2020', relative_time: null,
    adviser: 'Financial adviser', recipient: 'Company board', subject: 'Merger consideration',
    disclosed_conclusion: 'Fair from a financial point of view to the specified holders',
    opinion_form: 'ORAL_CONFIRMED_IN_WRITING', written_opinion_date: null,
    delivery_state: 'EXPRESSLY_DELIVERED', qualifications: ['Subject to the stated assumptions and limitations'],
    advice_reference: null };
}

test('explicit 2.15 routing preserves unknown written date without changing 2.14', () => {
  const input = value(), before = structuredClone(input);
  assert.deepEqual(validateOralConfirmationValue(concept, input), input);
  assert.equal(complete(concept, input), true);
  assert.equal(runtime.isProcessValueCompleteForProfile(previous, concept, input), false);
  assert.deepEqual(input, before);
  assert.equal(input.written_opinion_date, null);
  assert.equal(JSON.stringify(previous), previousBytes);
  const reverted = structuredClone(profile);
  reverted.version = previous.version;
  reverted.process_contract_version = previous.process_contract_version;
  reverted.concepts[concept] = structuredClone(previous.concepts[concept]);
  assert.deepEqual(reverted, previous);
  assert.equal(runtime.isSupportedProcessProfile(profile), true);
  assert.deepEqual(runtime.validateProcessValueForProfile(profile, concept, input), input);
  assert.equal(runtime.isProcessValueCompleteForProfile(profile, concept, input), true);
  assert.equal(runtime.isSupportedProcessProfile({ ...previous, version: profile.version,
    process_contract_version: profile.process_contract_version }), false);
  assert(Object.isFrozen(profile.concepts[concept].completeness_rules));
});

test('oral confirmation still needs oral timing, recipient and required opinion fields', () => {
  for (const field of ['opinion_date', 'recipient', 'adviser', 'subject', 'delivery_state']) {
    assert.equal(complete(concept, { ...value(), [field]: null }), false, field);
    assert.equal(runtime.isProcessValueCompleteForProfile(profile, concept, { ...value(), [field]: null }), false, field);
  }
  const relative = { ...value(), opinion_date: null, relative_time: 'At that board meeting' };
  assert.equal(complete(concept, relative), true);
  assert.equal(relative.opinion_date, null);
  assert.equal(relative.written_opinion_date, null);
  assert.equal(complete(concept, { ...value(), delivery_state: 'EXPRESSLY_NOT_DELIVERED' }), false);
});

test('written and oral forms retain previous proof requirements and disclosed dates stay exact', () => {
  for (const form of ['WRITTEN', 'ORAL']) {
    const input = { ...value(), opinion_form: form };
    assert.equal(complete(concept, input), runtime.isProcessValueCompleteForProfile(previous, concept, input));
  }
  const dated = { ...value(), written_opinion_date: 'October 29, 2020' };
  assert.equal(complete(concept, dated), true);
  assert.equal(validateOralConfirmationValue(concept, dated).written_opinion_date, 'October 29, 2020');
  assert.equal(complete(concept, { ...value(), opinion_form: 'WRITTEN' }), false);
  assert.equal(complete(concept, { ...value(), extra: true }), false);
});
