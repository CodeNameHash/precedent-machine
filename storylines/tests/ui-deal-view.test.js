const test = require('node:test');
const assert = require('node:assert');

const {
  extractPrice,
  bidKind,
  docKind,
  eventTags,
  computeDomains,
  buildBidders,
  buildPriceSeries,
  flattenPriceSteps,
  buildTints,
  buildMilestones,
  buildDealView,
  buildKeyTermsRows,
  structureLabel,
  headerStats,
  storylinesFreshness,
  buildAdvisorCoverage,
  buildDocumentation,
  buildPartiesMatrix,
  parseBidComponents,
} = require('../lib/ui/deal-view');

const rocket = { id: 'R', canonical_name: 'Rocket Companies, Inc.', actor_type: 'company', is_pseudonym: false };
const partyA = { id: 'A', canonical_name: 'Party A', actor_type: 'company', is_pseudonym: true };
const jacobs = { id: 'BJ', canonical_name: 'Brad Jacobs', actor_type: 'company', is_pseudonym: false };
const goldman = { id: 'GS', canonical_name: 'Goldman Sachs', actor_type: 'company', is_pseudonym: false };

function ev(over) {
  return {
    id: over.id || Math.random().toString(36).slice(2),
    event_type: 'negotiation_meeting',
    date_start: null,
    date_end: null,
    verbatim_span: '',
    narrative_summary: null,
    hallucination_check_passed: true,
    created_at: '2026-07-09T00:00:00Z',
    event_actors: (over.actors || []).map(([actor, role, role_notes], i) => ({
      id: `${over.id || 'x'}-${i}`,
      actor,
      role,
      role_notes: role_notes || null,
    })),
    ...over,
  };
}

test('extractPrice / bidKind: priced, ratio, nonspecific counterbid', () => {
  assert.equal(extractPrice('a fee of $100 million and an offer of $33.50 per share'), '$33.50');
  assert.equal(extractPrice('an exchange ratio of 0.7926 shares'), '0.7926x');
  assert.equal(bidKind(ev({ event_type: 'indication_received', verbatim_span: 'offer of $33.50 per share' })), 'priced');
  assert.equal(
    bidKind(ev({ event_type: 'negotiation_meeting', verbatim_span: 'Party B indicated it would be willing to pay more' })),
    'nonspecific'
  );
  assert.equal(bidKind(ev({ event_type: 'board_meeting', verbatim_span: 'discussed diligence timeline' })), null);
});

test('docKind + eventTags: draft exchanges detected, tags stack', () => {
  const draft = ev({
    event_type: 'negotiation_meeting',
    verbatim_span: 'Paul, Weiss delivered a revised draft of the merger agreement',
  });
  assert.equal(docKind(draft), 'Draft exchange');
  assert.deepEqual(eventTags(draft).sort(), ['doc', 'meeting']);
  const signed = ev({ event_type: 'agreement_signed' });
  assert.ok(eventTags(signed).includes('milestone'));
  assert.ok(eventTags(signed).includes('doc'));
});

test('computeDomains: process window anchored to announce; context break beyond 2y', () => {
  const events = [
    ev({ id: 'old', event_type: 'board_meeting', date_start: '2020-01-15' }),
    ev({ id: 'o1', event_type: 'outreach_by_bidder', date_start: '2024-10-31' }),
    ev({ id: 's1', event_type: 'agreement_signed', date_start: '2025-03-09' }),
  ];
  const d = computeDomains(events, { pm_announce_date: '2025-03-09' });
  assert.equal(d.contextBreak, true);
  assert.ok(d.process[0] >= Date.parse('2024-10-01'));
  assert.ok(d.process[1] >= Date.parse('2025-03-09'));
  assert.equal(d.full[0], Date.parse('2020-01-15'));
});

test('buildBidders: affiliation rolls Jacobs into QXO-style entity; winner extends to announcement', () => {
  const qxo = { id: 'Q', canonical_name: 'QXO, Inc.', actor_type: 'company', is_pseudonym: false };
  const events = [
    ev({ id: 'e1', event_type: 'outreach_by_bidder', date_start: '2026-01-05', actors: [[jacobs, 'bidder', 'QXO’s Chairman and CEO'], [qxo, 'bidder']] }),
    ev({ id: 'e2', event_type: 'negotiation_meeting', date_start: '2026-02-01', actors: [[jacobs, 'bidder', 'QXO’s Chairman and CEO']] }),
    ev({ id: 'e3', event_type: 'announcement', date_start: '2026-04-18' }),
  ];
  const { resolveAffiliations } = require('../lib/ui/affiliation');
  const aff = resolveAffiliations(events);
  const bidders = buildBidders(events, { pm_acquirer: 'QXO, Inc.' }, aff);
  assert.equal(bidders.length, 1); // Jacobs did NOT get his own band
  assert.equal(bidders[0].id, 'Q');
  assert.equal(bidders[0].isWinner, true);
  assert.equal(bidders[0].end, '2026-04-18');
  assert.equal(bidders[0].eventCount, 2);
});

test('buildPriceSeries: per-bidder lines, nonspec holds no value, winner gets final diamond', () => {
  const events = [
    ev({ id: 'p1', event_type: 'indication_received', date_start: '2024-12-10', verbatim_span: 'proposed $10.00 per share', actors: [[partyA, 'bidder']] }),
    ev({ id: 'p2', event_type: 'indication_received', date_start: '2025-01-05', verbatim_span: 'reiterated interest', actors: [[partyA, 'bidder']] }),
    ev({ id: 'p3', event_type: 'indication_received', date_start: '2025-01-20', verbatim_span: 'offer of $12.00 per share', actors: [[rocket, 'bidder']] }),
    ev({ id: 'sg', event_type: 'agreement_signed', date_start: '2025-03-09' }),
  ];
  const aff = new Map();
  const bidders = buildBidders(events, { pm_acquirer: 'Rocket Companies, Inc.' }, aff);
  const series = buildPriceSeries(events, bidders, aff, { per_share_cash: 12.5 }, { pm_announce_date: '2025-03-09' });
  const rocketLine = series.find((s) => s.bidder.id === 'R');
  const aLine = series.find((s) => s.bidder.id === 'A');
  assert.deepEqual(aLine.points.map((p) => p.kind), ['priced', 'nonspec']);
  assert.equal(aLine.points[1].value, null);
  assert.deepEqual(rocketLine.points.map((p) => p.kind), ['priced', 'final']);
  assert.equal(rocketLine.points[1].label, '$12.50');
  const steps = flattenPriceSteps(series);
  assert.equal(steps[0].label, '$10.00');
  assert.equal(steps[steps.length - 1].final, true);
});

test('tints + milestones', () => {
  const events = [
    ev({ id: 'x1', event_type: 'exclusivity_granted', date_start: '2024-01-10' }),
    ev({ id: 'x2', event_type: 'process_paused', date_start: '2024-03-01' }),
    ev({ id: 'o', event_type: 'outreach_by_target', date_start: '2023-12-01' }),
    ev({ id: 's', event_type: 'agreement_signed', date_start: '2024-05-01' }),
  ];
  const tints = buildTints(events);
  assert.deepEqual(tints.map((t) => [t.kind, t.openEnded]), [['exclusivity', true], ['pause', true]]);
  assert.deepEqual(buildMilestones(events).map((m) => m.label), ['first outreach', 'signing']);
});

test('buildDealView: strip is dated-only, undated preserved separately', () => {
  const bundle = {
    deal: { pm_acquirer: 'X', pm_announce_date: '2024-06-01' },
    events: [
      ev({ id: 'v1', event_type: 'board_meeting', date_start: '2024-01-05' }),
      ev({ id: 'v2', event_type: 'fairness_opinion_delivered' }), // undated
    ],
    relationships: [],
    actorsById: {},
    priceTerms: null,
    terminationFees: [],
  };
  const view = buildDealView(bundle);
  assert.equal(view.strip.length, 1);
  assert.equal(view.undated.length, 1);
  assert.ok(view.domains.full[0] > 0);
});

test('headerStats + freshness', () => {
  const bundle = {
    deal: { pm_target: 'T', pm_acquirer: 'A', pm_announce_date: '2024-06-01', storylines_last_run_at: '2024-01-01T00:00:00Z' },
    events: [
      ev({ id: 'h1', event_type: 'indication_received', date_start: '2024-01-01', verbatim_span: '$10.00 per share', actors: [[rocket, 'bidder']] }),
      ev({ id: 'h2', event_type: 'board_meeting', date_start: '2024-02-01', hallucination_check_passed: false, created_at: '2026-07-09T02:00:00Z' }),
    ],
    relationships: [],
    actorsById: {},
    terminationFees: [{ direction: 'target_pays', tier: 'full', amount_usd: 5000000, amount_pct_of_equity: 3.2 }],
    priceTerms: { per_share_cash: 12.5 },
    filings: [{ form_type: 'DEFM14A' }],
  };
  const view = buildDealView(bundle);
  const s = headerStats(bundle, view);
  assert.equal(s.structure, 'All cash');
  assert.equal(s.terminationFee, '$5m (3.2%)');
  assert.equal(s.verifiedPct, 50);
  assert.equal(s.bidderCount, 1); // Rocket made a bid
  assert.equal(structureLabel(null, [{ form_type: 'S-4/A' }]), 'Stock-for-stock');
  assert.equal(structureLabel({ per_share_cash: 10, cvr_present: true }, []), 'All cash + CVR');
  // rules ran before the latest extraction -> stale, named as such
  assert.equal(storylinesFreshness(bundle.deal, bundle.events), 'stale');
  assert.equal(storylinesFreshness({ storylines_last_run_at: null }, bundle.events), 'never_ran');
});

test('advisor coverage: every advisor gets an explicit state, absence included', () => {
  const centerview = { id: 'CV', canonical_name: 'Centerview Partners', actor_type: 'company', is_pseudonym: false };
  const events = [
    ev({ id: 'a1', event_type: 'financial_advisor_engaged', date_start: '2024-01-01', actors: [[goldman, 'target_financial_advisor']] }),
    ev({ id: 'a2', event_type: 'financial_advisor_conflict_disclosed', date_start: '2024-02-01', actors: [[goldman, 'target_financial_advisor']] }),
    ev({ id: 'a3', event_type: 'financial_advisor_conflict_cleared', date_start: '2024-02-05', actors: [[goldman, 'target_financial_advisor']] }),
    ev({ id: 'a4', event_type: 'financial_advisor_engaged', date_start: '2024-01-15', actors: [[centerview, 'bidder_financial_advisor']] }),
  ];
  const coverage = buildAdvisorCoverage({ events, relationships: [] });
  const gs = coverage.find((r) => r.actor.id === 'GS');
  const cv = coverage.find((r) => r.actor.id === 'CV');
  assert.equal(gs.state, 'conflict_cleared');
  assert.equal(cv.state, 'nothing_on_record'); // the absence is the information
});

test('parties matrix: one column per bidder, buy-side counsel assigned, firm variants merged', () => {
  const fenwick = { id: 'FW', canonical_name: 'Fenwick & West LLP', actor_type: 'company', is_pseudonym: false };
  const pw = { id: 'PW', canonical_name: 'Paul, Weiss', actor_type: 'company', is_pseudonym: false };
  const pwLong = { id: 'PW2', canonical_name: 'Paul, Weiss, Rifkind, Wharton & Garrison LLP', actor_type: 'company', is_pseudonym: false };
  const events = [
    ev({ id: 'q1', event_type: 'indication_received', verbatim_span: '$10.00 per share', date_start: '2024-01-01', actors: [[goldman, 'target_financial_advisor'], [fenwick, 'target_legal_counsel'], [rocket, 'bidder']] }),
    ev({ id: 'q2', date_start: '2024-01-05', actors: [[pw, 'bidder_legal_counsel'], [rocket, 'bidder']] }),
    ev({ id: 'q3', date_start: '2024-01-06', actors: [[pwLong, 'bidder_legal_counsel'], [rocket, 'bidder']] }),
  ];
  const bundle = { deal: { pm_target: 'T Inc.', pm_acquirer: 'Rocket Companies, Inc.', pm_announce_date: '2024-06-01' }, events, relationships: [], actorsById: {}, priceTerms: null, terminationFees: [] };
  const view = buildDealView(bundle);
  const m = buildPartiesMatrix(bundle, view);
  assert.ok(m.columns.some((c) => c.id === 'target'));
  assert.ok(m.columns.some((c) => c.id === 'R'));
  assert.ok((m.cells['Financial advisors|target'] || []).some((e) => e.actorId === 'GS'));
  assert.ok((m.cells['Legal counsel|target'] || []).some((e) => e.actorId === 'FW'));
  const rocketCounsel = m.cells['Legal counsel|R'] || [];
  assert.equal(rocketCounsel.length, 1); // firm variants display-merged
  assert.equal(rocketCounsel[0].name, 'Paul, Weiss, Rifkind, Wharton & Garrison LLP');
});

test('parseBidComponents: CVR never sums into the line; fee context never prices a bid', () => {
  const p = parseBidComponents(
    'a revised binding proposal to acquire Metsera for up to $86.25 per share of Metsera common stock, consisting of (i) $65.60 in cash, plus (ii) one non-tradeable CVR representing the right to receive up to $20.65 in cash'
  );
  assert.equal(p.value, 65.6);
  assert.equal(p.cvrTop, 86.25);
  assert.ok(p.cvrLabel.includes('20.65'));
  const q = parseBidComponents('representing an implied value of approximately $82.10 per share including the CVR');
  assert.equal(q.value, 82.1);
  assert.ok(q.label.includes('incl. CVR'));
  assert.notEqual(
    bidKind(ev({ event_type: 'negotiation_meeting', verbatim_span: 'the Company Termination Fee would be only $0.65 per share higher on a per share basis than before' })),
    'priced'
  );
  assert.equal(
    bidKind(ev({ event_type: 'outreach_by_bidder', verbatim_span: 'a revised proposal which included a $500 million regulatory break fee payable to Metsera' })),
    null
  );
});

test('key terms rows + documentation grouping', () => {
  const bundle = {
    events: [
      ev({ id: 'k1', event_type: 'indication_received', date_start: '2024-01-01', verbatim_span: '$10.00 per share' }),
      ev({ id: 'k2', event_type: 'exclusivity_granted', date_start: '2024-02-01' }),
      ev({ id: 'k3', event_type: 'nda_signed', date_start: '2024-01-05' }),
      ev({ id: 'k4', event_type: 'negotiation_meeting', date_start: '2024-01-20', verbatim_span: 'sent a revised draft of the merger agreement' }),
    ],
    terminationFees: [{ id: 'f1', direction: 'target_pays', tier: 'full', amount_usd: 1000000, source_event_id: 'k2', verbatim_span: 'fee text' }],
  };
  const rows = buildKeyTermsRows(bundle);
  assert.equal(rows[0].term, 'Offer price');
  assert.ok(rows.some((r) => r.term.startsWith('Termination fee')));
  const docs = buildDocumentation(bundle.events);
  assert.deepEqual(docs.map((d) => d.group), ['Merger agreement drafts', 'NDAs', 'Exclusivity']);
});
