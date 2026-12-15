// The deal index's column picker — Ben, 2026-07-27, verbatim: "In the index
// page - you should be able to add columns like in precedent machine".
//
// WHAT PRECEDENT-MACHINE ACTUALLY HAS, read end to end: no column picker.
// components/DealsTable.js declares a fixed `COLUMNS` array of ten and renders
// all ten, always; its per-column header popover offers sort and a value
// checklist, which components/storylines/library/deal-filters.js already
// ported. So this is new behaviour in PM's visual language, and the whole of
// it is engine-side and pure — which is what this file gates:
//
//   - the DEFAULT set is the ten minus the four advisor/counsel columns
//   - add and remove, in table order, never in click order
//   - the parties column cannot be removed (it is the row's only link out)
//   - URL round-trip through `idx_cols`, omitted entirely at the default
//   - the rendered table honours the selection

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const F = require('../../../components/storylines/library/deal-filters');
const { DealIndex } = require('../../../components/storylines/library/DealIndex');

const ADVISORY = ['targetAdvisors', 'targetCounsel', 'acquirerAdvisors', 'acquirerCounsel'];

const ROWS = [
  {
    deal_id: 'd1',
    target: 'Metsera, Inc.',
    acquirer: 'Pfizer Inc.',
    sector: 'Biopharma',
    announce_date: '2025-10-17',
    headline_per_share: {
      unit: 'usd_per_share',
      value: 47.5,
      basis_ref: { id: '8f838877-d976-5657-849c-778947281773', table: 'consideration_packages' },
      null_reason: null,
    },
    consideration: 'Cash',
    target_advisors: ['Goldman Sachs'],
    target_counsel: ['Paul, Weiss, Rifkind, Wharton & Garrison LLP'],
    acquirer_advisors: ['Morgan Stanley'],
    acquirer_counsel: ['Wachtell'],
  },
];

/* ------------------------------------------------------------- the default */

test('the default set is the ten columns minus the four advisor/counsel ones', () => {
  assert.deepEqual([...F.ADDABLE_KEYS].sort(), [...ADVISORY].sort());
  assert.equal(F.DEFAULT_VISIBLE_KEYS.length, F.COLUMNS.length - 4);
  for (const k of ADVISORY) assert.ok(!F.DEFAULT_VISIBLE_KEYS.includes(k), `${k} is visible by default`);
  assert.deepEqual(F.DEFAULT_VISIBLE_KEYS, ['announced', 'target', 'acquirer', 'sector', 'perShare', 'consideration']);
  assert.ok(F.isDefaultVisible(F.DEFAULT_VISIBLE_KEYS));
});

test('visibleColumns resolves to real column objects, in table order', () => {
  // Deliberately out of order going in.
  const cols = F.visibleColumns(['perShare', 'announced', 'target']);
  assert.deepEqual(cols.map((c) => c.key), ['announced', 'target', 'perShare']);
  for (const c of cols) assert.ok(c && c.label, 'a visible column did not resolve');
});

/* --------------------------------------------------------- add and remove */

test('toggleColumn adds and removes, always restoring table order', () => {
  const added = F.toggleColumn(F.DEFAULT_VISIBLE_KEYS, 'targetCounsel');
  assert.ok(added.includes('targetCounsel'));
  assert.equal(added.length, F.DEFAULT_VISIBLE_KEYS.length + 1);
  // Order is COLUMNS order, not "appended at the end".
  assert.deepEqual(added, F.COLUMNS.map((c) => c.key).filter((k) => added.includes(k)));

  const removed = F.toggleColumn(added, 'targetCounsel');
  assert.deepEqual(removed, F.DEFAULT_VISIBLE_KEYS);

  // Removing a default column works too — the picker is not add-only.
  const fewer = F.toggleColumn(F.DEFAULT_VISIBLE_KEYS, 'sector');
  assert.ok(!fewer.includes('sector'));
});

test('the parties column cannot be removed, and neither can the last one', () => {
  const same = F.toggleColumn(F.DEFAULT_VISIBLE_KEYS, 'target');
  assert.deepEqual(same, F.DEFAULT_VISIBLE_KEYS, 'the parties column was removable');

  const one = F.toggleColumn(['announced'], 'announced');
  assert.deepEqual(one, ['announced'], 'the table was emptied');

  assert.deepEqual(F.toggleColumn(F.DEFAULT_VISIBLE_KEYS, 'no_such_column'), F.DEFAULT_VISIBLE_KEYS);
});

/* --------------------------------------------------------- the URL state -- */

test('the default selection writes no param at all', () => {
  assert.deepEqual(F.visibleToQueryParams(F.DEFAULT_VISIBLE_KEYS), {});
  // Order-insensitively — a shuffled but equal set is still the default.
  assert.deepEqual(F.visibleToQueryParams([...F.DEFAULT_VISIBLE_KEYS].reverse()), {});
});

test('a non-default selection round-trips through idx_cols', () => {
  const chosen = F.toggleColumn(F.DEFAULT_VISIBLE_KEYS, 'acquirerCounsel');
  const params = F.visibleToQueryParams(chosen);
  assert.deepEqual(Object.keys(params), ['idx_cols']);
  assert.deepEqual(F.visibleFromParams(params), chosen);

  // The prefix is the index's own namespace, so it cannot collide with the
  // phrasebook's ?q=/?type=/?attr=/?concept= params on the same page.
  assert.ok(Object.keys(params)[0].startsWith(F.PARAM_PREFIX));
});

test('an absent, empty or junk idx_cols degrades to the default table', () => {
  assert.deepEqual(F.visibleFromParams({}), F.DEFAULT_VISIBLE_KEYS);
  assert.deepEqual(F.visibleFromParams({ idx_cols: '' }), F.DEFAULT_VISIBLE_KEYS);
  assert.deepEqual(F.visibleFromParams({ idx_cols: 'nonsense,other' }), F.DEFAULT_VISIBLE_KEYS);
  // A partially-junk list keeps what it recognises rather than falling back.
  assert.deepEqual(F.visibleFromParams({ idx_cols: 'target,nonsense,sector' }), ['target', 'sector']);
});

test('idx_cols coexists with the filter and sort params on one URL', () => {
  const filters = F.makeDefaultFilters();
  filters.sector = new Set(['Biopharma']);
  const params = {
    ...F.filtersToQueryParams(filters, { key: 'target', dir: 'asc' }, 'Pfizer'),
    ...F.visibleToQueryParams(F.toggleColumn(F.DEFAULT_VISIBLE_KEYS, 'targetAdvisors')),
  };
  assert.deepEqual(F.visibleFromParams(params), F.toggleColumn(F.DEFAULT_VISIBLE_KEYS, 'targetAdvisors'));
  assert.deepEqual([...F.queryParamsToFilters(params).sector], ['Biopharma']);
  assert.equal(F.queryTextFromParams(params), 'Pfizer');
  assert.deepEqual(F.parseSortParam(params), { key: 'target', dir: 'asc' });
});

/* ------------------------------------------------------------- the render */

test('the index renders the default columns and offers the rest in the picker', () => {
  const html = renderToStaticMarkup(React.createElement(DealIndex, { deals: ROWS }));

  for (const col of F.COLUMNS) {
    const visible = F.DEFAULT_VISIBLE_KEYS.includes(col.key);
    assert.equal(
      html.includes(`brf-index-th brf-col-${col.key}`),
      visible,
      `column "${col.key}" header should ${visible ? '' : 'not '}be rendered by default`
    );
  }
  // The advisor VALUES are not in the table on first paint…
  assert.ok(!html.includes('Morgan Stanley'), 'a hidden column rendered its values');
  // …but the picker that offers them is there. Its checklist is inside the
  // fixed-position popover, which measures its anchor before it paints and so
  // is deliberately client-only — the button is what server markup can carry,
  // and the toggles themselves are gated by the pure engine tests above.
  assert.ok(html.includes('data-testid="deal-index-column-picker"'));
  assert.match(html, /\+ Columns/);
  assert.ok(html.includes('6/10'), 'the picker does not report how many columns are showing');
});

test('the picker replaced the explainer line the UI copy rule forbids', () => {
  const html = renderToStaticMarkup(React.createElement(DealIndex, { deals: ROWS }));
  assert.ok(
    !html.includes('every column heading sorts and filters'),
    'the obvious-control explainer is still on the page'
  );
});
