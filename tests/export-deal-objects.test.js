// Deal-object exporter units: category mapping, title register, bid-round
// labels, terms-matrix alignment, enrichment guards. Pure fixtures — no DB.

const test = require('node:test');
const assert = require('node:assert');

const {
  eventCategory,
  buildEventTitle,
  roundLabel,
  bidClusters,
  buildBidHistory,
  buildMetrics,
  fmtEnterpriseValue,
  documentTypeAndName,
} = require('../lib/export/deal-object');
const { locateQuote, valueInQuote, applyEnrichment, parseJson } = require('../lib/export/enrich');

function ev(overrides = {}) {
  return {
    id: overrides.id || 'e-1',
    event_type: 'board_meeting',
    date_start: '2025-01-01',
    char_start: 0,
    char_end: 100,
    verbatim_span: 'On January 1, 2025, the Board met.',
    narrative_summary: 'Board met.',
    hallucination_check_passed: true,
    _extractor_version: 'extractor-v0.3.0',
    price_per_share: null,
    event_actors: [],
    ...overrides,
  };
}

/* ---------------- categories ---------------- */

test('eventCategory maps the six-category register', () => {
  assert.equal(eventCategory(ev({ event_type: 'indication_received' })), 'bid');
  assert.equal(eventCategory(ev({ event_type: 'exclusivity_granted' })), 'exclusivity');
  assert.equal(eventCategory(ev({ event_type: 'board_meeting' })), 'board');
  assert.equal(eventCategory(ev({ event_type: 'special_committee_formed' })), 'board');
  assert.equal(eventCategory(ev({ event_type: 'nda_signed' })), 'document');
  assert.equal(eventCategory(ev({ event_type: 'agreement_signed' })), 'document');
  assert.equal(eventCategory(ev({ event_type: 'director_recusal' })), 'conflict');
  assert.equal(eventCategory(ev({ event_type: 'financial_advisor_conflict_disclosed' })), 'conflict');
  assert.equal(eventCategory(ev({ event_type: 'outreach_by_bidder' })), 'other');
  // a priced negotiation meeting is a bid
  assert.equal(
    eventCategory(ev({ event_type: 'negotiation_meeting', price_per_share: 62 })),
    'bid'
  );
  // draft exchanges land in document
  assert.equal(
    eventCategory(ev({ event_type: 'negotiation_meeting', verbatim_span: 'Wachtell circulated an initial draft of the merger agreement.' })),
    'document'
  );
});

/* ---------------- titles ---------------- */

test('buildEventTitle stays in register and under 70 chars', () => {
  const t1 = buildEventTitle(
    ev({ event_type: 'indication_received', price_per_share: 62 }),
    { targetShort: 'Halcyon', bidderName: 'Meridian BioHealth Inc.' }
  );
  assert.equal(t1, 'Meridian offer: $62/share');

  const t2 = buildEventTitle(ev({ event_type: 'agreement_signed' }), { targetShort: 'Halcyon' });
  assert.equal(t2, 'Definitive merger agreement executed');

  const t3 = buildEventTitle(
    ev({ event_type: 'outreach_by_bidder' }),
    { targetShort: 'TopBuild', bidderName: 'QXO, Inc.' }
  );
  assert.equal(t3, 'QXO contacts TopBuild');

  const long = buildEventTitle(
    ev({
      event_type: 'financial_advisor_disclosure_letter_delivered',
      event_actors: [
        { role: 'target_financial_advisor', actor: { id: 'a', canonical_name: 'An Extremely Long Financial Advisor Name That Overflows The Budget LLC' } },
      ],
    }),
    { targetShort: 'Halcyon' }
  );
  assert.ok(long.length <= 70, `title too long: ${long}`);
});

/* ---------------- bid rounds ---------------- */

test('bidClusters merges dates within 3 days', () => {
  const points = [
    { date: '2025-03-05' }, { date: '2025-03-06' },
    { date: '2025-04-25' }, { date: '2025-05-16' },
  ];
  const clusters = bidClusters(points);
  assert.equal(clusters.length, 3);
  assert.deepEqual(clusters[0], ['2025-03-05', '2025-03-06']);
});

test('roundLabel register: IOI, exclusivity raise, revised, final', () => {
  const pts = [
    { date: '2025-03-05' },
    { date: '2025-04-25' },
    { date: '2025-05-16' },
    { date: '2025-06-03' },
  ];
  const tints = [{ start: '2025-05-05', end: '2025-05-26' }];
  assert.equal(roundLabel(pts[0], 0, pts, tints), 'First-round IOI');
  assert.equal(roundLabel(pts[1], 1, pts, tints), 'Revised offer');
  assert.equal(roundLabel(pts[2], 2, pts, tints), 'Exclusivity raise');
  assert.equal(roundLabel(pts[3], 3, pts, tints), 'Final offer');
});

test('buildBidHistory flattens priced points per bidder', () => {
  const view = {
    tints: [],
    priceSeries: [
      {
        bidder: { name: 'QXO, Inc.' },
        points: [
          { kind: 'priced', date: '2025-07-18', value: 390, eventId: 'e1' },
          { kind: 'nonspec', date: '2025-08-01', value: null, eventId: 'e2' },
          { kind: 'priced', date: '2026-04-17', value: 505, eventId: 'e3' },
          { kind: 'final', date: '2026-04-18', value: 505, eventId: 'e4' },
        ],
      },
    ],
  };
  const rows = buildBidHistory(view);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.round), ['First-round IOI', 'Final offer']);
  assert.equal(rows[0].price, 390);
});

/* ---------------- metrics ---------------- */

test('buildMetrics computes deltas and $M termination fee', () => {
  const view = {
    priceSteps: [
      { final: false, value: 62, date: '2025-03-05' },
      { final: false, value: 71, date: '2025-04-25' },
      { final: false, value: 78, date: '2025-06-05' },
    ],
    bidders: [{ madeBid: true }, { madeBid: true }, { madeBid: false }],
  };
  const bundle = {
    events: [{ id: 's1', date_start: '2025-06-05' }],
    terminationFees: [
      { direction: 'target_pays', tier: 'full', amount_usd: 120000000, amount_pct_of_equity: 3.0, source_event_id: 's1' },
    ],
  };
  const m = buildMetrics({
    bundle,
    view,
    bidHistory: [],
    firstContactDate: '2025-01-15',
    signingDate: '2025-06-08',
    finalPrice: 78,
    enterpriseValue: '4.2B',
  });
  assert.equal(m.daysFirstContactToSigning, 144);
  assert.equal(m.bidders, 2);
  assert.equal(m.initialHighBid, 62);
  assert.equal(m.priceIncrease, 16);
  assert.equal(m.priceIncreasePct, 25.8);
  assert.equal(m.terminationFeePct, 3);
  assert.equal(m.terminationFeeValue, 120);
  assert.equal(m.premium, null);
  assert.equal(m.matchingPeriodDays, null);
});

test('fmtEnterpriseValue formats billions/millions', () => {
  assert.equal(fmtEnterpriseValue(4200000000), '4.2B');
  assert.equal(fmtEnterpriseValue(46000000000), '46B');
  assert.equal(fmtEnterpriseValue(750000000), '750M');
  assert.equal(fmtEnterpriseValue(null), null);
});

/* ---------------- documents ---------------- */

test('documentTypeAndName stays in the seven-type register', () => {
  assert.equal(documentTypeAndName(ev({ event_type: 'nda_signed' })).type, 'NDA');
  assert.equal(documentTypeAndName(ev({ event_type: 'agreement_signed' })).type, 'Definitive Agreement');
  assert.equal(
    documentTypeAndName(ev({ verbatim_span: 'distributed a confidential information memorandum to 37 parties' })).type,
    'CIM'
  );
  assert.equal(
    documentTypeAndName(ev({ verbatim_span: 'the Company distributed a process letter to both bidders' })).type,
    'Process Letter'
  );
  assert.equal(
    documentTypeAndName(ev({ verbatim_span: 'Kirkland delivered a mark-up of the merger agreement' })).type,
    'Mark-up'
  );
  assert.equal(
    documentTypeAndName(ev({ verbatim_span: 'Wachtell circulated an initial draft of the merger agreement' })).type,
    'Draft'
  );
  assert.equal(documentTypeAndName(ev({ event_type: 'board_meeting', verbatim_span: 'the Board met.' })), null);
});

/* ---------------- enrichment guards ---------------- */

const BG = 'The offer represented a premium of approximately 41.8% over the unaffected closing price of $55.00 per share. ' +
  'The merger agreement provides a matching period of four business days. ' +
  'Goldman Sachs contacted 37 potential parties, of which eight executed confidentiality agreements.';

test('locateQuote finds verbatim and whitespace-shifted quotes', () => {
  assert.ok(locateQuote(BG, 'premium of approximately 41.8%'));
  assert.ok(locateQuote(BG, 'premium of  approximately   41.8%')); // whitespace tolerant
  assert.equal(locateQuote(BG, 'a premium of roughly forty-two percent'), null);
  assert.equal(locateQuote(BG, 'short'), null);
});

test('valueInQuote checks digits, decimals, and spelled small ints', () => {
  assert.ok(valueInQuote(41.8, 'premium of approximately 41.8%'));
  assert.ok(valueInQuote(55, 'closing price of $55.00 per share'));
  assert.ok(valueInQuote(4, 'a matching period of four business days'));
  assert.ok(valueInQuote(37, 'contacted 37 potential parties'));
  assert.ok(!valueInQuote(42, 'premium of approximately 41.8%'));
});

test('applyEnrichment merges guarded values and rejects uncited ones', () => {
  const dealObject = {
    unaffectedPrice: null,
    premium: null,
    enterpriseValue: null,
    metrics: { premium: null, unaffectedPrice: null, matchingPeriodDays: null, enterpriseValue: null },
    funnel: [{ stage: 'Parties in the process', count: 2 }, { stage: 'Selected bidder', count: 1 }],
    documents: [{ id: 1, openTerms: [] }],
    termsEvolution: { dates: ['2025-05-09', '2025-06-08'], drafts: ['Initial draft', 'Definitive agreement'], terms: [] },
    _provenance: {},
  };
  const payload = {
    unaffectedPrice: { value: 55, quote: 'the unaffected closing price of $55.00 per share' },
    premium: { value: 41.8, quote: 'a premium of approximately 41.8%' },
    matchingPeriodDays: { value: 4, quote: 'a matching period of four business days' },
    funnel: [
      { stage: 'parties_contacted', count: 37, quote: 'contacted 37 potential parties' },
      { stage: 'nda_cim', count: 8, quote: 'of which eight executed confidentiality agreements' },
      { stage: 'final_offers', count: 3, quote: 'THIS QUOTE IS NOT IN THE TEXT AT ALL, honest' },
    ],
    documents: [{ docId: 1, openTerms: ['Matching period (4 days)'], quote: 'a matching period of four business days' }],
    terms: [
      {
        term: 'Matching period',
        values: [
          { draftIndex: 1, value: '4 business days', quote: 'a matching period of four business days' },
          { draftIndex: 0, value: '9 days', quote: 'nine days quote that does not exist in text' },
        ],
      },
    ],
  };
  const { applied, rejected } = applyEnrichment({
    dealObject,
    payload,
    backgroundText: BG,
    sectionStart: 1000,
    filingVersionId: 'fv-1',
    documents: dealObject.documents,
    termsColumns: [],
  });

  assert.equal(dealObject.premium, 41.8);
  assert.equal(dealObject.metrics.matchingPeriodDays, 4);
  assert.equal(dealObject.unaffectedPrice, 55);
  const contacted = dealObject.funnel.find((s) => s.stage === 'Parties contacted');
  assert.equal(contacted.count, 37);
  assert.ok(!dealObject.funnel.some((s) => s.stage === 'Final offers submitted'));
  assert.equal(dealObject.funnel[dealObject.funnel.length - 1].stage, 'Selected bidder');
  assert.deepEqual(dealObject.documents[0].openTerms, ['Matching period (4 days)']);
  const row = dealObject.termsEvolution.terms.find((t) => t.term === 'Matching period');
  assert.deepEqual(row.values, ['—', '4 business days']);
  assert.ok(dealObject._provenance.premium.char_start >= 1000);
  assert.ok(applied.includes('premium'));
  assert.ok(rejected.some((r) => r.field === 'funnel.final_offers'));
  assert.ok(rejected.some((r) => r.field.startsWith('termsEvolution.Matching period[0]')));
});

test('parseJson tolerates fences and prose wrappers', () => {
  assert.deepEqual(parseJson('```json\n{"a": 1}\n```'), { a: 1 });
  assert.deepEqual(parseJson('Here you go: {"a": 1} hope that helps'), { a: 1 });
  assert.throws(() => parseJson('no json here'));
});
