// WP-V5-018b (step 17) — paginated action list. "Speed is a feature": pages
// are server-rendered, full page loads via plain <a href="?page=N"> links
// (no client fetch, no infinite scroll) — Ben's "super light, quick"
// requirement. Each row links to its ActionInspector anchor; the inspector
// panels themselves render alongside the list (hidden until :target, see
// styles/deal-page.css) so the click/focus -> inspector path needs zero JS.
//
// Inspector panels themselves are rendered ONCE at the page level (dedupe:
// the same action can be both a track-phase boundary and a list row; two DOM
// elements sharing id="action-{id}" would be invalid HTML) — see
// pages/storylines/deals/[dealId].js. This component renders rows only.
//
// Plain React.createElement, no JSX (see DealBanner.js header for why).

'use strict';

const React = require('react');

function row(vm) {
  return React.createElement(
    'li',
    { className: 'mtx-action-list-row', key: vm.id, 'data-testid': 'action-list-row' },
    React.createElement('a', { href: `#action-${vm.id}`, className: 'mtx-action-list-row-link' },
      React.createElement('span', { className: 'mtx-action-list-row-date' }, vm.occurredOn || vm.dateLo || vm.dateHi || 'undated'),
      React.createElement('span', { className: 'mtx-action-list-row-type' }, vm.actionType.replace(/_/g, ' ')),
      vm.guard.passed === false ? React.createElement('span', { className: 'mtx-action-list-row-guard-fail' }, 'guard failed') : null
    )
  );
}

function pageLink(dealId, page, label, disabled) {
  if (disabled) return React.createElement('span', { className: 'mtx-pagination-link is-disabled', key: label }, label);
  return React.createElement('a', { className: 'mtx-pagination-link', href: `?page=${page}`, key: label }, label);
}

function ActionList({ dealId, actionVms, page = 1, pageSize = 25, total = 0 }) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  return React.createElement(
    'div',
    { className: 'mtx-action-list', 'data-testid': 'action-list' },
    React.createElement('ul', { className: 'mtx-action-list-rows' }, actionVms.map(row)),
    React.createElement(
      'nav',
      { className: 'mtx-pagination', 'aria-label': 'action list pages' },
      pageLink(dealId, page - 1, '← prev', page <= 1),
      React.createElement('span', { className: 'mtx-pagination-status' }, `page ${page} of ${pageCount}`),
      pageLink(dealId, page + 1, 'next →', page >= pageCount)
    )
  );
}

module.exports = { ActionList, row };
