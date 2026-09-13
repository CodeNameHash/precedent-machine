'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => String(key)
}); };
const { SourceEvidence, splitEvidenceContext }
  = require('../components/storylines/SourceEvidence');

const styles = new Proxy({}, { get: (_, key) => key });

test('checked source shows its saved context once and highlights the exact byte range', () => {
  const context = 'Before £2. The exact “quoted” text. After.';
  const quotation = 'The exact “quoted” text.';
  const before = 'Before £2. ';
  const evidence = {
    quotation,
    context_text: context,
    context_start_byte: 100,
    start_byte: 100 + Buffer.byteLength(before),
    end_byte: 100 + Buffer.byteLength(before + quotation),
    context_end_byte: 100 + Buffer.byteLength(context)
  };
  assert.deepEqual(splitEvidenceContext(evidence), {
    before, exact: quotation, after: ' After.', aligned: true
  });
  const html = renderToStaticMarkup(React.createElement(SourceEvidence, { evidence, styles }));
  assert.equal(html.split(quotation).length - 1, 1);
  assert.ok(html.includes('aria-label="Saved source context"'));
  assert.ok(html.includes('<mark class="sourceHighlight">The exact “quoted” text.</mark>'));
  assert.ok(html.includes('Highlighted text is the saved quotation. Other text provides context.'));
  assert.ok(!html.includes('the exact source for this item'));
  assert.ok(html.includes('Before £2. '));
  assert.ok(html.includes(' After.'));
  assert.equal(splitEvidenceContext({ ...evidence,
    context_end_byte: evidence.context_end_byte + 1 }).aligned, false);
});

test('a checked quote without wider context remains a highlighted source passage', () => {
  const evidence = {
    quotation: 'Pfizer offered $39 per share.',
    context_text: 'Pfizer offered $39 per share.',
    context_start_byte: 20,
    start_byte: 20,
    end_byte: 49,
    context_end_byte: 49
  };
  const html = renderToStaticMarkup(React.createElement(SourceEvidence, { evidence, styles }));
  assert.ok(html.includes('<mark class="sourceHighlight">Pfizer offered $39 per share.</mark>'));
  assert.ok(!html.includes('Other text provides context.'));
});

test('misbound context cannot replace or hide the checked quotation', () => {
  const evidence = {
    quotation: 'The checked quote.', context_text: 'Different surrounding text.',
    context_start_byte: 0, start_byte: 2, end_byte: 20, context_end_byte: 27
  };
  assert.deepEqual(splitEvidenceContext(evidence), {
    before: '', exact: 'The checked quote.', after: '', aligned: false
  });
  const html = renderToStaticMarkup(React.createElement(SourceEvidence, { evidence, styles }));
  assert.ok(html.includes('<mark class="sourceHighlight">The checked quote.</mark>'));
  assert.ok(!html.includes('Different surrounding text.'));
});
