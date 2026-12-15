// WP7: re-extraction successor matching (lib/feedback/reextract.js).
// Old rows must chain to the new row that represents the same fact: exact
// span+type first, then best same-type overlap, else no successor.

const test = require('node:test');
const assert = require('node:assert');
const { pickSuccessor } = require('../lib/feedback/reextract');

const OLD = { id: 'old', char_start: 100, char_end: 400, event_type: 'nda_signed' };

test('exact span + type match wins', () => {
  const exact = { id: 'n1', char_start: 100, char_end: 400, event_type: 'nda_signed' };
  const near = { id: 'n2', char_start: 90, char_end: 410, event_type: 'nda_signed' };
  assert.equal(pickSuccessor(OLD, [near, exact]), exact);
});

test('otherwise best same-type overlap wins', () => {
  const small = { id: 'n1', char_start: 380, char_end: 500, event_type: 'nda_signed' };
  const big = { id: 'n2', char_start: 90, char_end: 350, event_type: 'nda_signed' };
  assert.equal(pickSuccessor(OLD, [small, big]), big);
});

test('a different event type is never a successor', () => {
  const other = { id: 'n1', char_start: 100, char_end: 400, event_type: 'board_meeting' };
  assert.equal(pickSuccessor(OLD, [other]), null);
});

test('no overlap -> no successor (row is superseded without a pointer)', () => {
  const far = { id: 'n1', char_start: 9000, char_end: 9500, event_type: 'nda_signed' };
  assert.equal(pickSuccessor(OLD, [far]), null);
});
