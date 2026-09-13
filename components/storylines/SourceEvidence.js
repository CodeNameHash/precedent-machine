'use strict';

const React = require('react');
const sourceStyles = require('./SourceEvidence.module.css');

const h = React.createElement;

function byteLength(character) {
  const point = character.codePointAt(0);
  if (point <= 0x7f) return 1;
  if (point <= 0x7ff) return 2;
  if (point <= 0xffff) return 3;
  return 4;
}

function indexAtByteOffset(text, byteOffset) {
  if (!Number.isSafeInteger(byteOffset) || byteOffset < 0) return null;
  let bytes = 0;
  let index = 0;
  for (const character of text) {
    if (bytes === byteOffset) return index;
    bytes += byteLength(character);
    index += character.length;
    if (bytes > byteOffset) return null;
  }
  return bytes === byteOffset ? index : null;
}

function splitEvidenceContext(evidence) {
  const exact = typeof evidence?.quotation === 'string' ? evidence.quotation : '';
  const context = typeof evidence?.context_text === 'string' ? evidence.context_text : '';
  const contextStart = evidence?.context_start_byte;
  const contextEnd = evidence?.context_end_byte;
  if (!Number.isSafeInteger(contextStart) || !Number.isSafeInteger(contextEnd)
    || contextEnd < contextStart || contextEnd - contextStart !== [...context]
      .reduce((total, character) => total + byteLength(character), 0)) {
    return { before: '', exact, after: '', aligned: false };
  }
  const relativeStart = evidence?.start_byte - contextStart;
  const relativeEnd = evidence?.end_byte - contextStart;
  const start = indexAtByteOffset(context, relativeStart);
  const end = indexAtByteOffset(context, relativeEnd);
  if (start === null || end === null || end < start || context.slice(start, end) !== exact) {
    return { before: '', exact, after: '', aligned: false };
  }
  return { before: context.slice(0, start), exact, after: context.slice(end), aligned: true };
}

function SourceEvidence({ evidence }) {
  const parts = splitEvidenceContext(evidence);
  const wider = parts.aligned && Boolean(parts.before || parts.after);
  return h('div', { className: sourceStyles.sourceEvidence },
    h('p', { className: sourceStyles.sourceLabel }, wider ? 'Source context' : 'Exact source'),
    h('blockquote', { className: sourceStyles.sourceContext, role: 'region',
      'aria-label': 'Saved source context', tabIndex: 0 },
    parts.before,
    h('mark', { className: sourceStyles.sourceHighlight }, parts.exact),
    parts.after),
    wider && h('p', { className: sourceStyles.sourceNote },
      'Highlighted text is the saved quotation. Other text provides context.'));
}

module.exports = { SourceEvidence, splitEvidenceContext };
