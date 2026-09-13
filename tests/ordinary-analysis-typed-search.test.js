'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { compileOrdinaryAnalysisTypedSearch }
  = require('../lib/client/ordinary-analysis-typed-search');

const scopes = ['secureworks-sophos-reviewed', 'metsera-pfizer-draft'];

function compile(input, scopeKeys = scopes) {
  return compileOrdinaryAnalysisTypedSearch({ input, scopeKeys });
}

test('compiles the explicit Board-response term into the ordinary 1.1 query only', () => {
  const result = compile('Board responses to proposals');
  assert.equal(result.ok, true);
  assert.deepEqual(result.query, {
    schema: 'storylines-ordinary-analysis-search-query/1.1.0',
    scope_keys: scopes,
    bidder: null,
    event: null,
    date_from: null,
    date_to: null,
    cursor: null,
    limit: 20,
    text: null,
    topic: 'PROPOSAL_RESPONSE'
  });
  assert.match(result.interpretation, /Board responses to proposals/);
  assert.equal(result.broader_search, null);
  const encoded = JSON.stringify(result);
  for (const foreign of ['job_id', 'storyline_release_id', 'result', 'lanes', 'ir', 'classification']) {
    assert.equal(encoded.includes(`"${foreign}"`), false);
  }
});

test('compiles every ordinary filter and preserves the selected saved scopes in caller order', () => {
  const result = compile('All saved events; bidder: Pfizer; event: Board decisions; '
    + 'from: 2025-01-01; to: 2025-09-30; words: closing certainty');
  assert.equal(result.ok, true);
  assert.deepEqual(result.query, {
    schema: 'storylines-ordinary-analysis-search-query/1.1.0',
    scope_keys: scopes,
    bidder: 'Pfizer',
    event: 'governance.decision',
    date_from: '2025-01-01',
    date_to: '2025-09-30',
    cursor: null,
    limit: 20,
    text: 'closing certainty',
    topic: null
  });
  assert.match(result.interpretation, /literal words "closing certainty"/);
});

test('normalises only case, spacing and clause order while keeping literal values exact', () => {
  const first = compile('  show   BOARD RESPONSES TO PROPOSALS ; words: Regulatory concerns ; bidder: Pfizer  ');
  const second = compile('Board responses to proposals; bidder: Pfizer; words: Regulatory concerns');
  assert.equal(first.ok, true);
  assert.deepEqual(first.query, second.query);
  assert.equal(first.normalized_input,
    'show BOARD RESPONSES TO PROPOSALS ; words: Regulatory concerns ; bidder: Pfizer');
  assert.equal(compile('find board responses to proposals').query.topic, 'PROPOSAL_RESPONSE');
  assert.equal(compile('show all saved events').query.topic, null);
});

test('refuses legal classification and keeps the broader Board search behind a separate offer', () => {
  for (const input of ['Outright rejections; bidder: Pfizer', 'Conditional refusals; bidder: Pfizer',
    'Reasons for saying no to a bid; bidder: Pfizer', 'Board said no to proposals; bidder: Pfizer',
    'Bids the Board did not accept; bidder: Pfizer']) {
    const result = compile(input);
    assert.equal(result.ok, false);
    assert.equal(result.failure.reason, 'LEGAL_CLASSIFICATION_UNSUPPORTED');
    assert.equal(result.query, null);
    assert.equal(result.broader_search.label, 'Search Board responses to proposals');
    assert.match(result.broader_search.note, /includes discussion and conditional responses/i);
    assert.match(result.broader_search.note, /does not establish rejection/i);
    assert.equal(result.broader_search.query.topic, 'PROPOSAL_RESPONSE');
    assert.equal(result.broader_search.query.bidder, 'Pfizer');
    assert.deepEqual(result.broader_search.query.scope_keys, scopes);
  }
});

test('treats an explicit words clause as literal text, not a rejection classification', () => {
  const result = compile('Board responses to proposals; words: rejected');
  assert.equal(result.ok, true);
  assert.equal(result.query.text, 'rejected');
  assert.match(result.interpretation, /literal words "rejected"/);
  assert.doesNotMatch(result.interpretation, /classified/i);
});

test('fails closed on unknown, duplicate, malformed, invalid-date, invalid-event and invalid-scope input', () => {
  const cases = [
    [compile('Board responses to proposals; bidder: Pfizer; bidder: Metsera'), 'DUPLICATE_FILTER'],
    [compile('Board responses to proposals; reason: inadequate'), 'UNKNOWN_FILTER'],
    [compile('Board responses to proposals; bidder Pfizer'), 'MALFORMED_FILTER'],
    [compile('Board responses to proposals; from: 2025-02-30'), 'INVALID_DATE'],
    [compile('Board responses to proposals; event: Rejections'), 'INVALID_EVENT'],
    [compile('All saved events; from: 2025-09-30; to: 2025-01-01'), 'INVALID_DATE_RANGE'],
    [compile('All saved events', ['valid-scope', 'valid-scope']), 'INVALID_SCOPE'],
    [compile('All saved events', ['INVALID SCOPE']), 'INVALID_SCOPE']
  ];
  for (const [result, reason] of cases) {
    assert.equal(result.ok, false);
    assert.equal(result.failure.reason, reason);
    assert.equal(typeof result.failure.message, 'string');
    assert.equal(result.query, null);
    assert.equal(result.broader_search, null);
  }
});

test('does not offer an adjacent broad search for an unrelated unsupported request', () => {
  const result = compile('Compare adviser fees across deals');
  assert.equal(result.ok, false);
  assert.equal(result.failure.reason, 'REQUEST_UNSUPPORTED');
  assert.equal(result.query, null);
  assert.equal(result.broader_search, null);
});
