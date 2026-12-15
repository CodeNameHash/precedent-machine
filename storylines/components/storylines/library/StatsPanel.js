// WP-V5-018c-front-door/019 — the market-stats panel: the 14 agg_stats rows,
// TypedNumber values, six-count denominators disclosed TrustStrip-style, and
// a drill link that opens the phrasebook pre-loaded with the stored
// drill_query IR. Plain React.createElement (no JSX), so node --test can require it.
//
// Design-polish pass (Ben, 2026-07-25): four fixes over the raw-envelope
// rendering a screenshot review caught —
//  1. the low-recall banner was identical prose repeated on every one of the
//     14 cards; now it renders ONCE at the panel level, and a card only
//     repeats it when that card's own banner genuinely differs.
//  2. the six-count denominator chips ("eligible: 12 / applicable: 12 / ...")
//     move behind a collapsed "cohort" disclosure with one-word labels
//     (title= for hover, unabbreviated in the disclosure); the visible line
//     is the human sentence a partner actually reads.
//  3. "N deal(s) excluded — see inspector" becomes correct pluralization
//     plus a real disclosure listing which deals and why, not a dead link.
//  4. a suppressed stat's dispute note (row.suppression.note) rides behind
//     TypedNumber's own "why?" affordance instead of sitting bare on the card.

'use strict';

const React = require('react');
const { TypedNumber } = require('../../chrome/fidelity/TypedNumber');
const { drillLinkFor } = require('./lib');

const SIX_COUNTS = ['eligible', 'applicable', 'examined', 'present', 'comparable', 'excluded'];

// One-word chip labels are already what SIX_COUNTS gives us; the fuller
// explanation shown on hover (title=) and inside the disclosure heading.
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

function cohortDisclosure(denominators) {
  const sentence = prevalenceSentence(denominators);
  return React.createElement(
    'div',
    { className: 'mtx-stat-cohort', 'data-testid': 'stat-cohort' },
    sentence ? React.createElement('p', { className: 'mtx-stat-cohort-sentence' }, sentence) : null,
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
      )
    )
  );
}

function excludedDisclosure(nonComparable) {
  if (!nonComparable || !nonComparable.length) return null;
  const n = nonComparable.length;
  return React.createElement(
    'details',
    { className: 'mtx-stat-card-exclusions', 'data-testid': 'stat-card-exclusions' },
    React.createElement('summary', null, `${n} deal${n === 1 ? '' : 's'} excluded`),
    React.createElement(
      'ul',
      { className: 'mtx-stat-card-exclusions-list' },
      nonComparable.map((nc, i) =>
        React.createElement(
          'li',
          { key: `${nc.deal_id}-${i}` },
          React.createElement('span', { className: 'mtx-stat-card-exclusion-status' }, nc.status),
          ` — ${(nc.reason || 'reason not recorded').replace(/_/g, ' ')}`
        )
      )
    )
  );
}

// Gate-review follow-up (commit 856a752): every query-exec envelope now
// carries `banner` (low-recall disclosure) on effectively every result — the
// per-stat AGGREGATE envelope is no exception. Rendered the same way the
// phrasebook page renders its own top-level banner.message, but only when
// this card's banner differs from the page-level one already shown once.
function bannerNote(banner) {
  if (!banner) return null;
  return React.createElement(
    'p',
    { className: 'mtx-stat-card-banner', 'data-testid': 'stat-card-banner' },
    banner.message || JSON.stringify(banner)
  );
}

function statCard(entry, pageBanner) {
  const row = entry.result.rows[0];
  const cardBanner = entry.result.banner || null;
  const cardBannerDiffers = cardBanner && (!pageBanner || cardBanner.message !== pageBanner.message);

  if (!row) {
    return React.createElement(
      'article',
      { className: 'mtx-stat-card is-unavailable', key: entry.ir.aggregate.stat_key },
      React.createElement('p', { className: 'mtx-stat-card-key' }, entry.ir.aggregate.stat_key),
      React.createElement('p', { className: 'mtx-stat-card-unavailable' }, entry.result.exclusion_reason || 'stat not published'),
      cardBannerDiffers ? bannerNote(cardBanner) : null
    );
  }
  const drill = drillLinkFor(entry);
  const note = row.suppression && row.suppression.note ? row.suppression.note : null;
  return React.createElement(
    'article',
    { className: 'mtx-stat-card', key: entry.ir.aggregate.stat_key, 'data-testid': 'stat-card' },
    React.createElement('p', { className: 'mtx-stat-card-key' }, row.label.key.replace(/_/g, ' ')),
    React.createElement(TypedNumber, { number: row.value, className: 'mtx-stat-card-value', note }),
    cohortDisclosure(row.denominators),
    excludedDisclosure(row.non_comparable),
    drill.available
      ? React.createElement('a', { className: 'mtx-stat-card-drill', href: drill.url, 'data-testid': 'stat-drill-link' }, 'drill into examples →')
      : React.createElement('span', { className: 'mtx-stat-card-drill is-unavailable' }, `drill unavailable (${drill.reason})`),
    cardBannerDiffers ? bannerNote(cardBanner) : null
  );
}

/** The banner shared by (effectively) every card — shown once at the top of
 *  the panel instead of repeated 14 times. The first non-null banner found
 *  stands in for "the page-level recall notice"; the low-recall banner is,
 *  by construction, near-uniform across cards on the same release. */
function pageLevelBanner(stats) {
  for (const entry of stats) {
    if (entry.result && entry.result.banner) return entry.result.banner;
  }
  return null;
}

function StatsPanel({ stats }) {
  if (!stats || !stats.length) return null;
  const pageBanner = pageLevelBanner(stats);
  return React.createElement(
    'div',
    { className: 'mtx-stats-panel-wrap' },
    pageBanner
      ? React.createElement(
          'p',
          { className: 'mtx-stats-panel-banner', 'data-testid': 'stats-panel-banner' },
          pageBanner.message || JSON.stringify(pageBanner)
        )
      : null,
    React.createElement('div', { className: 'mtx-stats-panel', 'data-testid': 'stats-panel' }, stats.map((entry) => statCard(entry, pageBanner)))
  );
}

module.exports = { StatsPanel, statCard, SIX_COUNTS };
