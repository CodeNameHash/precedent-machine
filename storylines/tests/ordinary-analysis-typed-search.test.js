'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { compileOrdinaryAnalysisTypedSearch }
  = require('../lib/client/ordinary-analysis-typed-search');
const { ORDINARY_SEARCH_EVENTS, ORDINARY_SEARCH_EVENT_LABELS, ORDINARY_SEARCH_EVENT_TERMS }
  = require('../lib/storylines/ordinary-analysis-search-vocabulary');

const scopes = ['secureworks-sophos-reviewed', 'metsera-pfizer-draft'];

function compile(input, scopeKeys = scopes) {
  return compileOrdinaryAnalysisTypedSearch({ input, scopeKeys });
}

test('compiles the explicit Board-response term into the source-backed 1.2 query', () => {
  const result = compile('Board responses to proposals');
  assert.equal(result.ok, true);
  assert.deepEqual(result.query, {
    schema: 'storylines-ordinary-analysis-search-query/1.2.0',
    scope_keys: scopes,
    bidder: null,
    event: null,
    date_from: null,
    date_to: null,
    cursor: null,
    limit: 20,
    text: null,
    topic: 'PROPOSAL_RESPONSE',
    response_category: null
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
  assert.match(result.interpretation, /all search words "closing certainty"/);
});

test('normalises only case, spacing and clause order while keeping literal values exact', () => {
  const first = compile('  show   BOARD RESPONSES TO PROPOSALS ; words: Regulatory concerns ; bidder: Pfizer  ');
  const second = compile('Board responses to proposals; bidder: Pfizer; words: Regulatory concerns');
  assert.equal(first.ok, true);
  assert.deepEqual(first.query, second.query);
  assert.equal(first.normalized_input,
    'show BOARD RESPONSES TO PROPOSALS ; words: Regulatory concerns ; bidder: Pfizer');
  assert.equal(compile('find board responses to proposals').query.topic, 'PROPOSAL_RESPONSE');
  assert.equal(compile('find proposal responses').query.response_category, null);
  assert.equal(compile('show all saved events').query.topic, null);
});

test('compiles one bounded natural Board-response question with supported qualifiers', () => {
  const result = compile('What did the Board say about proposals from Pfizer between '
    + '2025-01-01 and 2025-09-30 mentioning "closing certainty"?');
  assert.equal(result.ok, true);
  assert.deepEqual(result.query, {
    schema: 'storylines-ordinary-analysis-search-query/1.2.0',
    scope_keys: scopes,
    bidder: 'Pfizer',
    event: null,
    date_from: '2025-01-01',
    date_to: '2025-09-30',
    cursor: null,
    limit: 20,
    text: 'closing certainty',
    topic: 'PROPOSAL_RESPONSE',
    response_category: null
  });
  assert.match(result.interpretation, /Board responses to proposals/);
  assert.match(result.interpretation, /bidder "Pfizer"/);
  assert.match(result.interpretation, /all search words "closing certainty"/);
});

test('compiles ordinary request forms for existing event types only', () => {
  const cases = [
    ['Show me Board decisions involving Pfizer from 2025-01-01 to 2025-09-30',
      'governance.decision', 'Pfizer', '2025-01-01', '2025-09-30', null],
    ['Which meetings mention "regulatory concerns"?',
      'meeting.occurrence', null, null, null, 'regulatory concerns'],
    ['Find proposals from Pfizer', 'bid.proposal', 'Pfizer', null, null, null],
    ['List adviser opinions on or after 2025-06-01',
      'adviser.opinion', null, '2025-06-01', null, null],
    ['Show signing on or before 2025-09-30',
      'process.signing', null, null, '2025-09-30', null]
  ];
  for (const [input, event, bidder, dateFrom, dateTo, text] of cases) {
    const result = compile(input);
    assert.equal(result.ok, true, input);
    assert.equal(result.query.event, event, input);
    assert.equal(result.query.bidder, bidder, input);
    assert.equal(result.query.date_from, dateFrom, input);
    assert.equal(result.query.date_to, dateTo, input);
    assert.equal(result.query.text, text, input);
    assert.equal(result.query.topic, null, input);
  }
});

test('shared vocabulary supplies every compiler phrase and one unique labelled event option', () => {
  assert.ok(Object.isFrozen(ORDINARY_SEARCH_EVENTS));
  assert.ok(Object.isFrozen(ORDINARY_SEARCH_EVENT_LABELS));
  assert.ok(Object.isFrozen(ORDINARY_SEARCH_EVENT_TERMS));
  assert.equal(ORDINARY_SEARCH_EVENTS.length, 26);
  assert.equal(new Set(ORDINARY_SEARCH_EVENTS.map(row => row.concept_id)).size, 26);
  assert.equal(new Set(ORDINARY_SEARCH_EVENTS.map(row => row.label)).size, 26);
  for (const row of ORDINARY_SEARCH_EVENTS) {
    assert.ok(Object.isFrozen(row));
    assert.ok(Object.isFrozen(row.accepted_phrases));
    for (const phrase of row.accepted_phrases) {
      const result = compile(`Show ${phrase}`);
      assert.equal(result.ok, true, phrase);
      assert.equal(result.query.event, row.concept_id, phrase);
    }
  }
});

test('inherited object names cannot become event or response-category terms', () => {
  for (const name of ['constructor', '__proto__', 'prototype', 'toString']) {
    for (const input of [name, `all saved events; event: ${name}`,
      `all saved events; response: ${name}`]) {
      const result = compile(input);
      assert.equal(result.ok, false, input);
      assert.equal(result.query, null, input);
    }
  }
});

test('keeps quoted rejection wording as literal text and never classifies it', () => {
  const result = compile('Show meetings mentioning "did not accept or rejected"');
  assert.equal(result.ok, true);
  assert.equal(result.query.event, 'meeting.occurrence');
  assert.equal(result.query.text, 'did not accept or rejected');
  assert.equal(result.query.topic, null);
  assert.match(result.interpretation, /all search words "did not accept or rejected"/);
});

test('refuses a natural event subject that conflicts with an explicit event filter', () => {
  const result = compile('Which meetings; event: Board decisions');
  assert.equal(result.ok, false);
  assert.equal(result.failure.reason, 'DUPLICATE_FILTER');
  assert.equal(result.query, null);
});

test('fails closed on negation, ambiguity and unsupported natural constraints', () => {
  const cases = [
    ['Show Board decisions not involving Pfizer', 'UNSUPPORTED_CONSTRAINT'],
    ['Show meetings or Board decisions', 'AMBIGUOUS_REQUEST'],
    ['Show proposals from Pfizer about price', 'UNSUPPORTED_LANGUAGE'],
    ['Find proposals from Pfizer and Novo', 'AMBIGUOUS_REQUEST'],
    ['Find proposals from Pfizer worth $40', 'UNSUPPORTED_LANGUAGE'],
    ['Find proposals from Pfizer in 2025', 'UNSUPPORTED_LANGUAGE'],
    ['Find proposals from Pfizer on 2025-01-01', 'UNSUPPORTED_LANGUAGE'],
    ['Show Board decisions with more than two conditions', 'UNSUPPORTED_CONSTRAINT'],
    ['Show meetings after 2025-01-01', 'UNSUPPORTED_CONSTRAINT'],
    ['Show meetings mentioning regulatory concerns', 'UNSUPPORTED_LANGUAGE'],
    ['Show meetings containing exact wording "closing certainty"', 'UNSUPPORTED_CONSTRAINT'],
    ['Show meetings mention "regulatory concerns', 'MALFORMED_NATURAL_QUERY'],
    ['Show proposals from Pfizer from Novo', 'DUPLICATE_FILTER']
  ];
  for (const [input, reason] of cases) {
    const result = compile(input);
    assert.equal(result.ok, false, input);
    assert.equal(result.failure.reason, reason, input);
    assert.equal(result.query, null, input);
    assert.equal(result.broader_search, null, input);
  }
});

test('requires quotation marks for a bidder name that needs natural-language separators', () => {
  const result = compile('Find proposals from "Procter and Gamble" between '
    + '2025-01-01 and 2025-09-30');
  assert.equal(result.ok, true);
  assert.equal(result.query.bidder, 'Procter and Gamble');
  assert.equal(result.query.date_from, '2025-01-01');
  assert.equal(result.query.date_to, '2025-09-30');
});

test('validates natural-language date ranges without weakening exact date rules', () => {
  const invalid = compile('Show meetings between 2025-02-30 and 2025-03-10');
  assert.equal(invalid.ok, false);
  assert.equal(invalid.failure.reason, 'INVALID_DATE');
  const reversed = compile('Show meetings between 2025-09-30 and 2025-01-01');
  assert.equal(reversed.ok, false);
  assert.equal(reversed.failure.reason, 'INVALID_DATE_RANGE');
});

test('does not drop a natural qualifier from a refused classification request', () => {
  for (const input of ["Why did the Board reject Pfizer's bid?",
    'Reasons for rejecting bids from Pfizer', 'Why did Pfizer reject proposals?',
    'Find proposals rejected in 2025', 'Show rejected proposals over $40']) {
    const result = compile(input);
    assert.equal(result.ok, false, input);
    assert.equal(result.failure.reason, 'LEGAL_CLASSIFICATION_UNSUPPORTED', input);
    assert.equal(result.broader_search, null, input);
    assert.match(result.failure.message, /cannot compile every part/i, input);
  }
});

test('refuses legal classification and keeps the broader Board search behind a separate offer', () => {
  for (const input of ['Reasons for saying no to a bid; bidder: Pfizer',
    'Board said no to proposals; bidder: Pfizer',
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

test('compiles only exact saved response categories into the 1.2 query', () => {
  const cases = [
    ['Outright rejections; bidder: Pfizer', 'OUTRIGHT_REJECTION'],
    ['Conditional refusals; bidder: Pfizer', 'CONDITIONAL_REFUSAL'],
    ['Concerns without rejection; bidder: Pfizer', 'CONCERN_WITHOUT_REJECTION'],
    ['Board responses to proposals; response: outright rejection', 'OUTRIGHT_REJECTION'],
    ['Proposal responses; response category: concern without rejection',
      'CONCERN_WITHOUT_REJECTION'],
    ['Board responses to proposals; response: outright rejection; event: Board decisions',
      'OUTRIGHT_REJECTION'],
    ['Board responses to proposals; response: CONDITIONAL_REFUSAL', 'CONDITIONAL_REFUSAL']
  ];
  for (const [input, responseCategory] of cases) {
    const result = compile(input);
    assert.equal(result.ok, true, input);
    assert.equal(result.query.schema, 'storylines-ordinary-analysis-search-query/1.2.0', input);
    assert.equal(result.query.topic, 'PROPOSAL_RESPONSE', input);
    assert.equal(result.query.response_category, responseCategory, input);
    assert.match(result.interpretation, /saved response category/i, input);
  }
  assert.equal(compile('Proposal responses; response: outright rejection; event: Board decisions')
    .query.event, 'governance.decision');
  assert.equal(compile('rejections; bidder: Pfizer').failure.reason,
    'LEGAL_CLASSIFICATION_UNSUPPORTED');
});

test('fails closed on unknown or duplicate response category filters', () => {
  const cases = [
    ['Board responses to proposals; response: probably rejected', 'INVALID_RESPONSE_CATEGORY'],
    ['Outright rejections; response: outright rejection', 'DUPLICATE_FILTER']
  ];
  for (const [input, reason] of cases) {
    const result = compile(input);
    assert.equal(result.ok, false, input);
    assert.equal(result.failure.reason, reason, input);
    assert.equal(result.query, null, input);
  }
});

test('treats an explicit words clause as literal text, not a rejection classification', () => {
  const result = compile('Board responses to proposals; words: rejected');
  assert.equal(result.ok, true);
  assert.equal(result.query.text, 'rejected');
  assert.match(result.interpretation, /all search words "rejected"/);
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
