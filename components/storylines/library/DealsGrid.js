// WP-V5-018c-front-door/019 — the 12-deal library grid: headline typed
// facts + phase digest, linking to the deal page. Plain React.createElement
// (no JSX), matching components/storylines/deal/*.js so it can be required
// and rendered directly under `node --test`.
//
// Design-polish pass (Ben, 2026-07-25): hierarchy fix — the deal NAME leads
// (what a partner scans for), the headline per-share figure is the visual
// anchor (TypedNumber's usd_per_share formatting + larger type do the
// rest), and phase/comparability move from raw "phase: signed" text lines
// to small labeled chips (same idiom as the legacy Corpus .chip), so the
// card reads as a card, not a log line.

'use strict';

const React = require('react');
const { TypedNumber } = require('../../chrome/fidelity/TypedNumber');

function phaseChip(currentPhase) {
  if (!currentPhase) {
    return React.createElement('span', { className: 'mtx-chip is-missing', 'data-testid': 'deal-card-phase-chip' }, 'phase not recorded');
  }
  return React.createElement(
    'span',
    { className: 'mtx-chip mtx-chip-phase', 'data-testid': 'deal-card-phase-chip', 'data-phase': currentPhase.phase },
    currentPhase.phase.replace(/_/g, ' '),
    currentPhase.certainty === 'fuzzy' ? React.createElement('span', { className: 'mtx-fuzzy-flag' }, ' (fuzzy)') : null
  );
}

function comparabilityChip(complete) {
  const label = complete === true ? 'comparable' : complete === false ? 'incomplete' : 'not recorded';
  return React.createElement(
    'span',
    { className: 'mtx-chip mtx-chip-comparability', 'data-testid': 'deal-card-comparability-chip', 'data-complete': String(complete) },
    label
  );
}

function dealCard(deal) {
  return React.createElement(
    'article',
    { className: 'mtx-library-deal-card', key: deal.deal_id, 'data-testid': 'library-deal-card' },
    React.createElement(
      'a',
      { href: `/storylines/deals/${deal.deal_id}`, className: 'mtx-library-deal-link' },
      React.createElement('p', { className: 'mtx-library-deal-parties' }, `${deal.target || 'target unknown'} / ${deal.acquirer || 'acquirer unknown'}`),
      React.createElement('p', { className: 'mtx-library-deal-sector' }, deal.sector || 'sector unrecorded'),
      deal.headline_per_share
        ? React.createElement(
            'p',
            { className: 'mtx-library-deal-headline' },
            React.createElement(TypedNumber, { number: deal.headline_per_share, className: 'mtx-library-deal-headline-value' })
          )
        : React.createElement('p', { className: 'mtx-library-deal-headline is-missing' }, 'no consideration package on record')
    ),
    React.createElement(
      'div',
      { className: 'mtx-library-deal-chips' },
      phaseChip(deal.current_phase),
      comparabilityChip(deal.comparability_complete)
    )
  );
}

function DealsGrid({ deals }) {
  if (!deals || !deals.length) return null;
  return React.createElement('div', { className: 'mtx-library-deals-grid', 'data-testid': 'library-deals-grid' }, deals.map(dealCard));
}

module.exports = { DealsGrid, dealCard };
