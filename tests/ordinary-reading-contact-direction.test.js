'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { projectReadingRecord } = require('../lib/storylines/ordinary-reading-presentation');

test('an explicitly named recipient of encouragement is not presented as an encouraging actor', () => {
  const value = { actors: ['representatives of Metsera', 'Metsera’s advisors',
    'other actively engaged parties, including Pfizer and Party 1'], contact_form: null,
  subject: 'Encouraging other actively engaged parties, including Pfizer and Party 1, to move quickly if they intended to make a proposal to acquire Metsera',
  relative_time: 'Following the conversations during the week of August 4, 2025',
  conditions: ['If they intended to make a proposal to acquire Metsera'] };
  const before = structuredClone(value);
  const result = projectReadingRecord({ concept_id: 'contact.event', value });
  assert.equal(result.lead, 'Representatives of Metsera and Metsera’s advisors encouraged other actively engaged parties, including Pfizer and Party 1 to move quickly if they intended to make a proposal to acquire Metsera.');
  assert.equal(result.relative_time, value.relative_time);
  assert.ok(result.bullets.includes(value.conditions[0]));
  assert.deepEqual(value, before);
});

test('contact direction does not use actor order or a partial name match', () => {
  const base = { actors: ['Buyer', 'Target'], subject: 'Encouraging Buyer to improve its proposal' };
  const render = value => projectReadingRecord({ concept_id: 'contact.event', value }).lead;
  assert.equal(render(base), 'Target encouraged Buyer to improve its proposal.');
  assert.equal(render({ ...base, actors: ['Target', 'Buyer'] }), render(base));
  for (const actors of [['Buyer A', 'Target'], ['Buyer'], ['Buyer', 'Buyer', 'Target']]) {
    assert.doesNotMatch(render({ ...base, actors }), / encouraged /);
  }
  assert.doesNotMatch(render({ ...base, subject: 'Discussion of Buyer’s proposal' }), / encouraged /);
});
