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

/* ---------------- v0.3.0 per-event bid pricing ---------------- */

const { amountInSpan } = require('../lib/extract/parse');

// Real Metsera spans (user-surfaced misattribution fixtures).
const METSERA_PARTY1_SPAN = 'Also on August 17, 2025, a representative of Party 1 verbally indicated to a representative of Metsera that Party 1 was interested in acquiring Metsera for up to $10.5 billion (representing approximately $90.68 per share of Metsera common stock), consisting of up to $6.5 billion consideration payable in cash at closing, plus a non-tradable CVR representing the right to receive up to $4 billion based on unspecified milestones, and that it would agree to a regulatory reverse termination fee of $500 million.';
const METSERA_FEE_SPAN = 'The September 11 Party 1 Proposal also (i) indicated Party 1 would agree to pay a $500 million regulatory reverse termination fee and (ii) requested exclusivity for 14 days.';

test('amountInSpan matches per-share, grouped, and scaled renderings', () => {
  assert.equal(amountInSpan(METSERA_PARTY1_SPAN, 90.68), true);
  assert.equal(amountInSpan(METSERA_PARTY1_SPAN, 10500000000), true); // "10.5 billion"
  assert.equal(amountInSpan(METSERA_FEE_SPAN, 500000000), true); // "500 million"
  assert.equal(amountInSpan('at $90.00 per share of common stock', 90), true); // "90.00"
  assert.equal(amountInSpan('a total of $1,250,000,000 in cash', 1250000000), true);
  assert.equal(amountInSpan(METSERA_FEE_SPAN, 47.5), false);
  assert.equal(amountInSpan('', 90), false);
  assert.equal(amountInSpan(METSERA_FEE_SPAN, null), false);
});

test('validateEvent keeps grounded bid prices (per-share + total)', () => {
  const v = validateEvent({
    event_type: 'indication_received',
    verbatim_span: METSERA_PARTY1_SPAN,
    price_per_share: 90.68,
    price_total_usd: 10500000000,
    price_note: 'up to; filing states $10.5 billion equals approximately $90.68 per share',
    actors: [{ name: 'Party 1', role: 'bidder' }],
  }, 1);
  assert.equal(v.ok, true);
  assert.equal(v.event.price_per_share, 90.68);
  assert.equal(v.event.price_total_usd, 10500000000);
});

test('validateEvent nulls ungrounded bid prices (not in span, not derived)', () => {
  const v = validateEvent({
    event_type: 'indication_received',
    verbatim_span: 'Party 1 indicated it was interested in acquiring Metsera.',
    price_per_share: 47.5, // imported from another paragraph — drop
    price_total_usd: 10500000000, // not in span — drop
    actors: [{ name: 'Party 1', role: 'bidder' }],
  }, 1);
  assert.equal(v.ok, true);
  assert.equal(v.event.price_per_share, null);
  assert.equal(v.event.price_total_usd, null);
});

test('validateEvent accepts a derived per-share value only when price_note declares it', () => {
  const span = 'Party 3 proposed to acquire Metsera for $9.0 billion; Metsera had 100,000,000 shares outstanding.';
  const derived = validateEvent({
    event_type: 'indication_received',
    verbatim_span: span,
    price_per_share: 90,
    price_note: 'derived: $9.0 billion total / 100,000,000 shares stated in paragraph',
    actors: [{ name: 'Party 3', role: 'bidder' }],
  }, 1);
  assert.equal(derived.event.price_per_share, 90);
  const undeclared = validateEvent({
    event_type: 'indication_received',
    verbatim_span: span,
    price_per_share: 90,
    actors: [{ name: 'Party 3', role: 'bidder' }],
  }, 1);
  assert.equal(undeclared.event.price_per_share, null);
});

test('validateEvent reclassifies a millions-scale "per share" value as a total', () => {
  const v = validateEvent({
    event_type: 'indication_received',
    verbatim_span: 'Party 2 proposed to acquire Metsera for $10.5 billion.',
    price_per_share: 10500000000,
    actors: [{ name: 'Party 2', role: 'bidder' }],
  }, 1);
  assert.equal(v.event.price_per_share, null);
  assert.equal(v.event.price_total_usd, 10500000000);
});

test('validateEvent passes implied_value_incl_cvr through price_terms', () => {
  const v = validateEvent({
    event_type: 'fairness_opinion_delivered',
    verbatim_span: 'an implied value of $37.30 per share including the CVR',
    price_terms: { per_share_cash: null, cvr_present: true, implied_value_incl_cvr: 37.3 },
    actors: [{ name: 'Centerview', role: 'target_financial_advisor' }],
  }, 1);
  assert.equal(v.event.price_terms.implied_value_incl_cvr, 37.3);
});
