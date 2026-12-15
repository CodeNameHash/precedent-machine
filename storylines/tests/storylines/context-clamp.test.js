// Design-polish follow-up (Ben, 2026-07-25) — context windows around a span
// must clamp at page furniture (bare page number + synthesized
// "Table of Contents" heading), never render it, never clamp into the span
// itself, and prefer trimming to the next sentence boundary over starting
// mid-clause.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { clampContextWindow, findFurnitureRanges } = require('../../lib/storylines/context-clamp');

// The page number must be on its own line (normalize.js emits it that way) —
// the leading "\n" here is load-bearing, not incidental formatting.
const FURNITURE = '\n42\n<h_synth level=2>Table of Contents</h_synth>';

test('findFurnitureRanges: locates a bare page number followed by the synthesized TOC heading', () => {
  const text = `Some preceding prose.${FURNITURE}\nMore text after.`;
  const ranges = findFurnitureRanges(text);
  assert.equal(ranges.length, 1);
  const [start, end] = ranges[0];
  assert.equal(text.slice(start, end).includes('Table of Contents'), true);
});

test('findFurnitureRanges: ordinary prose with a number is not mistaken for furniture', () => {
  const text = 'The board approved a $42 per share offer on the record.';
  assert.deepEqual(findFurnitureRanges(text), []);
});

test('clampContextWindow: a furniture block between the window edge and the span stops the window before it, never rendering it', () => {
  const before = 'Before-context prose that is long enough to normally reach the requested window edge and then some more words here.';
  const span = 'The board unanimously approved the merger agreement.';
  const after = ' Additional trailing prose that would otherwise be included in the window as well, padded out further.';
  const text = before + FURNITURE + '\n' + span + after;
  const spanStart = text.indexOf(span);
  const spanEnd = spanStart + span.length;

  const result = clampContextWindow({ text, spanStart, spanEnd, windowChars: 600 });

  assert.equal(result.text.includes('Table of Contents'), false, 'furniture must never appear in the rendered window');
  assert.equal(result.text.includes('42\n'), false);
  assert.equal(result.truncatedForFurniture, true);
  // the window starts at/after the furniture block's end, not at requestedStart
  assert.ok(result.start >= text.indexOf(FURNITURE) + FURNITURE.length);
  // the span itself always survives intact
  assert.ok(result.text.includes(span));
});

test('clampContextWindow: never clamps inside the span itself, even with a tiny windowChars', () => {
  const span = 'A fairly long verbatim span that describes the proposal in detail.';
  const text = `Some short lead-in. ${span} Some short trailing text.`;
  const spanStart = text.indexOf(span);
  const spanEnd = spanStart + span.length;

  const result = clampContextWindow({ text, spanStart, spanEnd, windowChars: 1 });
  assert.ok(result.start <= spanStart);
  assert.ok(result.end >= spanEnd);
  assert.ok(result.text.includes(span));
});

test('clampContextWindow: a clamp that lands mid-sentence trims forward to the next sentence boundary', () => {
  const sentenceA = 'First sentence padded out with extra words for length okay.';
  const sentenceB = 'Second sentence also padded out with extra words right here okay.';
  const span = 'the board approved the transaction';
  const text = `${sentenceA} ${sentenceB} ${span} here.`;
  const spanStart = text.indexOf(span);
  const spanEnd = spanStart + span.length;
  // Land the raw clamp a few characters INTO sentenceB, after sentenceA's
  // period — so a real sentence boundary (sentenceB's own period) sits
  // between the raw clamp point and the span.
  const rawClampPoint = text.indexOf(sentenceB) + 10;
  const windowChars = spanStart - rawClampPoint;

  const result = clampContextWindow({ text, spanStart, spanEnd, windowChars });
  assert.equal(result.trimmedToSentence, true);
  // the visible text must not start mid-word/mid-clause inside sentenceB
  assert.equal(result.text.startsWith(sentenceB.slice(10)), false);
  assert.ok(result.text.includes(span));
});

test('clampContextWindow: with no furniture and a generous window, behaves like a plain substring', () => {
  const span = 'exclusivity was granted';
  const text = `Lead-in text. ${span}. Trailing text.`;
  const spanStart = text.indexOf(span);
  const spanEnd = spanStart + span.length;
  const result = clampContextWindow({ text, spanStart, spanEnd, windowChars: 600 });
  assert.equal(result.truncatedForFurniture, false);
  assert.equal(result.start, 0);
  assert.equal(result.end, text.length);
});

test('clampContextWindow: rejects malformed span bounds rather than silently misrendering', () => {
  assert.throws(() => clampContextWindow({ text: 'x', spanStart: 5, spanEnd: 1 }), /spanStart/);
  assert.throws(() => clampContextWindow({ text: 123, spanStart: 0, spanEnd: 1 }), /text must be a string/);
});
