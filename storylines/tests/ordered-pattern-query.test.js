'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { queryOrderedPattern, exactDate, orderedSequences } = require('../lib/server/ordered-pattern-query');
const { parseFilters } = require('../lib/server/completed-deal-search');
const { searchHref, saveQuery, readSavedQueries, distinctDisclosedValue } = require('../lib/client/completed-deal-queries');
const key = 'exclusivity-resisted-then-granted';
const selection = { selection_kind: 'COMBINED_READING', registration_key: 'test',
  transaction_id: 'a'.repeat(64), reading_revision: 'b'.repeat(64) };
const deal = { label: 'Target / Buyer', revision: selection.reading_revision, selection };
function record(id, date, statement, party = 'Buyer', overrides = {}) {
  return { record_ref: { record_id: id, concept_id: 'negotiation.event' }, owner_event_id: 'occurrence:' + id.repeat(64),
    value: { negotiation_date: date, actors: ['Target', party], position_owner: 'Target', disclosed_position: statement },
    coded_search_eligible: true, held_fields: [], source: [{ evidence_span_id: id, quotation: `${statement} Target and ${party}.` }], ...overrides };
}
const resistance = () => record('a', '2025-01-01', 'Target refused to grant exclusivity to Buyer.');
const agreement = () => record('b', '2025-01-11', 'Target and Buyer entered into an exclusivity agreement.');
const run = (records, filters = {}) => queryOrderedPattern({ index: { records }, patternKey: key, deal, filters });

test('ordered pattern matches source-supported facts and calculates calendar days with pinned event links', () => {
  const result = run([agreement(), resistance()]);
  assert.equal(result.matches.length, 1); assert.equal(result.matches[0].elapsedDays, 10);
  assert.deepEqual(result.matches[0].steps.map(step => step.date), ['2025-01-01', '2025-01-11']);
  assert.equal(result.matches[0].party, 'Buyer');
  for (const step of result.matches[0].steps) {
    assert(step.evidence.length); assert(step.href.includes(selection.reading_revision));
    assert(step.href.includes(encodeURIComponent(step.event_id)));
  }
  assert.equal(exactDate('February 29, 2024'), '2024-02-29');
  assert.equal(exactDate('February 29, 2025'), null); assert.equal(exactDate('January 2025'), null);
});

test('an explicit rejection followed by later acceptance counts for the same bidder', () => {
  const result=run([record('a','2025-01-01','Target rejected the request for exclusivity from Buyer.'),
    record('b','2025-01-11','Target accepted exclusivity with Buyer.')]);
  assert.equal(result.matches.length,1);assert.equal(result.matches[0].party,'Buyer');
  assert.equal(result.matches[0].elapsedDays,10);
});

test('refusal, grant and topic words must concern actual exclusivity rather than conditions, requests or other terms', () => {
  for (const text of ['Target would have entered into an exclusivity agreement with Buyer.',
    'Target had not entered into an exclusivity agreement with Buyer.',
    'Target requested exclusivity from Buyer.', 'Target authorised management to enter exclusivity with Buyer if the price improved.',
    'Target accepted exclusivity with Buyer if its board later approved the price.',
    'Target entered into an exclusivity agreement with Buyer subject to later Board approval.',
    'Target accepted exclusivity with Buyer provided that its board later approved the price.',
    'Target accepted Buyer’s bid and discussed exclusivity.', 'Target agreed to terminate exclusivity with Buyer.',
    'Target signed a draft exchange letter concerning exclusivity with Buyer.']) {
    assert.equal(run([resistance(), record('b', '2025-01-11', text)]).matches.length, 0, text);
  }
  for (const text of ['Target had not refused exclusivity to Buyer.',
    'If Target refused to grant exclusivity to Buyer, Buyer might withdraw.',
    'Target rejected the price but accepted exclusivity with Buyer.']) {
    assert.equal(run([record('a', '2025-01-01', text), agreement()]).matches.length, 0, text);
  }
});

test('a supporting exclusivity clause cannot concern a different named bidder', () => {
  const bidder={record_ref:{record_id:'c',concept_id:'bid.proposal'},value:{bidder:'Other Buyer'}};
  const incorrect={...resistance(),source:[{quotation:'Target refused exclusivity to Other Buyer. Target later met Buyer.'}]};
  assert.equal(run([incorrect,agreement(),bidder]).matches.length,0);
  const separateMention={...agreement(),source:[{quotation:'Target accepted exclusivity with Other Buyer. Target also discussed Buyer.'}]};
  assert.equal(run([resistance(),separateMention,bidder]).matches.length,0);
});

test('matches cannot join different bidders, reverse dates, same-day events or unsupported saved summaries', () => {
  const bidder = { record_ref: { record_id: 'c', concept_id: 'bid.proposal' }, value: { bidder: 'Other Buyer' } };
  assert.equal(run([resistance(), record('b', '2025-01-11', 'Target and Other Buyer entered into an exclusivity agreement.', 'Other Buyer'), bidder]).matches.length, 0);
  const other = run([record('a', '2025-01-01', 'Target refused to grant exclusivity to Other Buyer.', 'Other Buyer'),
    record('b', '2025-01-11', 'Target and Other Buyer entered into an exclusivity agreement.', 'Other Buyer'), bidder]);
  assert.equal(other.matches[0].party, 'Other Buyer');
  assert.equal(run([resistance(), { ...agreement(), value: { ...agreement().value, negotiation_date: '2024-12-31' } }]).matches.length, 0);
  const sameDay = run([resistance(), { ...agreement(), value: { ...agreement().value, negotiation_date: '2025-01-01' } }]);
  assert.equal(sameDay.matches.length, 0); assert.equal(sameDay.coverage.sameDayOrderUnresolved, true);
  const missingSource = run([{ ...resistance(), source: [{ quotation: 'The Board discussed a transaction.' }] }, agreement()]);
  assert.equal(missingSource.matches.length, 0); assert.equal(missingSource.coverage.omitted.source, 1);
  const held = run([{ ...resistance(), held_fields: [{ field: 'disclosed_position' }] }, agreement()]);
  assert.equal(held.matches.length, 0); assert.equal(held.coverage.omitted.held, 1);
});

test('one sequence per grant uses the earliest eligible resistance, with later resistance available for a narrower query', () => {
  const later = record('c', '2025-01-04', 'Target sought to reduce the exclusivity period requested by Buyer.');
  assert.equal(run([resistance(), later, agreement()]).matches[0].elapsedDays, 10);
  assert.equal(run([resistance(), later, agreement()], { from: '2025-01-03' }).matches[0].elapsedDays, 7);
  assert.equal(run([resistance(), later, agreement()], { q: 'reduce' }).matches[0].elapsedDays, 7);
  assert.equal(run([resistance(), agreement()], { party: 'Other Buyer' }).matches.length, 0);
  assert.equal(run([resistance(), agreement()], { to: '2025-01-10' }).matches.length, 0);
  const secondGrant = record('d', '2025-01-20', 'Target and Buyer entered into an exclusivity agreement.');
  assert.equal(run([resistance(), agreement(), secondGrant]).matches.length, 1);
});

test('the sequence engine supports another ordered pattern without changing query routing or result rendering', () => {
  const stages = ['start', 'middle', 'finish'].map(key => ({ key }));
  const facts = stages.map((stage, i) => ({ stage: stage.key, stageIndex: i, date: `2025-02-0${i + 1}`,
    record_id: String(i), event_id: String(i), party: 'Buyer', target: 'Target' }));
  assert.equal(orderedSequences(facts, stages)[0].elapsedDays, 2);
  assert.equal(orderedSequences(facts.filter(row => row.stageIndex !== 1), stages).length, 0);
});

test('pattern queries have durable validated links and saved filters', () => {
  assert.equal(parseFilters({ pattern: key }).pattern, key);
  assert.throws(() => parseFilters({ pattern: 'unknown-pattern' }), /QUERY_INVALID/);
  const filters = { pattern: key, party: 'Buyer' };
  assert(searchHref(filters).includes('pattern=' + key));
  let value;
  const storage = { getItem: () => value, setItem: (_, next) => { value = next; } };
  saveQuery(storage, filters, 'Sequence');
  assert.deepEqual(readSavedQueries(storage)[0].filters, filters);
});

test('event chains resolve to a supported ordered pattern and keep optional filters', () => {
  const filters = parseFilters({ event1: 'exclusivity_resisted', event2: 'exclusivity_granted',
    party: 'Buyer', q: 'board', from: '2025-01-01', to: '2025-02-01' });
  assert.equal(filters.pattern, key);
  assert.equal(filters.party, 'Buyer'); assert.equal(filters.q, 'board');
  assert(searchHref(filters).includes('event1=exclusivity_resisted'));
  assert.throws(() => parseFilters({ event1: 'exclusivity_resisted' }), /QUERY_INVALID/);
  assert.throws(() => parseFilters({ event1: 'exclusivity_granted', event2: 'exclusivity_resisted' }), /QUERY_INVALID/);
  assert.throws(() => parseFilters({ event2: 'exclusivity_granted', event3: 'bid_raised' }), /QUERY_INVALID/);
});

const runValue = (patternKey, records, filters = {}) => queryOrderedPattern({ index: { records }, patternKey, deal, filters });
const rejectedBid = () => record('a', '2025-01-01', 'Target rejected the proposal from Buyer at $120.00 per share.');
function bid(id = 'b', date = '2025-01-11', consideration = '$135.00 per share in cash', party = 'Buyer') {
  return { record_ref: { record_id: id, concept_id: 'bid.proposal' }, owner_event_id: 'occurrence:' + id.repeat(64),
    value: { proposal_date: date, bidder: party, target: 'Target', consideration }, held_fields: [],
    source: [{ evidence_span_id: id, quotation: `${party} sent Target a proposal for ${consideration}.` }] };
}
const bidPattern = 'bid-rejected-then-raised', feePattern = 'draft-termination-fee-changed';

test('bid rejection followed by a higher disclosed same-bidder price shows both values and sources', () => {
  const result = runValue(bidPattern, [rejectedBid(), bid()]);
  assert.equal(result.matches.length, 1); assert.equal(result.matches[0].elapsedDays, 10);
  assert.deepEqual(result.matches[0].steps.map(step => step.valueDisplay), ['$120.00 per share', '$135.00 per share']);
  assert(result.matches[0].steps.every(step => step.evidence.length && step.href.includes(selection.reading_revision)));
  assert.equal(parseFilters({ pattern: bidPattern }).pattern, bidPattern);
  assert.equal(runValue(bidPattern, [rejectedBid(), bid()], { from: '2025-01-02' }).matches.length, 0);
});

test('bid comparison does not invent undisclosed values or compare conditions, bidders or currencies', () => {
  for (const consideration of ['$120.00 per share in cash', '$110.00 per share in cash',
    'Up to $135.00 per share including a contingent CVR', '$135.00 per share plus stock',
    'Stock consideration of $135.00 per share',
    'C$135.00 per share', 'An implied value of $135.00 per share', '$130.00 to $140.00 per share']) {
    assert.equal(runValue(bidPattern, [rejectedBid(), bid('b', '2025-01-11', consideration)]).matches.length, 0, consideration);
  }
  for (const text of ['Target said Buyer’s offer was inadequate.',
    'Target had not rejected the proposal from Buyer at $120.00 per share.',
    'If Target rejected the proposal from Buyer at $120.00 per share, Buyer would withdraw.',
    'Target rejected a voting trust agreement for Buyer’s proposal at $120.00 per share.']) {
    assert.equal(runValue(bidPattern, [record('a', '2025-01-01', text), bid()]).matches.length, 0, text);
  }
  assert.equal(runValue(bidPattern, [rejectedBid(), bid('b', '2025-01-11', '$135.00 per share', 'Other Buyer')]).matches.length, 0);
  assert.equal(runValue(bidPattern, [rejectedBid(), bid('b', '2025-01-01')]).matches.length, 0);
  assert.equal(runValue(bidPattern, [{ ...rejectedBid(), source: [{ quotation: 'Target discussed the proposal from Buyer.' }] }, bid()]).matches.length, 0);
  assert.equal(runValue(bidPattern, [rejectedBid(), { ...bid(), held_fields: ['consideration'] }]).matches.length, 0);
});

test('an expressly increased later bid can match an undisclosed rejected price without invented arithmetic', () => {
  const first = record('a', '2025-01-01', 'Target said Buyer’s offer was inadequate.');
  const next = bid('b', '2025-01-11', 'Up to $135.00 per share, including a CVR.');
  next.source.push({ evidence_span_id: 'increase', quotation: 'Buyer conveyed that it would increase its proposal to acquire Target.' });
  const result = runValue(bidPattern, [first, next]);
  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].steps[0].valueDisplay, 'Not disclosed in this rejection');
  assert.equal(result.matches[0].steps[1].valueDisplay, next.value.consideration);
  assert.match(result.matches[0].comparisonNote, /No price difference/);
  next.source[1].quotation = 'Target requested that Buyer increase its proposal.';
  assert.equal(runValue(bidPattern, [first, next]).matches.length, 0);
  next.source[1].quotation = 'Buyer could increase its proposal.';
  assert.equal(runValue(bidPattern, [first, next]).matches.length, 0);
});

test('bid sequences use the latest rejection rather than an older lower price', () => {
  const latest = record('c', '2025-01-05', 'Target rejected the proposal from Buyer at $140.00 per share.');
  assert.equal(runValue(bidPattern, [rejectedBid(), latest, bid()]).matches.length, 0);
  const result = runValue(bidPattern, [rejectedBid(), latest, bid('b', '2025-01-11', '$145.00 per share')]);
  assert.equal(result.matches[0].elapsedDays, 6);
  assert.equal(result.matches[0].steps[0].valueDisplay, '$140.00 per share');
});

function fee(id, date, amount, payer = 'Target', kind = 'fiduciary') {
  const statement = `The revised draft Merger Agreement included a ${kind} termination fee payable by ${payer} equal to ${amount}.`;
  return record(id, date, statement);
}

test('later draft changes compare the same payer and fee type without claiming economic increase', () => {
  const first = fee('a', '2025-01-01', '$300 million');
  const next = fee('b', '2025-01-04', '3% of Target’s equity value');
  const result = runValue(feePattern, [first, next]);
  assert.equal(result.matches.length, 1); assert.equal(result.matches[0].elapsedDays, 3);
  assert.equal(result.matches[0].subject, 'Fiduciary termination fee payable by Target');
  assert.deepEqual(result.matches[0].steps.map(step => step.valueDisplay), ['$300 million', '3% of Target’s equity value']);
  assert.equal(runValue(feePattern, [first, fee('b', '2025-01-04', '$400 million', 'Buyer')]).matches.length, 0);
  assert.equal(runValue(feePattern, [first, fee('b', '2025-01-04', '$400 million', 'Target', 'regulatory')]).matches.length, 0);
  assert.equal(runValue(feePattern, [first, fee('b', '2025-01-04', '$300.0 million')]).matches.length, 0);
  assert.equal(runValue(feePattern, [first, fee('b', '2025-01-04', '$0.3 billion')]).matches.length, 0);
  assert.equal(parseFilters({ pattern: feePattern }).pattern, feePattern);
});

test('draft changes preserve unknown amounts and distinguish removal from zero', () => {
  const first = fee('a', '2025-01-01', '$300 million');
  const reduced = record('b', '2025-01-04', 'The revised draft Merger Agreement reduced the fiduciary termination fee payable by Target.');
  const result = runValue(feePattern, [first, reduced]);
  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].steps[1].valueDisplay, 'Reduced; amount not disclosed');
  const removed = record('b', '2025-01-04', 'The revised draft Merger Agreement removed the fiduciary termination fee payable by Target.');
  assert.equal(runValue(feePattern, [first, removed]).matches[0].steps[1].valueDisplay, 'Removed from the draft');
  assert.equal(runValue(feePattern, [reduced, fee('c', '2025-01-05', '$250 million')]).matches.length, 0);
});

test('draft queries exclude missing source support, planned drafts and ambiguous intervening drafts', () => {
  const first = fee('a', '2025-01-01', '$300 million'), next = fee('c', '2025-01-05', '$400 million');
  for (const text of ['Buyer requested that the next draft Merger Agreement include a fiduciary termination fee payable by Target equal to $350 million.',
    'The draft Merger Agreement would have included a fiduciary termination fee payable by Target equal to $350 million.',
    'The draft Merger Agreement included other changes but had not reduced the fiduciary termination fee payable by Target.',
    'The draft Merger Agreement included no fiduciary termination fee payable by Target equal to $350 million.']) {
    assert.equal(runValue(feePattern, [first, record('b', '2025-01-04', text)]).matches.length, 0, text);
  }
  assert.equal(runValue(feePattern, [first, { ...next, source: [{ quotation: 'Buyer discussed termination fees.' }] }]).matches.length, 0);
  assert.equal(runValue(feePattern, [first, { ...next, held_fields: ['disclosed_position'] }]).matches.length, 0);
  const open = record('b', '2025-01-04', 'The revised draft Merger Agreement identified termination fee amounts as open issues, without proposing specific amounts.');
  assert.equal(runValue(feePattern, [first, open, next]).matches.length, 0);
  const sameDay = fee('d', '2025-01-01', '$350 million');
  assert.equal(runValue(feePattern, [first, sameDay, next]).matches.length, 0);
});

test('value display omits a repeated statement but keeps a distinct amount or qualification', () => {
  const statement = 'Up to $70.00 per share, including $47.50 in cash and a CVR.';
  assert.equal(distinctDisclosedValue({ statement, valueDisplay: statement }), null);
  assert.equal(distinctDisclosedValue({ statement, valueDisplay: '  ' + statement.replace(/ /g, '  ') + ' ' }), null);
  assert.equal(distinctDisclosedValue({ statement, valueDisplay: '$70.00 per share' }), '$70.00 per share');
  assert.equal(distinctDisclosedValue({ statement }), null);
  assert.equal(distinctDisclosedValue({ statement: 'The draft included the fee.', valueDisplay: '7.5% of Target’s enterprise value',
    valueQualification: 'plus an additional fee in specified circumstances' }),
  '7.5% of Target’s enterprise value, plus an additional fee in specified circumstances');
});

test('additional-fee qualification is displayed only on its supported fee and does not change matching', () => {
  const earlier = record('a', '2025-01-01', 'The revised draft Merger Agreement included a fiduciary termination fee payable by Target equal to 4% of Target’s enterprise value and a regulatory termination fee payable by Buyer equal to 7.5% of Target’s enterprise value, plus an additional fee in specified circumstances.');
  const later = record('b', '2025-01-05', 'The revised draft Merger Agreement included a fiduciary termination fee payable by Target equal to $300 million and a regulatory termination fee payable by Buyer equal to $400 million.');
  const result = runValue(feePattern, [earlier, later]);
  assert.equal(result.matches.length, 2);
  const fiduciary = result.matches.find(match => match.subject.startsWith('Fiduciary'));
  const regulatory = result.matches.find(match => match.subject.startsWith('Regulatory'));
  assert.equal(fiduciary.steps[0].valueQualification, null);
  assert.equal(regulatory.steps[0].valueQualification, 'plus an additional fee in specified circumstances');
  assert.equal(regulatory.steps[0].comparison.display, '7.5% of Target’s enterprise value');
  assert.match(distinctDisclosedValue(regulatory.steps[0]), /plus an additional fee in specified circumstances/);
  const noSourceQualification = { ...earlier, source: earlier.source.map(source => ({ ...source,
    quotation: source.quotation.replace(', plus an additional fee in specified circumstances', '') })) };
  const unsupported = runValue(feePattern, [noSourceQualification, later]);
  assert.equal(unsupported.matches.length, result.matches.length);
  assert.equal(unsupported.matches.find(match => match.subject.startsWith('Regulatory')).steps[0].valueQualification, null);
});
