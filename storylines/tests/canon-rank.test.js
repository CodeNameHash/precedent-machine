// WP8: exemplar ranking — trust exclusions, canonicality blend, diversity + backfill.

const test = require('node:test');
const assert = require('node:assert');
const { rankExemplars } = require('../lib/canon/rank');

function hit(id, dealId, score, extra = {}) {
  return {
    score,
    matched_terms: ['a', 'b'],
    anchor_terms: ['a'],
    doc: {
      id,
      deal_id: dealId,
      event_type: 'board_meeting',
      hallucination_check_passed: true,
      perplexity: 100,
      is_anomaly: false,
      ...extra,
    },
  };
}

test('unverified events and phrasing anomalies are excluded outright', () => {
  const hits = [
    hit('ok', 'd1', 10),
    hit('unv', 'd2', 20, { hallucination_check_passed: false }),
    hit('anom', 'd3', 30, { is_anomaly: true }),
  ];
  const out = rankExemplars(hits);
  assert.deepStrictEqual(out.map((h) => h.doc.id), ['ok']);
});

test('low perplexity (canonical phrasing) outranks equal-relevance high perplexity', () => {
  const hits = [
    hit('rare', 'd1', 10, { perplexity: 400 }),
    hit('canonical', 'd2', 10, { perplexity: 40 }),
    hit('mid', 'd3', 10, { perplexity: 100 }),
  ];
  const out = rankExemplars(hits);
  assert.strictEqual(out[0].doc.id, 'canonical');
  assert.strictEqual(out[out.length - 1].doc.id, 'rare');
});

test('event-type hint boosts, never filters', () => {
  const hits = [
    hit('other_type', 'd1', 10, { event_type: 'negotiation_meeting' }),
    hit('hinted', 'd2', 9, { event_type: 'special_committee_formed' }),
  ];
  const out = rankExemplars(hits, { eventTypes: ['special_committee_formed'] });
  assert.strictEqual(out[0].doc.id, 'hinted');
  assert.strictEqual(out.length, 2); // non-hinted type still present
});

test('diversity: at most maxPerDeal per deal when other deals can fill', () => {
  const hits = [
    hit('a1', 'd1', 10),
    hit('a2', 'd1', 9),
    hit('a3', 'd1', 8),
    hit('b1', 'd2', 7),
    hit('c1', 'd3', 6),
  ];
  const out = rankExemplars(hits, { maxPerDeal: 2, topN: 4 });
  assert.strictEqual(out.filter((h) => h.doc.deal_id === 'd1').length, 2);
  assert.ok(out.some((h) => h.doc.id === 'b1'));
  assert.ok(out.some((h) => h.doc.id === 'c1'));
});

test('backfill: a pattern living in one deal still yields >= 3 exemplars', () => {
  const hits = [hit('a1', 'd1', 10), hit('a2', 'd1', 9), hit('a3', 'd1', 8), hit('a4', 'd1', 7)];
  const out = rankExemplars(hits, { maxPerDeal: 2, topN: 4 });
  assert.strictEqual(out.length, 4);
});

test('empty input returns empty', () => {
  assert.deepStrictEqual(rankExemplars([]), []);
});
