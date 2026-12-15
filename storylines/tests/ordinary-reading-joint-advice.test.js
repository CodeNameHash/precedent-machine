'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { projectReadingRecord } = require('../lib/storylines/ordinary-reading-presentation');
const { projectOrdinaryEventAccount } = require('../lib/storylines/ordinary-event-account');
function record(overrides = {}) {
  return { concept_id: 'adviser.advice', disposition: 'review_queue', disposition_reason: 'KNOWN_CONCEPT_INADEQUATE_PROOF', value: {
    advice_date: null, relative_time: 'During the go-shop period', adviser: 'Adviser A', recipient: 'Company',
    subject: 'Regular process updates', disclosed_substance: null, meeting_reference: null,
    substance_disclosure: 'ADVICE_REPORTED_ONLY', occurrence_scope: 'RECURRING_ACTIVITY',
    attribution_mode: 'JOINT_ATTRIBUTION', joint_attributors: ['Adviser B'], ...overrides
  } };
}
test('reported joint activity retains both speakers, no substantive advice and the original hold', () => {
  const input = record(), before = structuredClone(input);
  const account = projectOrdinaryEventAccount(input.concept_id, input.value);
  const result = projectReadingRecord(input);
  assert.match(result.lead, /jointly from Adviser A and Adviser B/);
  assert(result.bullets.includes('Substance not stated.'));
  assert.deepEqual(result.participants, ['Adviser A', 'Adviser B', 'Company']);
  assert(result.compact.parties.some(row => row.text === 'Adviser B'));
  assert.equal(result.compact.parties.find(row => row.text === 'Adviser A').role, 'ADVISER');
  assert.equal(result.relative_time, 'During the go-shop period');
  assert.deepEqual(input, before);
  assert.deepEqual(projectOrdinaryEventAccount(input.concept_id, input.value), account);
});
test('compact substance naming the primary adviser retains the other speaker without repeating substance', () => {
  const input = record({ substance_disclosure: 'SUBSTANCE_STATED',
    disclosed_substance: 'Adviser A and Company management said more diligence was needed.',
    joint_attributors: ['Company management'] });
  const result = projectReadingRecord(input);
  const text = JSON.stringify(result.compact.sections);
  assert.match(text, /Joint attribution: Adviser A and Company management/);
  assert.equal(text.split(input.value.disclosed_substance).length - 1, 1);
  assert.equal(result.compact.parties.find(row => row.text === 'Adviser A').role, 'ADVISER');
  assert.equal(result.compact.parties.find(row => row.text === 'Company management').role, 'PARTICIPANT');
});
test('scope-only joint reports retain both names and do not invent a separate advice date', () => {
  const result = projectReadingRecord(record({ subject: 'Advice and analyses in respect of the proposals' }));
  assert.equal(result.heading, 'Disclosed adviser scope');
  assert.match(result.lead, /Adviser A and Adviser B had a disclosed scope/);
  assert(result.bullets.includes('No separate advice date is recorded.'));
  assert(result.bullets.includes('No further substance of the advice is stated.'));
  assert.match(JSON.stringify(result.compact.sections), /Adviser A and Adviser B/);
});
test('stated joint advice retains management without calling it a professional adviser or merging records', () => {
  const input = record({ substance_disclosure: 'SUBSTANCE_STATED', disclosed_substance: 'The proposal required further analysis.',
    joint_attributors: ['Company management'] });
  const result = projectReadingRecord(input);
  assert.match(result.lead, /Adviser A and Company management jointly/);
  assert(result.bullets.includes('The proposal required further analysis.'));
  assert(!result.bullets.includes('Substance not stated.'));
  const management = result.compact.parties.find(row => row.text === 'Company management');
  assert(management); assert.notEqual(management.role, 'ADVISER');
  const other = record({ subject: 'Separate update', disclosed_substance: 'A separate conclusion.', substance_disclosure: 'SUBSTANCE_STATED' });
  assert.notDeepEqual(projectReadingRecord(other), result);
});
test('single adviser and legacy ordinary account stay exact, no inferred joint attribution', () => {
  const legacy = record({ attribution_mode: 'ADVISER_ONLY', joint_attributors: [] });
  const baseline = projectReadingRecord(legacy);
  assert.equal(baseline.lead, 'Advice was reported from Adviser A to Company about Regular process updates.');
  assert.deepEqual(baseline.participants, ['Adviser A', 'Company']);
  const noMode = record(); delete noMode.value.attribution_mode; delete noMode.value.joint_attributors;
  assert.deepEqual(projectReadingRecord(noMode), baseline);
  assert.equal(projectOrdinaryEventAccount(legacy.concept_id, legacy.value).lead,
    'During the go-shop period: Advice was reported from Adviser A to Company about Regular process updates; its substance is not stated.');
});
