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

test('TrustStrip: renders the core coverage classes as typed numbers, under the renamed guard keys', () => {
  const coverage = coverageBlock(/** @type {any} */ ({
    matched: 12,
    openWorldHits: 3,
    guardFailedHits: 1,
    servedRowsGuardFlagged: 4,
    dateFuzzy: 2,
    perDealCapsApplied: 0,
    basisRef: { table: 'coverage_index', id: null },
  }));
  // Gate-review guard-key rename (commit 856a752): the two meanings that used
  // to share `guard_failed_hits` are distinct typed counts now.
  assert.equal(coverage.signature_guard_failed_hits.value, 1);
  assert.equal(coverage.served_rows_guard_flagged.value, 4);
  const html = renderToStaticMarkup(React.createElement(TrustStrip, { coverage }));
  assert.match(html, /has-coverage/);
  assert.match(html, />12</); // matched
  assert.match(html, />3</); // open_world_hits
  assert.match(html, />1</); // signature_guard_failed_hits
  assert.match(html, />4</); // served_rows_guard_flagged
  assert.match(html, />2</); // date_fuzzy
  assert.match(html, /guard-failed \(open-world pool\)/);
  assert.match(html, /guard-flagged \(served rows\)/);
  // The deprecated alias must never be what TrustStrip renders from.
  assert.doesNotMatch(html, /mtx-trust-row-label">guard-failed</);
});

test('TrustStrip: renders a release stamp when given a pinned release, and a live-head label otherwise', () => {
  const pinned = {
    release_id: '8b805e04-98d7-4cbf-91db-ddd0695218c2',
    created_at: '2026-07-25T00:00:00.000Z',
    ordinal: 3,
    as_of: 'release',
  };
  const html = renderToStaticMarkup(
    React.createElement(TrustStrip, { coverage: coverageBlock(/** @type {any} */ ({ matched: 1, basisRef: { table: 'x', id: null } })), release: pinned })
  );
  assert.match(html, /trust-release-stamp/);
  assert.match(html, /release 3/);
  assert.match(html, /8b805e04/);
  assert.match(html, /2026-07-25/);

  const liveHead = { release_id: null, as_of: 'live_head' };
  const htmlLive = renderToStaticMarkup(
    React.createElement(TrustStrip, { coverage: coverageBlock(/** @type {any} */ ({ matched: 1, basisRef: { table: 'x', id: null } })), release: liveHead })
  );
  assert.match(htmlLive, /live head/);
  assert.doesNotMatch(htmlLive, /release 3/);
});

test('TrustStrip: renders a banner message when given one, whether via `banner` prop or coverage.banner', () => {
  const banner = { code: 'coverage_low', level: 'warning', message: 'coverage: low — extraction recall for X not yet certified' };
  const withProp = renderToStaticMarkup(
    React.createElement(TrustStrip, { coverage: coverageBlock(/** @type {any} */ ({ matched: 1, basisRef: { table: 'x', id: null } })), banner })
  );
  assert.match(withProp, /trust-banner/);
  assert.match(withProp, /extraction recall for X not yet certified/);

  const embeddedCoverage = { matched: { value: 1, unit: 'count', basis_ref: { table: 'x', id: null } }, banner };
  const withEmbedded = renderToStaticMarkup(React.createElement(TrustStrip, { coverage: embeddedCoverage }));
  assert.match(withEmbedded, /trust-banner/);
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
