// WP5: deal-level feature extraction on a synthetic fixture deal.

const test = require('node:test');
const assert = require('node:assert');
const { computeDealFeatures, perShareAmount } = require('../lib/mining/features');

let seq = 0;
function ev(overrides) {
  seq += 1;
  return {
    id: `ev-${seq}`,
    event_type: 'negotiation_meeting',
    date_start: '2024-01-10',
    verbatim_span: 'The parties met.',
    hallucination_check_passed: true,
    actors: [],
    ...overrides,
  };
}

function fixtureCtx() {
  return {
    deal: { deal_id: 'd1', target: 'Target Co.', announce_date: '2024-03-01' },
    events: [
      ev({ event_type: 'outreach_by_bidder', date_start: '2024-01-01', actors: [{ actor_id: 'b1', role: 'bidder' }] }),
      ev({
        event_type: 'indication_received',
        date_start: '2024-01-05',
        verbatim_span: 'Party A proposed to acquire the Company for $20.00 per share in cash.',
        actors: [{ actor_id: 'b1', role: 'bidder' }],
      }),
      ev({ event_type: 'nda_signed', date_start: '2024-01-08' }),
      ev({ event_type: 'nda_signed', date_start: '2024-01-12', actors: [{ actor_id: 'b2', role: 'bidder' }] }),
      ev({ event_type: 'board_meeting', date_start: '2024-01-15' }),
      ev({ event_type: 'board_meeting', date_start: '2024-02-01' }),
      ev({ event_type: 'board_meeting', date_start: '2024-02-20' }),
      ev({ event_type: 'special_committee_meeting', date_start: '2024-02-05' }),
      ev({
        event_type: 'financial_advisor_engaged',
        date_start: '2024-01-20',
        actors: [{ actor_id: 'fa1', role: 'target_financial_advisor' }],
      }),
      ev({
        event_type: 'financial_advisor_engaged',
        date_start: '2024-02-10',
        actors: [{ actor_id: 'fa2', role: 'target_financial_advisor' }],
      }),
      ev({ event_type: 'agreement_signed', date_start: '2024-02-29', id: 'ev-sign' }),
      // unverified board meeting must NOT count
      ev({ event_type: 'board_meeting', date_start: '2024-02-25', hallucination_check_passed: false }),
      // post-announce market check
      ev({ event_type: 'outreach_by_target', date_start: '2024-03-11', id: 'ev-mc' }),
    ],
    termination_fees: [
      { direction: 'target_pays', tier: 'full', amount_pct_of_equity: '3.5', source_event_id: 'ev-sign' },
      { direction: 'target_pays', tier: 'reduced', amount_pct_of_equity: '1.0', source_event_id: null },
      { direction: 'buyer_pays', tier: 'full', amount_pct_of_equity: '6.0', source_event_id: null },
    ],
    price_terms: [{ per_share_cash: '25.00', _source_event_id: 'pt-ev' }],
  };
}

test('computeDealFeatures on fixture deal', () => {
  const { features, citations } = computeDealFeatures(fixtureCtx());
  assert.strictEqual(features.days_to_sign, 59); // Jan 1 -> Feb 29 (leap year)
  assert.strictEqual(features.bidder_count, 2);
  assert.strictEqual(features.days_to_market_check, 10); // Mar 1 -> Mar 11
  assert.strictEqual(features.board_meeting_count, 3); // unverified excluded
  assert.strictEqual(features.special_committee_meeting_count, 1);
  assert.strictEqual(features.nda_signed_count, 2);
  assert.strictEqual(features.price_delta_pct, 25); // $20 -> $25
  assert.strictEqual(features.advisor_switch_count, 1); // fa1 -> fa2 same role
  assert.strictEqual(features.termination_fee_pct_of_equity, 3.5); // full tier only
  assert.strictEqual(features.reverse_termination_fee_pct_of_equity, 6);
  // provenance: outlier rows must be able to cite events
  assert.ok(citations.days_to_sign.includes('ev-sign'));
  assert.ok(citations.days_to_market_check.includes('ev-mc'));
  assert.ok(citations.board_meeting_count.length === 3);
});

test('features null out when data is missing, not fabricated', () => {
  const { features } = computeDealFeatures({
    deal: { deal_id: 'd2', announce_date: null },
    events: [],
    termination_fees: [],
    price_terms: [],
  });
  assert.strictEqual(features.days_to_sign, null);
  assert.strictEqual(features.bidder_count, null);
  assert.strictEqual(features.days_to_market_check, null);
  assert.strictEqual(features.price_delta_pct, null);
  assert.strictEqual(features.termination_fee_pct_of_equity, null);
  assert.strictEqual(features.board_meeting_count, 0); // a true zero, not missing
});

test('perShareAmount parses per-share dollar expressions', () => {
  assert.strictEqual(perShareAmount('acquire for $33.50 per share in cash'), 33.5);
  assert.strictEqual(perShareAmount('a price of $1,020.00 in cash per share'), 1020);
  assert.strictEqual(perShareAmount('a $40 million termination fee'), null);
  assert.strictEqual(perShareAmount(''), null);
});

test('structured price_per_share (extractor v0.3.0) beats the span regex', () => {
  const ctx = fixtureCtx();
  // Earlier indication with a structured price but a misleading span figure.
  ctx.events.push(
    ev({
      event_type: 'indication_received',
      date_start: '2024-01-02',
      price_per_share: '18.00',
      verbatim_span: 'proposal implied $99.99 per share on a fully diluted basis',
    })
  );
  const { features } = computeDealFeatures(ctx);
  // first offer is now $18 (structured, earliest) -> (25-18)/18
  assert.strictEqual(features.price_delta_pct, 38.89);
});

test('final full-tier fee wins by source-event date', () => {
  const ctx = fixtureCtx();
  ctx.events.push(ev({ id: 'ev-late', event_type: 'board_meeting', date_start: '2024-03-05' }));
  ctx.termination_fees.push({
    direction: 'target_pays',
    tier: 'full',
    amount_pct_of_equity: '4.0',
    source_event_id: 'ev-late',
  });
  const { features } = computeDealFeatures(ctx);
  assert.strictEqual(features.termination_fee_pct_of_equity, 4);
});
