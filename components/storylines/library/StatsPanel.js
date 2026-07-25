// WP-V5-018c-front-door/019 — the market-stats panel: the 14 agg_stats rows,
// TypedNumber values, six-count denominators disclosed TrustStrip-style, and
// a drill link that opens the phrasebook pre-loaded with the stored
// drill_query IR. Plain React.createElement, matching DealsGrid.js.

'use strict';

const React = require('react');
const { TypedNumber } = require('../../chrome/fidelity/TypedNumber');
const { drillLinkFor } = require('./lib');

const SIX_COUNTS = ['eligible', 'applicable', 'examined', 'present', 'comparable', 'excluded'];

function denominatorRow(denominators) {
  return React.createElement(
    'div',
    { className: 'mtx-stat-denominators', 'data-testid': 'stat-denominators' },
    SIX_COUNTS.map((k) =>
      React.createElement(
        'span',
        { className: 'mtx-stat-denominator', key: k },
        React.createElement('span', { className: 'mtx-stat-denominator-label' }, k),
        React.createElement(TypedNumber, { number: denominators[k] })
      )
    )
  );
}

// Gate-review follow-up (commit 856a752): every query-exec envelope now
// carries `banner` (low-recall disclosure) on effectively every result — the
// per-stat AGGREGATE envelope is no exception. Rendered the same way the
// phrasebook page renders its own top-level banner.message.
function bannerNote(banner) {
  if (!banner) return null;
  return React.createElement(
    'p',
    { className: 'mtx-stat-card-banner', 'data-testid': 'stat-card-banner' },
    banner.message || JSON.stringify(banner)
  );
}

function statCard(entry) {
  const row = entry.result.rows[0];
  if (!row) {
    return React.createElement(
      'article',
      { className: 'mtx-stat-card is-unavailable', key: entry.ir.aggregate.stat_key },
      React.createElement('p', { className: 'mtx-stat-card-key' }, entry.ir.aggregate.stat_key),
      React.createElement('p', { className: 'mtx-stat-card-unavailable' }, entry.result.exclusion_reason || 'stat not published'),
      bannerNote(entry.result.banner)
    );
  }
  const drill = drillLinkFor(entry);
  return React.createElement(
    'article',
    { className: 'mtx-stat-card', key: entry.ir.aggregate.stat_key, 'data-testid': 'stat-card' },
    React.createElement('p', { className: 'mtx-stat-card-key' }, row.label.key.replace(/_/g, ' ')),
    React.createElement(TypedNumber, { number: row.value, className: 'mtx-stat-card-value' }),
    denominatorRow(row.denominators),
    row.non_comparable && row.non_comparable.length
      ? React.createElement(
          'p',
          { className: 'mtx-stat-card-exclusions' },
          `${row.non_comparable.length} deal(s) excluded — see inspector`
        )
      : null,
    drill.available
      ? React.createElement('a', { className: 'mtx-stat-card-drill', href: drill.url, 'data-testid': 'stat-drill-link' }, 'drill into examples →')
      : React.createElement('span', { className: 'mtx-stat-card-drill is-unavailable' }, `drill unavailable (${drill.reason})`),
    bannerNote(entry.result.banner)
  );
}

function StatsPanel({ stats }) {
  if (!stats || !stats.length) return null;
  return React.createElement('div', { className: 'mtx-stats-panel', 'data-testid': 'stats-panel' }, stats.map(statCard));
}

module.exports = { StatsPanel, statCard, SIX_COUNTS };
