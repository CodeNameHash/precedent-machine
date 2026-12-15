// Progressive context expansion around a span.
//
// Ben, 2026-07-26: "When you hit show disclosure, have some buttons that appear
// to let you show more before / after the quote."
//
// Two pieces, tested here:
//   1. lib/storylines/context-clamp.js gained independent before/after windows
//      (the two sides move separately as a reader clicks), and its furniture
//      pattern was widened — normalize.js separates a page number from the
//      synthesized TOC heading with a BLANK line as often as with a single
//      newline, and the original pattern only matched the latter, so the
//      furniture rendered straight into the widened window. Reproduced against
//      the real Metsera DEFM14A text before this was fixed.
//   2. lib/server/filing-text.js locates the span inside a byte-ranged chunk.
//      char_start/char_end are CHARACTER offsets and Range is a BYTE range;
//      Metsera's DEFM14A is 2,261,887 characters in 2,273,051 bytes, so a byte
//      slice taken at the character offset lands ~11k characters out. Locating
//      by exact match on the stored verbatim span is what makes the window
//      correct.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { clampContextWindow, findFurnitureRanges } = require('../../lib/storylines/context-clamp');
const { nearestIndexOf, parseStorageUrl } = require('../../lib/server/filing-text');

test('before and after windows move independently', () => {
  const lead = 'A'.repeat(500);
  const span = 'the board approved the merger agreement';
  const tail = 'B'.repeat(500);
  const text = `${lead} ${span} ${tail}`;
  const spanStart = text.indexOf(span);
  const spanEnd = spanStart + span.length;

  const onlyAfter = clampContextWindow({ text, spanStart, spanEnd, beforeChars: 0, afterChars: 200 });
  assert.equal(onlyAfter.start, spanStart, 'nothing before the span is pulled in');
  assert.equal(onlyAfter.end, spanEnd + 200);

  const onlyBefore = clampContextWindow({ text, spanStart, spanEnd, beforeChars: 200, afterChars: 0 });
  assert.equal(onlyBefore.end, spanEnd, 'nothing after the span is pulled in');
  assert.ok(onlyBefore.start >= spanStart - 200);

  // and the span survives whole in both directions, always
  assert.ok(onlyAfter.text.includes(span));
  assert.ok(onlyBefore.text.includes(span));
});

test('the symmetric windowChars form is unchanged by the asymmetric one', () => {
  const text = `${'x'.repeat(300)} SPAN ${'y'.repeat(300)}`;
  const spanStart = text.indexOf('SPAN');
  const spanEnd = spanStart + 4;
  const sym = clampContextWindow({ text, spanStart, spanEnd, windowChars: 100 });
  const asym = clampContextWindow({ text, spanStart, spanEnd, beforeChars: 100, afterChars: 100 });
  assert.deepEqual(sym, asym);
});

// The real shape from Metsera's DEFM14A, chars ~145,550: a blank line, the page
// number, a blank line, then the synthesized heading.
const REAL_FURNITURE = '\n\n34\n\n<h_synth level=5>Table of Contents</h_synth>';

test('page furniture separated by a BLANK line is furniture too', () => {
  const text = `Preceding prose.${REAL_FURNITURE}\n\nFollowing prose.`;
  const ranges = findFurnitureRanges(text);
  assert.equal(ranges.length, 1, 'the blank-line-separated form is recognised');
  assert.ok(text.slice(ranges[0][0], ranges[0][1]).includes('Table of Contents'));
});

test('a widened window stops at page furniture rather than rendering it', () => {
  const span = 'Metsera first entered into confidentiality agreements with Pfizer.';
  const after = 'On January 23, 2025, Party 1 sent to Metsera a non-binding proposal.';
  const trailing = 'Following receipt of the January 23 Party 1 Proposal, the Board was provided a copy.';
  const text = `Lead-in.\n\n${span}\n\n${after}${REAL_FURNITURE}\n\n${trailing}`;
  const spanStart = text.indexOf(span);
  const spanEnd = spanStart + span.length;

  const wide = clampContextWindow({ text, spanStart, spanEnd, beforeChars: 0, afterChars: 600 });
  assert.equal(wide.text.includes('Table of Contents'), false, 'furniture never reaches the reader');
  assert.equal(wide.text.includes('34'), false);
  assert.equal(wide.truncatedForFurniture, true);
  assert.ok(wide.text.includes(span), 'the span survives whole');
  assert.ok(wide.text.includes(after), 'the real sentence before the page break is still shown');
  assert.equal(wide.text.includes(trailing), false, 'and the window does not reach past the break');
});

test('a span is located by the occurrence nearest the estimate, not the first in the chunk', () => {
  const repeated = 'the parties executed the confidentiality agreement';
  const chunk = `${repeated} ... ${'z'.repeat(4000)} ... ${repeated}`;
  const second = chunk.lastIndexOf(repeated);
  assert.equal(nearestIndexOf(chunk, repeated, second + 10), second, 'a later estimate finds the later occurrence');
  assert.equal(nearestIndexOf(chunk, repeated, 0), 0, 'an early estimate finds the earlier one');
  assert.equal(nearestIndexOf(chunk, 'not present anywhere', 0), -1);
});

test('storage URLs are parsed, and anything else is refused rather than fetched', () => {
  assert.deepEqual(parseStorageUrl('storage://filings/normalized/abc123.txt'), {
    bucket: 'filings',
    path: 'normalized/abc123.txt',
  });
  assert.throws(() => parseStorageUrl('https://example.com/leak.txt'), /not a storage/);
  assert.throws(() => parseStorageUrl(null), /not a storage/);
});
