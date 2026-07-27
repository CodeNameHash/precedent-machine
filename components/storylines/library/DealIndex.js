// The deal index, in the brief design language.
//
// Ben, 2026-07-27, verbatim: "/storylines should have the phrase book at the
// top then the index below (where has the index gone)?" — and, on the legacy
// Shell/mtx table the index used to live in at /storylines/deals, "AWFUL".
//
// So the index moves onto the phrasebook page and is re-cut in the same
// typographic language as /storylines/deals/[dealId]: brf- classes only, one
// hairline table, no cards, no chrome. The rows are the SAME data the library
// page reads (lib/server/library-data.js -> loadLibraryPage(), shaped by
// shapeDealSummary), passed straight through — this component invents nothing
// and derives nothing.
//
// IV.5 rule 1 (numbers travel typed, format at the edge): the per-share figure
// is a typed envelope and is rendered through the ONE shared formatter,
// formatTypedNumber(), never with a local toFixed. The full <TypedNumber>
// element is deliberately NOT used in an index row: it renders its basis_ref
// JSON into a <code>, which is exactly the raw-key leak the phrasebook page
// forbids (tests/ui/phrasebook/no-raw-keys.test.js), and a null envelope opens
// a "why?" affordance. Both belong on the deal page this row links to — where
// IV.5 rule 3's inspectability already lives — not in a twelve-row index.
//
// Written as plain React.createElement (no JSX) so tests/ui/*.test.js can
// `require()` and render it under `node --test` with no build step.

'use strict';

const React = require('react');
const { formatTypedNumber } = require('../../chrome/fidelity/TypedNumber');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * "2025-10-17" -> "17 Oct 2025". String surgery, not Date parsing: a date-only
 * string parsed locally can shift a day depending on the reader's timezone,
 * and an index of announcement dates must read the same everywhere.
 */
function announcedLabel(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!m) return null;
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${Number(m[3])} ${month} ${m[1]}` : null;
}

/** "Metsera, Inc. / Pfizer Inc." — the parties as one line, target first. */
function partiesLabel(deal) {
  const parts = [deal.target, deal.acquirer].filter(Boolean);
  return parts.length ? parts.join(' / ') : null;
}

function PerShare({ number }) {
  if (!number || typeof number !== 'object' || number.value === null || number.value === undefined) {
    return React.createElement('span', { className: 'brf-index-dash' }, '—');
  }
  return React.createElement('span', { className: 'brf-num' }, formatTypedNumber(number));
}

function DealRow({ deal }) {
  const parties = partiesLabel(deal);
  const announced = announcedLabel(deal.announce_date);
  return React.createElement(
    'tr',
    { className: 'brf-index-row', 'data-testid': 'deal-index-row' },
    React.createElement(
      'td',
      { className: 'brf-index-parties' },
      React.createElement(
        'a',
        { className: 'brf-index-link', href: `/storylines/deals/${deal.deal_id}` },
        // A summary with no header names is still a real, openable deal row —
        // it says so rather than rendering an empty cell or an id.
        parties || 'Parties not recorded on this summary'
      )
    ),
    React.createElement(
      'td',
      { className: 'brf-index-date' },
      announced || React.createElement('span', { className: 'brf-index-dash' }, '—')
    ),
    React.createElement(
      'td',
      { className: 'brf-index-sector' },
      deal.sector || React.createElement('span', { className: 'brf-index-dash' }, '—')
    ),
    React.createElement(
      'td',
      { className: 'brf-index-value' },
      React.createElement(PerShare, { number: deal.headline_per_share })
    )
  );
}

/**
 * The five fields an index row renders, and nothing else. shapeDealSummary()
 * also carries per-deal `counts` (an actions_by_type map, 84 registry keys
 * wide) and the comparability flags; serialising those into the page's props
 * would put the whole vocabulary into __NEXT_DATA__ for a table that shows four
 * columns. Narrowed on the server, where the summary is already in hand.
 */
function indexRow(deal) {
  return {
    deal_id: deal.deal_id,
    target: deal.target ?? null,
    acquirer: deal.acquirer ?? null,
    sector: deal.sector ?? null,
    announce_date: deal.announce_date ?? null,
    headline_per_share: deal.headline_per_share || null,
  };
}

/**
 * @param {{deals: object[], unavailable?: boolean}} props `deals` are
 *   indexRow()/shapeDealSummary() rows; `unavailable` renders the one quiet line the page
 *   shows instead of the index when the library read failed — the phrasebook
 *   above it must never break because of this section.
 */
function DealIndex({ deals, unavailable = false }) {
  const rows = deals || [];

  const head = React.createElement(
    'div',
    { className: 'brf-section-head' },
    React.createElement('p', { className: 'brf-section-title' }, 'Deals'),
    rows.length
      ? React.createElement(
          'p',
          { className: 'brf-label brf-label-9', style: { marginLeft: 'auto' } },
          `${rows.length} indexed`
        )
      : null
  );

  if (unavailable || !rows.length) {
    return React.createElement(
      'section',
      { className: 'brf-index', id: 'deals', 'data-testid': 'deal-index' },
      head,
      React.createElement(
        'p',
        { className: 'brf-index-note' },
        unavailable
          ? 'The deal index could not be read for this request, so it is not being shown rather than shown stale.'
          : 'No deals are published at this release.'
      )
    );
  }

  return React.createElement(
    'section',
    { className: 'brf-index', id: 'deals', 'data-testid': 'deal-index' },
    head,
    React.createElement(
      'table',
      { className: 'brf-index-table' },
      React.createElement(
        'thead',
        null,
        React.createElement(
          'tr',
          null,
          React.createElement('th', { className: 'brf-label brf-label-9', scope: 'col' }, 'Target / Acquirer'),
          React.createElement('th', { className: 'brf-label brf-label-9', scope: 'col' }, 'Announced'),
          React.createElement('th', { className: 'brf-label brf-label-9', scope: 'col' }, 'Sector'),
          React.createElement(
            'th',
            { className: 'brf-label brf-label-9 brf-index-value', scope: 'col' },
            'Per share'
          )
        )
      ),
      React.createElement(
        'tbody',
        null,
        rows.map((deal) => React.createElement(DealRow, { deal, key: deal.deal_id }))
      )
    )
  );
}

module.exports = { DealIndex, indexRow, announcedLabel, partiesLabel };
