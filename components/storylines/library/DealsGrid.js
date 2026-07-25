// WP-V5-018c-front-door/019 — the 12-deal library grid: headline typed
// facts + phase digest, linking to the deal page. Plain React.createElement
// (no JSX), matching components/storylines/deal/*.js so it can be required
// and rendered directly under `node --test`.

'use strict';

const React = require('react');
const { TypedNumber } = require('../../chrome/fidelity/TypedNumber');

function dealCard(deal) {
  return React.createElement(
    'article',
    { className: 'mtx-library-deal-card', key: deal.deal_id, 'data-testid': 'library-deal-card' },
    React.createElement(
      'a',
      { href: `/storylines/deals/${deal.deal_id}`, className: 'mtx-library-deal-link' },
      React.createElement('p', { className: 'mtx-library-deal-parties' }, `${deal.target || 'target unknown'} / ${deal.acquirer || 'acquirer unknown'}`)
    ),
    React.createElement('p', { className: 'mtx-library-deal-sector' }, deal.sector || 'sector unrecorded'),
    deal.headline_per_share
      ? React.createElement(
          'p',
          { className: 'mtx-library-deal-headline' },
          React.createElement(TypedNumber, { number: deal.headline_per_share })
        )
      : React.createElement('p', { className: 'mtx-library-deal-headline is-missing' }, 'no consideration package on record'),
    deal.current_phase
      ? React.createElement(
          'p',
          { className: 'mtx-library-deal-phase' },
          `phase: ${deal.current_phase.phase.replace(/_/g, ' ')}`,
          deal.current_phase.certainty === 'fuzzy' ? React.createElement('span', { className: 'mtx-fuzzy-flag' }, ' (fuzzy)') : null
        )
      : React.createElement('p', { className: 'mtx-library-deal-phase is-missing' }, 'no phase digest on record'),
    React.createElement(
      'p',
      { className: 'mtx-library-deal-comparability' },
      deal.comparability_complete === true
        ? 'comparability: complete'
        : deal.comparability_complete === false
          ? 'comparability: incomplete'
          : 'comparability: not recorded'
    )
  );
}

function DealsGrid({ deals }) {
  if (!deals || !deals.length) return null;
  return React.createElement('div', { className: 'mtx-library-deals-grid', 'data-testid': 'library-deals-grid' }, deals.map(dealCard));
}

module.exports = { DealsGrid, dealCard };
