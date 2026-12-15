'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const fs = require('node:fs');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

function loadPanel() {
  const filename = path.resolve(__dirname, '../components/storylines/LawyerAuthoredFactPanel.js');
  const previous = require.extensions['.css'];
  require.extensions['.css'] = value => { value.exports = new Proxy({}, { get: (_target, key) => String(key) }); };
  try {
    const loaded = new Module(filename, module); loaded.filename = filename;
    loaded.paths = Module._nodeModulePaths(path.dirname(filename));
    loaded._compile(fs.readFileSync(filename, 'utf8'), filename); return loaded.exports;
  } finally {
    if (previous) require.extensions['.css'] = previous;
    else delete require.extensions['.css'];
  }
}

test('source selection derives absolute UTF-8 bytes and refuses an empty selection', () => {
  const { deriveSourceRange, selectedQuotation } = loadPanel();
  const text = 'Café met the Board.';
  const metadata = { document_id: 'document-1', source_unit_id: `source-unit:${'a'.repeat(64)}`,
    start_byte: 100, end_byte: 100 + Buffer.byteLength(text, 'utf8') };
  const range = deriveSourceRange(metadata, 'Café ', 'met the Board');
  assert.deepEqual(range, { kind: 'SOURCE_RANGE', document_id: 'document-1',
    source_unit_id: metadata.source_unit_id,
    start_byte: 100 + Buffer.byteLength('Café ', 'utf8'),
    end_byte: 100 + Buffer.byteLength('Café met the Board', 'utf8') });
  assert.equal(selectedQuotation(text, metadata, range), 'met the Board');
  assert.equal(deriveSourceRange(metadata, 'Café ', ''), null);
  const emojiText = 'Party 😀 renewed discussions.';
  const emojiMetadata = { ...metadata, start_byte: 200,
    end_byte: 200 + Buffer.byteLength(emojiText, 'utf8') };
  const emojiRange = deriveSourceRange(emojiMetadata, 'Party 😀 ', 'renewed');
  assert.equal(emojiRange.start_byte, 200 + Buffer.byteLength('Party 😀 ', 'utf8'));
  assert.equal(selectedQuotation(emojiText, emojiMetadata, emojiRange), 'renewed');
});

test('switching source units makes an older source response stale', () => {
  const { createSourceRequestGuard } = loadPanel();
  const guard = createSourceRequestGuard();
  const first = guard.begin('source-unit:first');
  guard.clear();
  const second = guard.begin('source-unit:second');
  assert.equal(guard.isCurrent(first, 'source-unit:first'), false);
  assert.equal(guard.isCurrent(first, 'source-unit:second'), false);
  assert.equal(guard.isCurrent(second, 'source-unit:second'), true);
});

test('immutable authored facts render as readable facts with source links and no actions', () => {
  const { LawyerAuthoredFactPanel } = loadPanel();
  const evidence = `evidence-span:${'b'.repeat(64)}`;
  const fact = { lawyer_fact_id: `lawyer-authored-fact:${'c'.repeat(64)}`,
    effect: 'ADD_MISSING_FACT', concept_id: 'entity.alias',
    value: { entity_name: 'Metsera', alias: 'the Company' }, reason: 'Exact source support.',
    primary_evidence_span_id: evidence, evidence_span_ids: [evidence] };
  const html = renderToStaticMarkup(React.createElement(LawyerAuthoredFactPanel, { readOnly: true,
    controller: { state: 'READY', workspace: { lawyer_authored_facts: [fact], source_units: [] },
      drafts: [], busy: false }, conceptTitle: () => 'Disclosed alias',
    renderValue: (_concept, value) => React.createElement('p', null, value.alias),
    renderValueEditor: () => null }));
  assert.match(html, /Disclosed alias/);
  assert.match(html, /the Company/);
  assert.match(html, new RegExp(`href="#saved-evidence-${evidence}`));
  assert.doesNotMatch(html, /Add missing fact|Revise accepted fact|accept source-backed fact/);
});

test('an authored draft has one explicit acceptance action, text selection, and a close action', () => {
  const { LawyerAuthoredFactPanel } = loadPanel();
  const unit = { document_id: 'document-1', source_unit_id: `source-unit:${'d'.repeat(64)}`,
    start_byte: 10, end_byte: 30, text_sha256: 'e'.repeat(64) };
  const controller = { state: 'READY', busy: false, message: null,
    workspace: { lawyer_authored_facts: [], source_units: [unit] },
    drafts: [{ draft_id: '11111111-1111-4111-8111-111111111111', draft_revision: 1,
      label: 'Add and accept source-backed fact', dirty: false, saving: false,
      pending: false, conflict: false, accepted: false, closed: false,
      priorAcknowledgement: null, draft: { effect: 'ADD_MISSING_FACT', concept_id: 'entity.alias',
        value: { entity_name: 'Metsera' }, reason: 'Exact support.', evidence_selection: null } }],
    onCreate() {}, onUpdate() {}, onAccept() {}, onRetry() {}, onBeginNewIntent() {},
    onSetClosed() {}, onLoadSourceUnit() {} };
  const html = renderToStaticMarkup(React.createElement(LawyerAuthoredFactPanel, { controller,
    conceptOptions: [{ id: 'entity.alias', label: 'Disclosed alias' }],
    conceptTitle: () => 'Disclosed alias', renderValue: () => null,
    renderValueEditor: () => React.createElement('div', null, 'Typed value editor') }));
  assert.equal((html.match(/Add and accept source-backed fact/g) || []).length, 2);
  assert.equal((html.match(/Keep draft and close/g) || []).length, 1);
  assert.match(html, /Read source text/);
  assert.doesNotMatch(html, /Start byte|End byte|type="number"/);
  assert.match(html, /disabled=""/);
});
