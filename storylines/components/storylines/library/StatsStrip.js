// Design-polish reversal (Ben, 2026-07-25): the deals index went back to the
// legacy table layout (components/legacy/DealTable.jsx); the market-stats
// panel that used to sit below the deals grid as a card grid
// (StatsPanel.js) moves ABOVE the table as a condensed strip/table instead —
// "the data added at the top". Same underlying facts as StatsPanel (typed
// value via TypedNumber, cohort disclosure, page-level recall banner shown
// once), just one row per stat instead of one card per stat. Plain
// React.createElement (no JSX), matching every other components/storylines/*
// file so it can be required and rendered directly under `node --test`.

'use strict';

const React = require('react');
const { TypedNumber } = require('../../chrome/fidelity/TypedNumber');
const { drillLinkFor } = require('./lib');

const SIX_COUNTS = ['eligible', 'applicable', 'examined', 'present', 'comparable', 'excluded'];

const COUNT_EXPLANATIONS = {
  eligible: 'met the stat’s eligibility rule',
  applicable: 'the rule further narrows to deals this stat applies to',
  examined: 'actually reviewed for this stat',
  present: 'had the measured fact present',
  comparable: 'usable in the comparison (not excluded for a data reason)',
  excluded: 'excluded from the comparison, with a reason on record',
};

function denominatorValue(denominators, key) {
  const n = denominators[key];
  return n && typeof n.value === 'number' ? n.value : null;
}

/** The human sentence a partner actually reads, e.g. "7 of 11 comparable deals". */
function prevalenceSentence(denominators) {
  const present = denominatorValue(denominators, 'present');
  const comparable = denominatorValue(denominators, 'comparable');
  if (present === null || comparable === null) return null;
  return `${present} of ${comparable} comparable deal${comparable === 1 ? '' : 's'}`;
}

function cohortDisclosure(denominators, nonComparable) {
  const sentence = prevalenceSentence(denominators);
  const excluded = Array.isArray(nonComparable) ? nonComparable : [];
  return React.createElement(
    'div',
    { className: 'mtx-stats-strip-cohort', 'data-testid': 'stat-cohort' },
    sentence ? React.createElement('span', { className: 'mtx-stats-strip-cohort-sentence' }, sentence) : null,
    React.createElement(
      'details',
      { className: 'mtx-stat-denominators', 'data-testid': 'stat-denominators' },
      React.createElement('summary', null, 'cohort'),
      SIX_COUNTS.map((k) =>
        React.createElement(
          'span',
          { className: 'mtx-stat-denominator', key: k, title: COUNT_EXPLANATIONS[k] },
          React.createElement('span', { className: 'mtx-stat-denominator-label' }, k),
          React.createElement(TypedNumber, { number: denominators[k] })
        )
      ),
      excluded.length
        ? React.createElement(
            'ul',
            { className: 'mtx-stats-strip-exclusions', 'data-testid': 'stat-card-exclusions' },
            excluded.map((nc, i) =>
              React.createElement(
                'li',
                { key: `${nc.deal_id}-${i}` },
                React.createElement('span', { className: 'mtx-stat-card-exclusion-status' }, nc.status),
                ` — ${(nc.reason || 'reason not recorded').replace(/_/g, ' ')}`
              )
            )
          )
        : null
    )
  );
}

function bannerNote(banner) {
  if (!banner) return null;
  return React.createElement(
    'p',
    { className: 'mtx-stat-card-banner', 'data-testid': 'stat-card-banner' },
    banner.message || JSON.stringify(banner)
  );
}

function statRow(entry, pageBanner) {
  const row = entry.result.rows[0];
  const cardBanner = entry.result.banner || null;
  const cardBannerDiffers = cardBanner && (!pageBanner || cardBanner.message !== pageBanner.message);

  if (!row) {
    return React.createElement(
      'tr',
      { className: 'mtx-stats-strip-row is-unavailable', key: entry.ir.aggregate.stat_key },
      React.createElement('td', { className: 'mtx-stats-strip-cell mtx-stats-strip-key' }, entry.ir.aggregate.stat_key.replace(/_/g, ' ')),
      React.createElement(
        'td',
        { className: 'mtx-stats-strip-cell', colSpan: 3 },
        entry.result.exclusion_reason || 'stat not published',
        cardBannerDiffers ? bannerNote(cardBanner) : null
      )
    );
  }

  const drill = drillLinkFor(entry);
  const note = row.suppression && row.suppression.note ? row.suppression.note : null;

  return React.createElement(
    'tr',
    { className: 'mtx-stats-strip-row', key: entry.ir.aggregate.stat_key, 'data-testid': 'stats-strip-row' },
    React.createElement('td', { className: 'mtx-stats-strip-cell mtx-stats-strip-key' }, row.label.key.replace(/_/g, ' ')),
    React.createElement(
      'td',
      { className: 'mtx-stats-strip-cell mtx-stats-strip-value' },
      React.createElement(TypedNumber, { number: row.value, note })
    ),
    React.createElement('td', { className: 'mtx-stats-strip-cell mtx-stats-strip-cohort-cell' }, cohortDisclosure(row.denominators, row.non_comparable)),
    React.createElement(
      'td',
      { className: 'mtx-stats-strip-cell mtx-stats-strip-drill' },
      drill.available
        ? React.createElement('a', { href: drill.url, 'data-testid': 'stat-drill-link' }, 'drill →')
        : React.createElement('span', { className: 'is-unavailable' }, `unavailable (${drill.reason})`),
      cardBannerDiffers ? bannerNote(cardBanner) : null
    )
  );
}

/** The banner shared by (effectively) every card — shown once above the
 *  strip instead of repeated per row (same fix as StatsPanel's page-level
 *  banner; the "single page-level recall banner" the design-polish pass
 *  established). */
function pageLevelBanner(stats) {
  for (const entry of stats) {
    if (entry.result && entry.result.banner) return entry.result.banner;
  }
  return null;
}

function StatsStrip({ stats }) {
  if (!stats || !stats.length) return null;
  const pageBanner = pageLevelBanner(stats);
  return React.createElement(
    'div',
    { className: 'mtx-stats-strip-wrap' },
    pageBanner
      ? React.createElement('p', { className: 'mtx-stats-panel-banner', 'data-testid': 'stats-panel-banner' }, pageBanner.message || JSON.stringify(pageBanner))
      : null,
    React.createElement(
      'div',
      { className: 'overflow-x-auto' },
      React.createElement(
        'table',
        { className: 'mtx-stats-strip', 'data-testid': 'stats-strip' },
        React.createElement(
          'thead',
          null,
          React.createElement(
            'tr',
            null,
            React.createElement('th', null, 'Stat'),
            React.createElement('th', null, 'Value'),
            React.createElement('th', null, 'Cohort'),
            React.createElement('th', null, '')
          )
        ),
        React.createElement('tbody', null, stats.map((entry) => statRow(entry, pageBanner)))
      )
    )
  );
}

module.exports = { StatsStrip, statRow, SIX_COUNTS };
