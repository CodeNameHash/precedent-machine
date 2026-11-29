'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { validateDisclosureProcessValue } = require('../lib/storylines/phase2-disclosure-profile');
const { validatePhase2ProcessValue } = require('../lib/storylines/phase2-process-profile');

function loadEditor() {
  const filename = path.resolve(__dirname, '../components/storylines/ReadScopeView.js');
  const previous = require.extensions['.css'];
  require.extensions['.css'] = value => { value.exports = new Proxy({}, { get: (_target, key) => String(key) }); };
  try {
    const loaded = new Module(filename, module);
    loaded.filename = filename;
    loaded.paths = Module._nodeModulePaths(path.dirname(filename));
    loaded._compile(fs.readFileSync(filename, 'utf8'), filename);
    return loaded.exports.ProcessValueEditor;
  } finally {
    if (previous) require.extensions['.css'] = previous;
    else delete require.extensions['.css'];
  }
}

function render(conceptId, value) {
  const Editor = loadEditor();
  return renderToStaticMarkup(React.createElement(Editor, { conceptId, value, onChange() {} }));
}

test('2.1 bid editor preserves and exposes the binding characterisation field', () => {
  const value = { bidder: 'Buyer', target: 'Target', proposal_date: '2026-01-01',
    consideration: '$10', proposal_label: 'Initial offer', source_binding_characterisation: 'Indicative' };
  assert.deepEqual(validateDisclosureProcessValue('bid.proposal', value), value);
  const html = render('bid.proposal', value);
  assert.match(html, /source binding characterisation/);
  assert.match(html, /value="Indicative"/);
  assert.match(html, /value="Initial offer"/);
  assert.match(html, /value="\$10"/);
});

test('2.1 advice editor exposes the substance disclosure state and value', () => {
  const value = { advice_date: '2026-01-01', relative_time: null,
    adviser: 'Adviser', recipient: 'Board', subject: 'Process', disclosed_substance: 'Recommendation',
    substance_disclosure: 'SUBSTANCE_STATED', meeting_reference: null };
  assert.deepEqual(validateDisclosureProcessValue('adviser.advice', value), value);
  const html = render('adviser.advice', value);
  assert.match(html, /substance disclosure/);
  assert.match(html, /value="SUBSTANCE_STATED" selected=""/);
  assert.match(html, /ADVICE_REPORTED_ONLY/);
  assert.match(html, /value="Adviser"/);
  assert.match(html, /value="Board"/);
  assert.match(html, /value="Recommendation"/);
});

test('legacy bid values still render the original schema without the 2.1 field', () => {
  const value = { bidder: 'Buyer', target: 'Target', proposal_date: null,
    consideration: '$10', proposal_label: null };
  assert.deepEqual(validatePhase2ProcessValue('bid.proposal', value), value);
  const html = render('bid.proposal', value);
  assert.doesNotMatch(html, /source binding characterisation/i);
  assert.match(html, /proposal label/);
});

test('legacy advice values still render the original schema without the 2.1 field', () => {
  const value = { advice_date: '2026-01-01', relative_time: null,
    adviser: 'Adviser', recipient: 'Board', subject: 'Process', disclosed_substance: 'Recommendation',
    meeting_reference: null };
  assert.deepEqual(validatePhase2ProcessValue('adviser.advice', value), value);
  const html = render('adviser.advice', value);
  assert.doesNotMatch(html, /substance disclosure/i);
  assert.match(html, /disclosed substance/);
});
