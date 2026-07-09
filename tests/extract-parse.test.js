// LLM output parsing + validation tests. No live LLM (responses are fixtures).

const test = require('node:test');
const assert = require('node:assert');

const { parseLlmJson, validateEvent } = require('../lib/extract/parse');

test('parseLlmJson parses clean JSON', () => {
  const out = parseLlmJson('{"events": [{"event_type": "nda_signed"}]}');
  assert.equal(out.events.length, 1);
});

test('parseLlmJson strips markdown fences', () => {
  const out = parseLlmJson('```json\n{"events": []}\n```');
  assert.deepEqual(out, { events: [] });
});

test('parseLlmJson recovers JSON embedded in prose', () => {
  const out = parseLlmJson('Here is the extraction:\n{"events": [{"event_type": "board_meeting"}]}\nDone.');
  assert.equal(out.events[0].event_type, 'board_meeting');
});

test('parseLlmJson accepts a bare array as events', () => {
  const out = parseLlmJson('[{"event_type": "announcement"}]');
  assert.equal(out.events.length, 1);
});

test('parseLlmJson returns null on garbage (caller retries once, then logs)', () => {
  assert.equal(parseLlmJson('I could not find any events in this text.'), null);
  assert.equal(parseLlmJson(''), null);
  assert.equal(parseLlmJson(null), null);
});

test('validateEvent rejects unknown event_type with a loggable reason', () => {
  const v = validateEvent({ event_type: 'coffee_meeting', verbatim_span: 'x' }, 3);
  assert.equal(v.ok, false);
  assert.equal(v.reason, 'invalid_event_type:coffee_meeting');
});

test('validateEvent rejects missing verbatim_span (uncitable => unstorable)', () => {
  const v = validateEvent({ event_type: 'nda_signed' }, 3);
  assert.equal(v.ok, false);
  assert.equal(v.reason, 'missing_verbatim_span');
});

test('validateEvent normalizes a full event and coerces bad roles to other', () => {
  const v = validateEvent({
    paragraph_index: 1,
    event_type: 'financial_advisor_disclosure_letter_delivered',
    date_start: '2025-02-19',
    date_end: 'not-a-date',
    date_expression: 'February 19, 2025',
    verbatim_span: 'On February 19, 2025, representatives of Goldman Sachs sent Redfin a customary disclosure letter regarding its relationships with Rocket and other relevant parties.',
    narrative_summary: 'Advisor sent a relationship disclosure letter.',
    confidence: 0.95,
    actors: [
      { name: 'Goldman Sachs', role: 'target_financial_advisor' },
      { name: 'Redfin', role: 'not_a_role' },
      { name: '', role: 'target' },
    ],
    actor_relationships: [
      { actor_a: 'A', actor_b: 'B', relationship_type: 'nonsense' },
      { actor_a: 'A', actor_b: null, relationship_type: 'family_member' },
    ],
    termination_fees: [
      { direction: 'buyer_pays', tier: 'full', amount_pct_of_equity: 7.5 },
      { direction: 'sideways_pays', tier: 'full' },
    ],
    price_terms: { per_share_cash: 37.0, cvr_present: true, cvr_max_value: 3.0 },
  }, 4);
  assert.equal(v.ok, true);
  const e = v.event;
  assert.equal(e.paragraph_index, 1);
  assert.equal(e.date_start, '2025-02-19');
  assert.equal(e.date_end, null);
  assert.equal(e.actors.length, 2); // empty-name actor dropped
  assert.equal(e.actors[1].role, 'other'); // bad role coerced, name kept
  assert.equal(e.actor_relationships.length, 1); // null actor_b dropped
  assert.equal(e.actor_relationships[0].relationship_type, 'other'); // coerced
  assert.equal(e.termination_fees.length, 1); // invalid direction dropped
  assert.equal(e.termination_fees[0].amount_pct_of_equity, 7.5);
  assert.equal(e.price_terms.cvr_max_value, 3.0);
});

test('validateEvent nulls out-of-range paragraph_index and empty price_terms', () => {
  const v = validateEvent({
    event_type: 'board_meeting',
    verbatim_span: 'the board met',
    paragraph_index: 9,
    price_terms: { per_share_cash: null, cvr_present: false },
  }, 3);
  assert.equal(v.ok, true);
  assert.equal(v.event.paragraph_index, null);
  assert.equal(v.event.price_terms, null);
});
