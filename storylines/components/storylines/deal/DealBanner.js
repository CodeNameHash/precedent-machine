// WP-V5-018b (step 17) — deal header/banner. Renders a pre-built view model
// (components/storylines/deal/lib.js#buildBannerViewModel) — no formatting,
// no DB calls, no invented numbers: every economic value is a TypedNumber
// (IV.5 rule 1); a null headline always renders its typed null_reason
// (never blank, never a guess). Written as plain React.createElement, no
// JSX, matching components/chrome/fidelity/* so tests/ui/deal-page/*.test.js
// can require() and render it directly under `node --test` with no build
// step.
//
// Edit affordance: takes `mode` ('view'|'edit') as an explicit prop rather
// than reading components/chrome/ViewModeContext.js directly — that module
// is authored in JSX (fine under Next's build, but it means plain
// `require()` can't load it, and this component must `require()` cleanly
// under `node --test` with no build step, same as components/chrome/
// fidelity/*). The page (../pages/storylines/deals/[dealId].js, a JSX file
// compiled by Next) reads useViewMode() and passes `mode` down — same
// context, no fork, just pushed one level up so this file stays plain
// React.createElement. 'edit' mode shows a stub banner strip naming that
// edits queue to an overlay — the overlay write path is a later packet; no
// fake saves happen here.

'use strict';

const React = require('react');
const { TypedNumber } = require('../../chrome/fidelity/TypedNumber');
const { humanizeReason } = require('./lib');

function componentRow(c) {
  const bits = [
    React.createElement('span', { className: 'mtx-pkg-component-form', key: 'form' }, c.form.replace(/_/g, ' ')),
    c.payer ? React.createElement('span', { className: 'mtx-pkg-component-payer', key: 'payer' }, `payer: ${c.payer}`) : null,
  ];
  const value = c.isRange
    ? React.createElement(
        'span',
        { className: 'mtx-pkg-component-range' },
        React.createElement(TypedNumber, { number: c.rangeLow }),
        ' – ',
        React.createElement(TypedNumber, { number: c.rangeHigh })
      )
    : React.createElement(TypedNumber, { number: c.amount });
  return React.createElement(
    'li',
    { className: 'mtx-pkg-component', key: c.key, 'data-form': c.form, 'data-payer': c.payer || '' },
    React.createElement('div', { className: 'mtx-pkg-component-head' }, bits),
    value,
    c.valueBasis ? React.createElement('span', { className: 'mtx-pkg-component-basis' }, `(${humanizeReason(c.valueBasis)})`) : null,
    c.contingency
      ? React.createElement('span', { className: 'mtx-pkg-component-contingency' }, `contingency: ${humanizeReason(c.contingency.kind || 'unspecified')}`)
      : null
  );
}

function EditAffordance() {
  return React.createElement(
    'div',
    { className: 'mtx-banner-edit-affordance', 'data-affordance': 'edit-stub' },
    'EDIT MODE — changes here will queue to the edit-overlay review path (not yet wired; nothing saves from this build).'
  );
}

function DealBanner({ vm, mode = 'view' }) {
  if (!vm || !vm.deal) throw new Error('DealBanner: requires a view model from buildBannerViewModel');
  const { deal, package: pkg, status } = vm;

  return React.createElement(
    'section',
    { className: 'mtx-deal-banner', 'data-testid': 'deal-banner' },
    mode === 'edit' ? React.createElement(EditAffordance) : null,
    React.createElement(
      'div',
      { className: 'mtx-deal-banner-parties' },
      React.createElement('span', { className: 'mtx-deal-banner-party is-target' }, deal.target || 'target (unnamed)'),
      React.createElement('span', { className: 'mtx-deal-banner-vs', 'aria-hidden': 'true' }, '→'),
      React.createElement('span', { className: 'mtx-deal-banner-party is-acquirer' }, deal.acquirer || 'acquirer (unnamed)')
    ),
    React.createElement(
      'div',
      { className: 'mtx-deal-banner-meta' },
      deal.sector ? React.createElement('span', { className: 'mtx-deal-banner-sector' }, deal.sector) : null,
      deal.announceDate ? React.createElement('span', { className: 'mtx-deal-banner-announce' }, `announced ${deal.announceDate}`) : null,
      status ? React.createElement('span', { className: 'mtx-deal-banner-status', 'data-phase': status.phase || '' }, status.label) : null
    ),
    React.createElement(
      'div',
      { className: 'mtx-deal-banner-headline' },
      React.createElement('span', { className: 'mtx-deal-banner-headline-label' }, 'headline'),
      React.createElement(TypedNumber, { number: vm.headline, className: 'mtx-deal-banner-headline-value' }),
      pkg && pkg.validUntil ? React.createElement('span', { className: 'mtx-deal-banner-valid-until' }, `valid until ${pkg.validUntil}`) : null
    ),
    pkg
      ? React.createElement('ul', { className: 'mtx-pkg-components' }, pkg.components.map(componentRow))
      : React.createElement(
          'p',
          { className: 'mtx-deal-banner-no-package', 'data-testid': 'no-package-reason' },
          `no consideration package selected — ${humanizeReason(vm.packageSelection === 'none' ? 'no_signed_package_identified' : vm.packageSelection)}`
        )
  );
}

module.exports = { DealBanner, componentRow };
