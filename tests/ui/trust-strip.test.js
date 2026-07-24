// WP-V5-017 (step 15) — TrustStrip renders all coverage exclusion classes,
// and names its reason when there is no coverage block at all (IV.5: "'No
// data' states name their reason").
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const { TrustStrip } = require('../../components/chrome/fidelity/TrustStrip');
const { coverageBlock } = require('../../lib/query-exec');

const EXCLUSION_CLASSES = [
  'section_absent',
  'not_extracted',
  'unverified',
  'date_unresolved',
];

test('TrustStrip: no coverage block -> named-reason empty state, not a blank/generic message', () => {
  const html = renderToStaticMarkup(React.createElement(TrustStrip, { emptyReason: 'query not yet executed' }));
  assert.match(html, /no-coverage/);
  assert.match(html, /query not yet executed/);
});

test('TrustStrip: renders the four core coverage classes as typed numbers', () => {
  const coverage = coverageBlock(/** @type {any} */ ({
    matched: 12,
    openWorldHits: 3,
    guardFailedHits: 1,
    dateFuzzy: 2,
    perDealCapsApplied: 0,
    basisRef: { table: 'coverage_index', id: null },
  }));
  const html = renderToStaticMarkup(React.createElement(TrustStrip, { coverage }));
  assert.match(html, /has-coverage/);
  assert.match(html, />12</); // matched
  assert.match(html, />3</); // open_world_hits
  assert.match(html, />1</); // guard_failed_hits
  assert.match(html, />2</); // date_fuzzy
});

test('TrustStrip: renders one row per coverage exclusion, for every exclusion class the ledger reports', () => {
  const coverage = coverageBlock(/** @type {any} */ ({
    matched: 5,
    basisRef: { table: 'coverage_index', id: null },
    exclusions: EXCLUSION_CLASSES.map((reason, i) => ({
      reason,
      stage: 'publish',
      count: i + 1,
      deal_ids: [`deal-${i}`],
    })),
  }));
  const html = renderToStaticMarkup(React.createElement(TrustStrip, { coverage }));
  for (const reason of EXCLUSION_CLASSES) {
    const humanized = reason.replace(/_/g, ' ');
    assert.ok(html.includes(humanized), `TrustStrip did not render exclusion class "${reason}"`);
  }
  assert.match(html, /mtx-trust-exclusions/);
});

test('TrustStrip: capped coverage discloses the cap', () => {
  const coverage = coverageBlock(/** @type {any} */ ({
    matched: 500,
    capped: true,
    cap: 500,
    basisRef: { table: 'coverage_index', id: null },
  }));
  const html = renderToStaticMarkup(React.createElement(TrustStrip, { coverage }));
  assert.match(html, /capped at 500/);
});

test('TrustStrip: throws rather than silently accepting a bare-number coverage field', () => {
  assert.throws(() =>
    renderToStaticMarkup(
      React.createElement(TrustStrip, { coverage: { matched: 5, basis_ref: { table: 't', id: null } } })
    )
  );
});
