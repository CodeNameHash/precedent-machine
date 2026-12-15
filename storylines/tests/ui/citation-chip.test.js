// WP-V5-017 (step 15) — citation-chip see-text affordance stub.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const { CitationChip } = require('../../components/chrome/fidelity/CitationChip');
const { citation } = require('../../lib/query-exec');

test('CitationChip: resolvable citation renders the see-text affordance with offsets', () => {
  const c = citation({
    filing_version_id: 'fv-1',
    char_start: 100,
    char_end: 140,
    id: 'action-1',
  });
  const html = renderToStaticMarkup(React.createElement(CitationChip, { citation: c }));
  assert.match(html, /see text/);
  assert.match(html, /data-filing-version-id="fv-1"/);
  assert.match(html, /data-char-start="100"/);
  assert.match(html, /is-resolvable/);
});

test('CitationChip: unresolvable citation discloses its typed reason, never a silent dead link', () => {
  const c = citation(null);
  const html = renderToStaticMarkup(React.createElement(CitationChip, { citation: c }));
  assert.match(html, /unresolved/);
  assert.match(html, /no span bearing row/);
  assert.match(html, /is-unresolved/);
});

test('CitationChip: requires a citation prop', () => {
  assert.throws(() => renderToStaticMarkup(React.createElement(CitationChip, {})), /citation is required/);
});
