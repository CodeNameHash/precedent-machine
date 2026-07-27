// The deal index's filter/sort engine.
//
// Ben, 2026-07-27, verbatim: "why is the filtering so limited. Why can't we
// filter by all the columns available in the table. Btw do the column filters
// match those in the precedent machine project and can we add the same extra
// columns too?"
//
// These are precedent-machine's own DealsTable semantics, asserted against OUR
// port (components/storylines/library/deal-filters.js): within a column values
// OR, across columns they AND, the free-text box ANDs with everything, the
// value shorthand round-trips with what the column displays, a date `to` bound
// includes that whole day, and nulls sort last in BOTH directions.
//
// Plus the two things that are ours rather than PM's: the URL keys are
// namespaced so they cannot collide with the phrasebook's own query params, and
// a firm name containing commas survives the round trip.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const F = require('../../../components/storylines/library/deal-filters');
const { DealIndex, indexRow } = require('../../../components/storylines/library/DealIndex');

const PW = 'Paul, Weiss, Rifkind, Wharton & Garrison LLP';

/** Three rows in the shape indexRow() produces, including a deliberately bare one. */
const ROWS = [
  {
    deal_id: 'deal-a',
    target: 'Metsera, Inc.',
    acquirer: 'Pfizer Inc.',
    sector: 'Biopharma',
    announce_date: '2025-09-22',
    headline_per_share: { unit: 'usd_per_share', value: 47.5, basis_ref: {}, null_reason: null },
    consideration: 'Cash + CVR',
    target_advisors: ['Goldman Sachs & Co. LLC', 'Guggenheim Securities'],
    target_counsel: [PW],
    acquirer_advisors: [],
    acquirer_counsel: ['Wachtell, Lipton, Rosen & Katz'],
  },
  {
    deal_id: 'deal-b',
    target: 'Envestnet, Inc.',
    acquirer: 'BCPE Pequod Buyer, Inc.',
    sector: 'Financial Technology',
    announce_date: '2024-07-11',
    headline_per_share: { unit: 'usd_per_share', value: 63.15, basis_ref: {}, null_reason: null },
    consideration: 'Cash',
    target_advisors: ['Morgan Stanley'],
    target_counsel: [PW],
    acquirer_advisors: [],
    acquirer_counsel: ['Ropes & Gray LLP'],
  },
  {
    deal_id: 'deal-c',
    target: 'SkyWater Technology, Inc.',
    acquirer: null,
    sector: null,
    announce_date: null,
    // The live corpus really does carry a null-valued envelope with a reason.
    headline_per_share: { unit: 'usd_per_share', value: null, basis_ref: {}, null_reason: 'mixed_value_basis' },
    consideration: null,
    target_advisors: [],
    target_counsel: [],
    acquirer_advisors: [],
    acquirer_counsel: [],
  },
];

const ids = (rows) => rows.map((r) => r.deal_id);

function withFilter(mutate) {
  const f = F.makeDefaultFilters();
  mutate(f);
  return f;
}

/* ------------------------------------------------------------ semantics -- */

test('within a column selected values OR together', () => {
  const f = withFilter((x) => x.sector.add('Biopharma').add('Financial Technology'));
  assert.deepEqual(ids(F.applyFilters(ROWS, f, '')), ['deal-a', 'deal-b']);
});

test('across columns filters AND together', () => {
  const both = withFilter((x) => {
    x.sector.add('Biopharma').add('Financial Technology');
    x.targetAdvisors.add('Morgan Stanley');
  });
  assert.deepEqual(ids(F.applyFilters(ROWS, both, '')), ['deal-b'], 'only the row satisfying both survives');

  const impossible = withFilter((x) => {
    x.sector.add('Biopharma');
    x.targetAdvisors.add('Morgan Stanley');
  });
  assert.deepEqual(ids(F.applyFilters(ROWS, impossible, '')), [], 'AND can legitimately return nothing');
});

test('a multi-valued column matches on any one of its values', () => {
  const f = withFilter((x) => x.targetAdvisors.add('Guggenheim Securities'));
  assert.deepEqual(ids(F.applyFilters(ROWS, f, '')), ['deal-a']);
});

test('the free-text box ANDs with the column filters and reads party and firm names', () => {
  assert.deepEqual(ids(F.applyFilters(ROWS, F.makeDefaultFilters(), 'pfizer')), ['deal-a'], 'an acquirer name');
  assert.deepEqual(ids(F.applyFilters(ROWS, F.makeDefaultFilters(), 'ropes')), ['deal-b'], 'a counsel name');
  assert.deepEqual(
    ids(F.applyFilters(ROWS, F.makeDefaultFilters(), 'paul, weiss')),
    ['deal-a', 'deal-b'],
    'a firm acting on both'
  );

  const f = withFilter((x) => x.sector.add('Biopharma'));
  assert.deepEqual(ids(F.applyFilters(ROWS, f, 'ropes')), [], 'search ANDs with the column, it does not widen it');
});

test('a value range excludes rows carrying no figure — an absent number is never read as zero', () => {
  const min = withFilter((x) => {
    x.perShare = { min: 50, max: null };
  });
  assert.deepEqual(ids(F.applyFilters(ROWS, min, '')), ['deal-b']);

  const max = withFilter((x) => {
    x.perShare = { min: null, max: 50 };
  });
  assert.deepEqual(ids(F.applyFilters(ROWS, max, '')), ['deal-a']);

  const band = withFilter((x) => {
    x.perShare = { min: 0, max: 1000 };
  });
  assert.deepEqual(ids(F.applyFilters(ROWS, band, '')), ['deal-a', 'deal-b'], 'the null-valued envelope is excluded');
});

test('a date range is inclusive at both ends, and the end bound covers the whole day', () => {
  const exact = withFilter((x) => {
    x.announced = { from: '2025-09-22', to: '2025-09-22' };
  });
  assert.deepEqual(ids(F.applyFilters(ROWS, exact, '')), ['deal-a'], 'from == to == the announcement day matches');

  const open = withFilter((x) => {
    x.announced = { from: '2025-01-01', to: null };
  });
  assert.deepEqual(ids(F.applyFilters(ROWS, open, '')), ['deal-a']);

  const undated = withFilter((x) => {
    x.announced = { from: null, to: '2030-01-01' };
  });
  assert.deepEqual(ids(F.applyFilters(ROWS, undated, '')), ['deal-a', 'deal-b'], 'an undated row cannot satisfy a bound');
});

/* ----------------------------------------------------------- value shorthand */

test('the value shorthand round-trips with what the column displays', () => {
  assert.equal(F.parseValueShorthand('5B'), 5e9);
  assert.equal(F.parseValueShorthand('500M'), 5e8);
  assert.equal(F.parseValueShorthand('250k'), 250000);
  assert.equal(F.parseValueShorthand('$1,200'), 1200);
  assert.equal(F.parseValueShorthand('63.15'), 63.15);
  assert.equal(F.parseValueShorthand(''), null);
  assert.equal(F.parseValueShorthand('not a number'), null);

  for (const s of ['5B', '500M', '250K', '63.15']) {
    assert.equal(F.formatValueShort(F.parseValueShorthand(s)), s, `${s} survives parse -> format`);
  }
});

/* ------------------------------------------------------------------ sort -- */

test('nulls sort last in both directions', () => {
  for (const dir of ['asc', 'desc']) {
    const byValue = F.sortRows(ROWS, { key: 'perShare', dir });
    assert.equal(byValue[byValue.length - 1].deal_id, 'deal-c', `perShare ${dir}: the null-valued row is last`);
    const byDate = F.sortRows(ROWS, { key: 'announced', dir });
    assert.equal(byDate[byDate.length - 1].deal_id, 'deal-c', `announced ${dir}: the undated row is last`);
    const byText = F.sortRows(ROWS, { key: 'sector', dir });
    assert.equal(byText[byText.length - 1].deal_id, 'deal-c', `sector ${dir}: the row with no sector is last`);
    const byMulti = F.sortRows(ROWS, { key: 'targetAdvisors', dir });
    assert.equal(byMulti[byMulti.length - 1].deal_id, 'deal-c', `advisors ${dir}: the row with none is last`);
  }
});

test('sorting orders the rows that do carry a value', () => {
  assert.deepEqual(ids(F.sortRows(ROWS, { key: 'perShare', dir: 'asc' })).slice(0, 2), ['deal-a', 'deal-b']);
  assert.deepEqual(ids(F.sortRows(ROWS, { key: 'announced', dir: 'desc' })).slice(0, 2), ['deal-a', 'deal-b']);
  assert.deepEqual(ids(F.sortRows(ROWS, { key: 'target', dir: 'asc' })), ['deal-b', 'deal-a', 'deal-c']);
});

test('an unknown sort key leaves the order alone rather than throwing', () => {
  assert.deepEqual(ids(F.sortRows(ROWS, { key: 'nope', dir: 'asc' })), ids(ROWS));
});

/* ------------------------------------------------------------- faceting -- */

test('a column’s options are faceted by every OTHER column, and keep its own selections', () => {
  const f = withFilter((x) => x.sector.add('Biopharma'));
  const opts = F.facetOptions(ROWS, f, '');
  assert.deepEqual(opts.targetAdvisors, ['Goldman Sachs & Co. LLC', 'Guggenheim Securities'], 'narrowed by sector');
  assert.ok(
    opts.sector.includes('Financial Technology'),
    'the sector column still offers its own unselected values, so multi-select stays possible'
  );

  const gone = withFilter((x) => x.sector.add('Nowhere'));
  assert.ok(F.facetOptions(ROWS, gone, '').sector.includes('Nowhere'), 'a selection at zero results stays un-pickable-out');
});

/* -------------------------------------------------------------- URL state */

test('filter state round-trips through the URL, commas in firm names included', () => {
  const f = withFilter((x) => {
    x.targetCounsel.add(PW);
    x.sector.add('Biopharma');
    x.perShare = { min: 25, max: 100 };
    x.announced = { from: '2024-01-01', to: '2026-01-01' };
  });
  const sort = { key: 'perShare', dir: 'asc' };
  const params = F.filtersToQueryParams(f, sort, 'metsera');

  for (const key of Object.keys(params)) {
    assert.ok(key.startsWith(F.PARAM_PREFIX), `${key} is namespaced so it cannot collide with ?q=/?type=/?concept=`);
  }
  assert.ok(!params[`${F.PARAM_PREFIX}targetCounsel`].includes(', '), 'the comma in the firm name is encoded, not a separator');

  const back = F.queryParamsToFilters(params);
  assert.deepEqual([...back.targetCounsel], [PW], 'the firm name comes back whole');
  assert.deepEqual([...back.sector], ['Biopharma']);
  assert.deepEqual(back.perShare, { min: 25, max: 100 });
  assert.deepEqual(back.announced, { from: '2024-01-01', to: '2026-01-01' });
  assert.equal(F.queryTextFromParams(params), 'metsera');
  assert.deepEqual(F.parseSortParam(params), sort);

  // And the round-tripped state selects the same rows as the original.
  assert.deepEqual(
    ids(F.applyFilters(ROWS, back, F.queryTextFromParams(params))),
    ids(F.applyFilters(ROWS, f, 'metsera'))
  );
});

test('the default sort and an empty filter set produce no query string at all', () => {
  assert.deepEqual(F.filtersToQueryParams(F.makeDefaultFilters(), F.DEFAULT_SORT, ''), {});
});

test('a hand-edited sort param falls back rather than sorting on a column that does not exist', () => {
  assert.deepEqual(F.parseSortParam({ [`${F.PARAM_PREFIX}sort`]: 'nope:asc' }), F.DEFAULT_SORT);
  assert.deepEqual(F.parseSortParam({}), F.DEFAULT_SORT);
  assert.deepEqual(F.parseSortParam({ [`${F.PARAM_PREFIX}sort`]: 'target:asc' }), { key: 'target', dir: 'asc' });
});

/* --------------------------------------------------------------- chips ---- */

test('every active filter produces a removable chip, in display labels', () => {
  const f = withFilter((x) => {
    x.targetCounsel.add(PW);
    x.perShare = { min: 25, max: null };
    x.announced = { from: null, to: '2026-01-01' };
  });
  const chips = F.buildChips(f, 'metsera');
  const byLabel = chips.map((c) => c.label);
  assert.ok(byLabel.some((l) => l.includes('Search:') && l.includes('metsera')));
  assert.ok(byLabel.includes(`Target counsel: ${PW}`));
  assert.ok(byLabel.some((l) => l === 'Per share ≥ $25'));
  assert.ok(byLabel.some((l) => l === 'Announced to 2026-01-01'));
  assert.equal(F.buildChips(F.makeDefaultFilters(), '').length, 0, 'no filters, no chips');
});

test('hasAnyActiveFilter sees every kind of filter', () => {
  assert.equal(F.hasAnyActiveFilter(F.makeDefaultFilters(), ''), false);
  assert.equal(F.hasAnyActiveFilter(F.makeDefaultFilters(), 'x'), true);
  assert.equal(F.hasAnyActiveFilter(withFilter((x) => x.sector.add('Biopharma')), ''), true);
  assert.equal(F.hasAnyActiveFilter(withFilter((x) => { x.perShare = { min: 1, max: null }; }), ''), true);
  assert.equal(F.hasAnyActiveFilter(withFilter((x) => { x.announced = { from: '2020-01-01', to: null }; }), ''), true);
});

/* ------------------------------------------------------- the rendered table */

test('the table renders every column, and absent data is an em dash', () => {
  // Ben, 2026-07-27: the four advisor/counsel columns became ADDABLE rather
  // than always-on (see tests/ui/phrasebook/column-picker.test.js), so this
  // test — which is about CELL rendering, not about the default set — asks for
  // the whole table explicitly.
  const html = renderToStaticMarkup(
    React.createElement(DealIndex, { deals: ROWS.map(indexRow), initialColumns: F.COLUMNS.map((c) => c.key) })
  );

  for (const col of F.COLUMNS) {
    assert.ok(html.includes(`>${col.label}`), `the ${col.key} column has its heading`);
  }
  assert.equal((html.match(/data-testid="deal-index-row"/g) || []).length, 3, 'one row per deal');
  assert.ok(html.includes('href="/storylines/deals/deal-a"'), 'the target cell opens the deal');
  assert.ok(html.includes('Cash + CVR'), 'the consideration form is shown in English');
  // The ampersand is entity-escaped by the renderer; the name is otherwise whole.
  assert.ok(html.includes(PW.replace('&', '&amp;')), 'counsel names are shown whole');
  assert.ok(html.includes('—'), 'absence renders an em dash');
  assert.ok(!html.includes('mixed_value_basis'), 'the null reason never reaches the page');
});

test('a row read without the extra columns still renders — nothing is fabricated', () => {
  const bare = indexRow({ deal_id: 'deal-z', target: 'Bare Co.' });
  assert.deepEqual(bare.target_advisors, []);
  assert.equal(bare.consideration, null);
  const html = renderToStaticMarkup(React.createElement(DealIndex, { deals: [bare] }));
  assert.ok(html.includes('href="/storylines/deals/deal-z"'));
  assert.ok(html.includes('—'));
});
