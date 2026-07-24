// WP-V5-018b (step 17) — DealBanner render tests. Fixture-driven, no DB:
// exercises components/storylines/deal/lib.js#buildBannerViewModel exactly
// as lib/server/deal-page-data.js does, then renders DealBanner over the
// result. Pins the two IV.5 rule 1 requirements the packet brief calls out
// by name: typed numbers only (never a bare/preformatted number in the
// banner), and a null headline always renders its typed null_reason.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const { DealBanner } = require('../../../components/storylines/deal/DealBanner');
const { buildBannerViewModel, selectCurrentPackage } = require('../../../components/storylines/deal/lib');

const METSERA_DEAL = {
  deal_id: '885edae5-49e8-464a-9f33-edd229119d7c',
  pm_target: 'Metsera, Inc.',
  pm_acquirer: 'Pfizer Inc.',
  pm_sector: 'Biopharma',
  pm_announce_date: '2025-01-01',
  storylines_status: 'evaluated',
};

// Mirrors the live shape: many historical proposal packages (including a
// 62.20 special-dividend round that was superseded) plus the signed package
// (headline 65.60, also a special-dividend + CVR).
const METSERA_PACKAGES = [
  {
    id: 'pkg-62.20-round',
    headline_per_share: 62.2,
    headline_basis: { null_reason: null, inputs: ['pos-a'], formula: 'sum(firm_per_share_components)' },
    value_basis: 'nominal',
    valid_until: null,
    components: [
      { form: 'special_dividend', unit: 'usd_per_share', amount: 62.2, payer: 'target', value_basis: 'nominal', _basis: { inputs: ['pos-a'] } },
      { form: 'cvr', unit: 'usd_per_share', payer: 'acquirer', range: { low: 0, high: 24 }, _basis: { inputs: ['pos-a2'] } },
    ],
  },
  {
    id: 'pkg-signed',
    headline_per_share: 65.6,
    headline_basis: { null_reason: null, inputs: ['pos-b'], formula: 'sum(firm_per_share_components)' },
    value_basis: 'nominal',
    valid_until: null,
    components: [
      { form: 'special_dividend', unit: 'usd_per_share', amount: 65.6, payer: 'target', value_basis: 'nominal', _basis: { inputs: ['pos-b'] } },
      { form: 'cvr', unit: 'usd_per_share', payer: 'acquirer', range: { low: 0, high: 20.65 }, _basis: { inputs: ['pos-b2'] } },
    ],
  },
];

const METSERA_DEAL_FACTS = [{ dim: 'consideration_form', value: 'cash_plus_cvr', basis: { source: 'pkg-signed', method: 'derived' } }];

test('selectCurrentPackage: picks the package deal_facts.consideration_form names as signed, never a guess by recency', () => {
  const { package: pkg, source } = selectCurrentPackage(METSERA_PACKAGES, METSERA_DEAL_FACTS);
  assert.equal(pkg.id, 'pkg-signed');
  assert.equal(source, 'deal_facts.consideration_form.basis.source');
});

test('selectCurrentPackage: no dealFacts pointer -> null package with a typed reason, never a guess', () => {
  const { package: pkg, source, reason } = selectCurrentPackage(METSERA_PACKAGES, []);
  assert.equal(pkg, null);
  assert.equal(source, 'none');
  assert.equal(reason, 'no_signed_package_identified');
});

test('DealBanner: Metsera renders the signed package headline (65.60), never the superseded 62.20 round', () => {
  const vm = buildBannerViewModel({ deal: METSERA_DEAL, packages: METSERA_PACKAGES, dealFacts: METSERA_DEAL_FACTS, status: null });
  const html = renderToStaticMarkup(React.createElement(DealBanner, { vm }));
  assert.match(html, /65\.6/);
  assert.doesNotMatch(html, /62\.2/);
  assert.match(html, /Metsera/);
  assert.match(html, /Pfizer/);
  // the dividend is present as a target-paid component, not folded into a
  // silent "cash" label
  assert.match(html, /data-payer="target"/);
  assert.match(html, /special dividend/);
});

test('DealBanner: null headline renders its typed null_reason, never blank', () => {
  const unvaluedPkg = {
    id: 'pkg-unvalued',
    headline_per_share: null,
    headline_basis: { null_reason: 'unvalued_stock_component', inputs: [], excluded: [] },
    valid_until: null,
    components: [{ form: 'stock', unit: 'ratio', amount: 0.6, payer: 'acquirer', _basis: { inputs: ['pos-x'] } }],
  };
  const facts = [{ dim: 'consideration_form', value: 'stock', basis: { source: 'pkg-unvalued' } }];
  const vm = buildBannerViewModel({ deal: METSERA_DEAL, packages: [unvaluedPkg], dealFacts: facts, status: null });
  const html = renderToStaticMarkup(React.createElement(DealBanner, { vm }));
  assert.match(html, /unvalued_stock_component/);
  assert.match(html, /—/); // the typed-null renderer's "— (reason)" marker, never an empty string
});

test('DealBanner: no package selected -> named reason, not a blank banner', () => {
  const vm = buildBannerViewModel({ deal: METSERA_DEAL, packages: METSERA_PACKAGES, dealFacts: [], status: null });
  const html = renderToStaticMarkup(React.createElement(DealBanner, { vm }));
  assert.match(html, /no consideration package selected/);
  assert.match(html, /no signed package identified/);
});

test('DealBanner: edit mode renders the overlay-queue affordance stub, no fake save UI', () => {
  const vm = buildBannerViewModel({ deal: METSERA_DEAL, packages: METSERA_PACKAGES, dealFacts: METSERA_DEAL_FACTS, status: null });
  const html = renderToStaticMarkup(React.createElement(DealBanner, { vm, mode: 'edit' }));
  assert.match(html, /edit-overlay review path/);
  const viewHtml = renderToStaticMarkup(React.createElement(DealBanner, { vm, mode: 'view' }));
  assert.doesNotMatch(viewHtml, /edit-overlay review path/);
});

test('DealBanner: throws without a view model rather than rendering blank', () => {
  assert.throws(() => renderToStaticMarkup(React.createElement(DealBanner, {})), /requires a view model/);
});
