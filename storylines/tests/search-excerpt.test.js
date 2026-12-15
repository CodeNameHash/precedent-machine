'use strict';

const test = require('node:test'), assert = require('node:assert/strict');
const { sourceExcerpt } = require('../lib/storylines/search-excerpt');
const padding = 'The directors considered the available information. ';

function exact(source, result) {
  assert.equal(result.text, source.slice(result.start, result.end));
  assert.equal(result.truncated, result.start > 0 || result.end < source.length);
  assert(result.start >= 0 && result.end >= result.start && result.end <= source.length);
  if (result.start) assert(/\s/u.test(source[result.start - 1]));
  if (result.end < source.length) assert(/\s/u.test(source[result.end]));
}

test('empty, short and missing source text are safe and unchanged', () => {
  for (const source of ['', '  No financing condition was required.  ', 'Café approval was not assured.']) {
    const result = sourceExcerpt(source, 'approval');
    assert.deepEqual(result, { text: source, start: 0, end: source.length, truncated: false });
  }
  assert.deepEqual(sourceExcerpt(null), { text: '', start: 0, end: 0, truncated: false });
  assert.deepEqual(sourceExcerpt(undefined), sourceExcerpt(''));
});

test('no query or no lexical match selects the beginning, not a substring match', () => {
  const source = padding.repeat(12);
  for (const query of [undefined, '', '   ', 'director', 'not present', '[]']) {
    const result = sourceExcerpt(source, query);
    exact(source, result); assert.equal(result.start, 0); assert(result.text.length <= 352);
    assert(result.truncated);
  }
});

test('a quoted phrase retains exact spacing and preceding negation', () => {
  const source = padding.repeat(9) + 'The Board did not believe that closing   certainty was assured, despite the revised proposal. ' + padding.repeat(8);
  const result = sourceExcerpt(source, '“closing certainty”');
  exact(source, result);
  assert(result.start > 0); assert.match(result.text, /did not believe that closing   certainty was assured/);
  assert(result.text.indexOf('closing') >= 70); assert(result.text.length <= 384);
  assert.equal(sourceExcerpt(source, '“closing certainty”').text, result.text);
});

test('the tightest local cluster wins without stitching distant search words', () => {
  const source = 'Closing was discussed. ' + padding.repeat(9)
    + 'The Board did not consider the closing certainty acceptable. ' + padding.repeat(8) + 'Certainty remained unresolved.';
  const result = sourceExcerpt(source, 'closing certainty');
  exact(source, result); assert.match(result.text, /did not consider the closing certainty acceptable/);
  assert(!result.text.includes('Closing was discussed.')); assert(!result.text.includes('Certainty remained unresolved.'));
  const distant = 'Closing was discussed. ' + padding.repeat(20) + 'Certainty remained unresolved.';
  const selected = sourceExcerpt(distant, 'closing certainty');
  exact(distant, selected); assert(selected.text.length <= 384);
  assert(!(selected.text.includes('Closing') && selected.text.includes('Certainty')));
});

test('Unicode, punctuation and literal currency matches retain source bytes and whole words', () => {
  const source = padding.repeat(8) + 'Café’s comité did not approve $45.00 per share; $145.00 was a different figure. 日本語の資料 remained unchanged. ' + padding.repeat(8);
  for (const query of ['café', '$45.00', '日本語の資料', '“did not approve”']) {
    const result = sourceExcerpt(source, query);
    exact(source, result); assert.match(result.text, /did not approve \$45\.00 per share/);
    assert(!/[\uD800-\uDBFF]$|^[\uDC00-\uDFFF]/u.test(result.text));
  }
  assert.equal(sourceExcerpt(source, '$245.00').start, 0);
});

test('an end match keeps preceding context and records truncation correctly', () => {
  const source = padding.repeat(15) + 'The bidder would not waive the financing condition.';
  const result = sourceExcerpt(source, 'financing');
  exact(source, result); assert.equal(result.end, source.length);
  assert.match(result.text, /would not waive the financing condition\.$/);
  assert(result.text.length <= 352); assert.equal(result.truncated, true);
});

test('custom and invalid limits preserve exact source slices without mutating inputs', () => {
  const source = padding.repeat(15), before = source;
  for (const limit of [80, 160.8, 320, NaN, Infinity, 0, -20, null]) {
    const result = sourceExcerpt(source, 'information', limit);
    exact(source, result);
    const budget = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 320;
    assert(result.text.length <= budget + 64);
  }
  assert.equal(source, before);
  const word = 'indivisible'.repeat(35);
  assert.deepEqual(sourceExcerpt(word), { text: word, start: 0, end: word.length, truncated: false });
});
