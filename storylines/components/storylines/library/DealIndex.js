// The deal index, in the brief design language — now with per-column controls.
//
// Ben, 2026-07-27, verbatim: "/storylines should have the phrase book at the
// top then the index below (where has the index gone)?" — and, on the legacy
// Shell/mtx table the index used to live in at /storylines/deals, "AWFUL".
//
// So the index lives on the phrasebook page and is cut in the same typographic
// language as /storylines/deals/[dealId]: brf- classes only, one hairline
// table, no cards, no chrome. The rows are the SAME data the library page reads
// (lib/server/library-data.js -> loadLibraryPage(), shaped by shapeDealSummary)
// passed straight through — this component invents nothing and derives nothing.
//
// Ben, 2026-07-27, second pass, verbatim: "why is the filtering so limited. Why
// can't we filter by all the columns available in the table. Btw do the column
// filters match those in the precedent machine project and can we add the same
// extra columns too?"
//
// PROVENANCE: the header controls (sort + multi-select filter popover per
// column, value min/max with B/M/K shorthand, date from/to, active-filter chip
// row, shareable URL state) are ported from precedent-machine's
// components/DealsTable.js and restyled into brief chrome. The pure engine is
// ./deal-filters.js — kept free of React exactly as PM keeps it, so the
// semantics are unit-testable without a DOM.
//
// WHAT IS DELIBERATELY NOT PM'S:
//   - PM syncs state through next/router's shallow replace, which REPLACES the
//     whole query object. This table is a section of a page whose own params
//     (?nl=, ?q=, ?concept=, ?type=, ?attr=) are read in getServerSideProps —
//     a whole-object replace would silently drop the query the reader is
//     looking at. So the sync is a history.replaceState that touches only the
//     `idx_`-prefixed keys and leaves every other param alone.
//   - Filtering is client-side over server-fetched rows (12 of them). No fetch,
//     no client data library: speed is a feature, and the whole corpus is
//     already in the props.
//
// IV.5 rule 1 (numbers travel typed, format at the edge): the per-share figure
// is a typed envelope and is rendered through the ONE shared formatter,
// formatTypedNumber(), never with a local toFixed. The full <TypedNumber>
// element is deliberately NOT used in an index row: it renders its basis_ref
// JSON into a <code>, which is exactly the raw-key leak the phrasebook page
// forbids (tests/ui/phrasebook/no-raw-keys.test.js), and a null envelope opens
// a "why?" affordance. Both belong on the deal page this row links to.
//
// Written as plain React.createElement (no JSX) so tests/ui/*.test.js can
// `require()` and render it under `node --test` with no build step.

'use strict';

const React = require('react');
const { useState, useEffect, useMemo, useRef } = React;
const { formatTypedNumber } = require('../../chrome/fidelity/TypedNumber');
const F = require('./deal-filters');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const h = React.createElement;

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

/** Absence, shown — never a blank cell and never a fabricated value. */
function Dash() {
  return h('span', { className: 'brf-index-dash' }, F.EM_DASH);
}

function PerShare({ number }) {
  if (!number || typeof number !== 'object' || number.value === null || number.value === undefined) {
    return h(Dash, null);
  }
  return h('span', { className: 'brf-num' }, formatTypedNumber(number));
}

/* --------------------------------------------------------- URL plumbing --- */

/** The current query string as the plain object ./deal-filters.js expects. */
function readSearchParams() {
  if (typeof window === 'undefined') return {};
  const out = {};
  const usp = new URLSearchParams(window.location.search);
  for (const [k, v] of usp.entries()) if (!(k in out)) out[k] = v;
  return out;
}

/**
 * Write the index's own params back, preserving everything else on the URL.
 * See the header note on why this is not next/router.
 */
function writeSearchParams(params) {
  if (typeof window === 'undefined' || !window.history || !window.history.replaceState) return;
  const usp = new URLSearchParams(window.location.search);
  for (const key of [...usp.keys()]) if (key.startsWith(F.PARAM_PREFIX)) usp.delete(key);
  for (const [key, value] of Object.entries(params)) usp.set(key, value);
  const qs = usp.toString();
  const next = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash || ''}`;
  if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
    window.history.replaceState(window.history.state, '', next);
  }
}

/* ------------------------------------------------- the header controls ---- */

/**
 * Fixed-position popover so it escapes the table's horizontal-scroll clip,
 * closing on outside click / Escape. One open at a time, governed by the
 * shared `openKey` — PM's technique, kept.
 */
function ColumnPopover({ colKey, label, openKey, onOpenKey, anchorRef, children }) {
  const isOpen = openKey === colKey;
  const popRef = useRef(null);
  const [pos, setPos] = useState(null);

  useEffect(() => {
    if (!isOpen) {
      setPos(null);
      return undefined;
    }
    const el = anchorRef.current;
    if (el) {
      const r = el.getBoundingClientRect();
      const width = 260;
      let left = r.left;
      if (left + width > window.innerWidth - 8) left = Math.max(8, window.innerWidth - width - 8);
      const flipUp = r.bottom > window.innerHeight * 0.6;
      setPos({
        left,
        top: flipUp ? undefined : r.bottom + 4,
        bottom: flipUp ? window.innerHeight - r.top + 4 : undefined,
      });
    }
    function onPointerDown(e) {
      if (
        popRef.current &&
        !popRef.current.contains(e.target) &&
        anchorRef.current &&
        !anchorRef.current.contains(e.target)
      ) {
        onOpenKey(null);
      }
    }
    function onKey(e) {
      if (e.key === 'Escape') onOpenKey(null);
    }
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  if (!isOpen || !pos) return null;
  return h(
    'div',
    {
      ref: popRef,
      role: 'dialog',
      'aria-label': `${label} filter`,
      className: 'brf-colpop',
      style: { left: pos.left, top: pos.top, bottom: pos.bottom },
    },
    children
  );
}

function SortOption({ label, active, onClick }) {
  return h(
    'button',
    { type: 'button', onClick, className: active ? 'brf-colpop-sort is-on' : 'brf-colpop-sort' },
    h('span', { 'aria-hidden': 'true', className: 'brf-colpop-tick' }, active ? '✓' : ''),
    label
  );
}

function ChecklistControl({ col, selected, options, onToggleValue, onSelectAll, onClearColumn }) {
  const [search, setSearch] = useState('');
  const needle = search.trim().toLowerCase();
  const visible = needle ? options.filter((o) => o.toLowerCase().includes(needle)) : options;
  return h(
    'div',
    { className: 'brf-colpop-list' },
    h(
      'div',
      { className: 'brf-colpop-actions' },
      h('button', { type: 'button', onClick: () => onSelectAll(col.key, options) }, 'Select all'),
      h('button', { type: 'button', onClick: () => onClearColumn(col.key) }, 'Clear')
    ),
    options.length > 8
      ? h('input', {
          type: 'search',
          value: search,
          onChange: (e) => setSearch(e.target.value),
          placeholder: `Search ${col.label.toLowerCase()}…`,
          className: 'brf-colpop-input',
          'aria-label': `Search ${col.label}`,
        })
      : null,
    h(
      'div',
      { className: 'brf-colpop-scroll' },
      visible.length === 0
        ? h('p', { className: 'brf-colpop-empty' }, 'No matches')
        : visible.map((v) =>
            h(
              'label',
              { className: 'brf-colpop-item', key: v },
              h('input', {
                type: 'checkbox',
                checked: selected.has(v),
                onChange: () => onToggleValue(col.key, v),
              }),
              h('span', null, v)
            )
          )
    )
  );
}

function ValueRangeControl({ range, colKey, onSetRange }) {
  const [minText, setMinText] = useState(range.min != null ? F.formatValueShort(range.min) : '');
  const [maxText, setMaxText] = useState(range.max != null ? F.formatValueShort(range.max) : '');
  const commit = (which, text) => onSetRange(colKey, which, F.parseValueShorthand(text));
  const field = (which, text, setText, caption, placeholder) =>
    h(
      'label',
      { className: 'brf-colpop-field' },
      h('span', { className: 'brf-label brf-label-8' }, caption),
      h('input', {
        type: 'text',
        value: text,
        placeholder,
        onChange: (e) => setText(e.target.value),
        onBlur: (e) => commit(which, e.target.value),
        onKeyDown: (e) => {
          if (e.key === 'Enter') commit(which, e.currentTarget.value);
        },
        className: 'brf-colpop-input',
      })
    );
  return h(
    'div',
    { className: 'brf-colpop-range' },
    field('min', minText, setMinText, 'Min', 'e.g. 25'),
    field('max', maxText, setMaxText, 'Max', 'e.g. 100')
  );
}

function DateRangeControl({ range, colKey, onSetRange }) {
  const field = (which, caption) =>
    h(
      'label',
      { className: 'brf-colpop-field' },
      h('span', { className: 'brf-label brf-label-8' }, caption),
      h('input', {
        type: 'date',
        value: range[which] || '',
        onChange: (e) => onSetRange(colKey, which, e.target.value || null),
        className: 'brf-colpop-input',
      })
    );
  return h('div', { className: 'brf-colpop-range' }, field('from', 'From'), field('to', 'To'));
}

function PopoverBody({ col, sort, onSort, filters, options, handlers }) {
  return h(
    'div',
    { className: 'brf-colpop-body' },
    h(
      'div',
      { className: 'brf-colpop-sorts' },
      F.sortOptionsFor(col.kind).map((opt) =>
        h(SortOption, {
          key: opt.dir,
          label: opt.label,
          active: sort.key === col.key && sort.dir === opt.dir,
          onClick: () => onSort(col.key, opt.dir),
        })
      )
    ),
    col.kind === 'value'
      ? h(ValueRangeControl, { range: filters[col.key], colKey: col.key, onSetRange: handlers.onSetRange })
      : null,
    col.kind === 'date'
      ? h(DateRangeControl, { range: filters[col.key], colKey: col.key, onSetRange: handlers.onSetRange })
      : null,
    col.kind === 'text' || col.kind === 'multi'
      ? h(ChecklistControl, {
          col,
          selected: filters[col.key],
          options: options || [],
          onToggleValue: handlers.onToggleValue,
          onSelectAll: handlers.onSelectAll,
          onClearColumn: handlers.onClearColumn,
        })
      : null
  );
}

function FilterableTh({ col, sort, filters, options, openKey, onOpenKey, onSort, handlers }) {
  const anchorRef = useRef(null);
  const sorted = sort.key === col.key;
  const filtered = F.colHasActiveFilter(col, filters);
  return h(
    'th',
    { scope: 'col', className: `brf-label brf-label-9 brf-index-th brf-col-${col.key}` },
    h(
      'button',
      {
        ref: anchorRef,
        type: 'button',
        className: sorted || filtered ? 'brf-index-thbtn is-on' : 'brf-index-thbtn',
        onClick: () => onOpenKey(openKey === col.key ? null : col.key),
        title: `Sort or filter by ${col.label.toLowerCase()}`,
        'aria-expanded': openKey === col.key,
      },
      col.label,
      sorted ? h('span', { 'aria-hidden': 'true', className: 'brf-index-arrow' }, sort.dir === 'asc' ? '▲' : '▼') : null,
      filtered ? h('span', { className: 'brf-index-count' }, F.filterCount(col, filters)) : null,
      h('span', { 'aria-hidden': 'true', className: 'brf-index-caret' }, '▾')
    ),
    h(
      ColumnPopover,
      { colKey: col.key, label: col.label, openKey, onOpenKey, anchorRef },
      h(PopoverBody, { col, sort, onSort, filters, options, handlers })
    )
  );
}

/* ---------------------------------------------------- the column picker --- */

/**
 * "+ Columns" — a checklist popover in the SAME fixed-position language as the
 * per-column popover above (see the ADDABLE_KEYS note in ./deal-filters.js for
 * why this is new work rather than a port: precedent-machine has no column
 * add/remove affordance at all).
 *
 * The button carries the count of what is showing rather than an explainer:
 * the UI copy rule forbids a sentence telling a reader what "+ Columns" does.
 */
function ColumnPicker({ visible, onToggle, onShowAll, onReset, openKey, onOpenKey }) {
  const anchorRef = useRef(null);
  const shown = new Set(visible);
  return h(
    'div',
    { className: 'brf-colpick' },
    h(
      'button',
      {
        ref: anchorRef,
        type: 'button',
        className: openKey === '__cols__' ? 'brf-colpick-btn is-on' : 'brf-colpick-btn',
        onClick: () => onOpenKey(openKey === '__cols__' ? null : '__cols__'),
        'aria-expanded': openKey === '__cols__',
        'data-testid': 'deal-index-column-picker',
      },
      '+ Columns',
      h('span', { className: 'brf-index-count' }, `${visible.length}/${F.COLUMNS.length}`)
    ),
    h(
      ColumnPopover,
      { colKey: '__cols__', label: 'Columns', openKey, onOpenKey, anchorRef },
      h(
        'div',
        { className: 'brf-colpop-body' },
        h(
          'div',
          { className: 'brf-colpop-actions' },
          h('button', { type: 'button', onClick: onShowAll }, 'Select all'),
          h('button', { type: 'button', onClick: onReset }, 'Reset')
        ),
        h(
          'div',
          { className: 'brf-colpop-scroll' },
          F.COLUMNS.map((col) =>
            h(
              'label',
              { className: 'brf-colpop-item', key: col.key },
              h('input', {
                type: 'checkbox',
                checked: shown.has(col.key),
                // The parties column is the row's only route to the deal page.
                disabled: col.key === 'target',
                onChange: () => onToggle(col.key),
                'data-testid': `column-toggle-${col.key}`,
              }),
              h('span', null, col.label)
            )
          )
        )
      )
    )
  );
}

/* --------------------------------------------------------------- the row -- */

function cellFor(col, deal) {
  if (col.key === 'target') {
    // The parties cell is also the way in: a summary with no header names is
    // still a real, openable deal row and says so rather than showing an id.
    return h(
      'a',
      { className: 'brf-index-link', href: `/storylines/deals/${deal.deal_id}` },
      deal.target || (deal.acquirer ? F.EM_DASH : 'Parties not recorded on this summary')
    );
  }
  if (col.kind === 'value') return h(PerShare, { number: deal.headline_per_share });
  if (col.kind === 'date') return announcedLabel(deal.announce_date) || h(Dash, null);
  if (col.kind === 'multi') {
    const vals = col.get(deal) || [];
    return vals.length ? vals.join('; ') : h(Dash, null);
  }
  return col.get(deal) || h(Dash, null);
}

function DealRow({ deal, columns }) {
  return h(
    'tr',
    { className: 'brf-index-row', 'data-testid': 'deal-index-row' },
    columns.map((col) =>
      h(
        'td',
        {
          key: col.key,
          className: `brf-col-${col.key}${col.kind === 'date' ? ' brf-index-date' : ''}${
            col.kind === 'value' ? ' brf-index-value' : ''
          }`,
        },
        cellFor(col, deal)
      )
    )
  );
}

/* ------------------------------------------------------------ chip row ---- */

function FilterChips({ filters, queryText, onRemove, onClearAll }) {
  const chips = F.buildChips(filters, queryText);
  if (!chips.length) return null;
  return h(
    'div',
    { className: 'brf-index-chips', 'data-testid': 'deal-index-chips' },
    chips.map((chip) =>
      h(
        'button',
        {
          key: chip.id,
          type: 'button',
          className: 'brf-index-chip',
          onClick: () => onRemove(chip),
          title: 'Remove this filter',
        },
        chip.label,
        h('span', { 'aria-hidden': 'true', className: 'brf-index-chip-x' }, '×')
      )
    ),
    h('button', { type: 'button', className: 'brf-index-clearall', onClick: onClearAll }, 'Clear all')
  );
}

/* ---------------------------------------------------------------- index --- */

/**
 * The fields an index row renders, and nothing else. shapeDealSummary() also
 * carries per-deal `counts` (an actions_by_type map, 84 registry keys wide) and
 * the comparability flags; serialising those into the page's props would put
 * the whole vocabulary into __NEXT_DATA__ for a table that never shows them.
 * Narrowed on the server, where the summary is already in hand.
 *
 * The five extra fields are the ones loadLibraryPage({include_columns: true})
 * merges on; a deal read without them degrades to nulls and empty arrays, which
 * render as em dashes and offer no filter options — never a fabricated value.
 */
function indexRow(deal) {
  return {
    deal_id: deal.deal_id,
    target: deal.target ?? null,
    acquirer: deal.acquirer ?? null,
    sector: deal.sector ?? null,
    announce_date: deal.announce_date ?? null,
    headline_per_share: deal.headline_per_share || null,
    consideration: deal.consideration ?? null,
    target_advisors: deal.target_advisors || [],
    target_counsel: deal.target_counsel || [],
    acquirer_advisors: deal.acquirer_advisors || [],
    acquirer_counsel: deal.acquirer_counsel || [],
  };
}

/**
 * @param {{deals: object[], unavailable?: boolean}} props `deals` are
 *   indexRow()/shapeDealSummary() rows; `unavailable` renders the one quiet
 *   line the page shows instead of the index when the library read failed — the
 *   phrasebook above it must never break because of this section.
 *   `initialColumns` is the column set before the URL is read (the picker and
 *   `idx_cols` take over on hydration); it exists so a caller — and the proof
 *   suite — can start the table somewhere other than the default six without
 *   reaching into module state.
 */
function DealIndex({ deals, unavailable = false, initialColumns = F.DEFAULT_VISIBLE_KEYS }) {
  const rows = useMemo(() => deals || [], [deals]);

  const [ready, setReady] = useState(false);
  const [queryText, setQueryText] = useState('');
  const [filters, setFilters] = useState(F.makeDefaultFilters);
  const [sort, setSort] = useState(F.DEFAULT_SORT);
  const [openKey, setOpenKey] = useState(null);
  const [visible, setVisible] = useState(() => F.normalizeVisible(initialColumns));

  // Hydrate from the URL once. Deliberately AFTER first paint so the server's
  // markup and the client's first render agree — the filtered view then applies
  // in the same tick the effect runs.
  useEffect(() => {
    const q = readSearchParams();
    setQueryText(F.queryTextFromParams(q));
    setFilters(F.queryParamsToFilters(q));
    setSort(F.parseSortParam(q));
    setVisible(F.visibleFromParams(q));
    setReady(true);
  }, []);

  // One-way sync back to the URL after hydration (state -> URL only, so we
  // never fight the hydrate effect above). Column visibility joins the same
  // `idx_`-namespaced state as `idx_cols`, so a chosen column set is shareable
  // exactly as a filter or a sort is.
  useEffect(() => {
    if (!ready) return;
    writeSearchParams({
      ...F.filtersToQueryParams(filters, sort, queryText),
      ...F.visibleToQueryParams(visible),
    });
  }, [filters, sort, queryText, visible, ready]);

  const options = useMemo(() => F.facetOptions(rows, filters, queryText), [rows, filters, queryText]);
  const columns = useMemo(() => F.visibleColumns(visible), [visible]);
  const shown = useMemo(
    () => F.sortRows(F.applyFilters(rows, filters, queryText), sort),
    [rows, filters, queryText, sort]
  );

  const handlers = {
    onToggleValue: (colKey, value) =>
      setFilters((prev) => {
        const next = new Set(prev[colKey]);
        if (next.has(value)) next.delete(value);
        else next.add(value);
        return { ...prev, [colKey]: next };
      }),
    onSelectAll: (colKey, all) => setFilters((prev) => ({ ...prev, [colKey]: new Set(all) })),
    onClearColumn: (colKey) => setFilters((prev) => ({ ...prev, [colKey]: new Set() })),
    onSetRange: (colKey, which, value) =>
      setFilters((prev) => ({ ...prev, [colKey]: { ...prev[colKey], [which]: value } })),
  };
  const onSort = (key, dir) => {
    setSort({ key, dir });
    setOpenKey(null);
  };
  const clearAll = () => {
    setQueryText('');
    setFilters(F.makeDefaultFilters());
  };
  const removeChip = (chip) => {
    if (chip.id === 'q') return setQueryText('');
    if (chip.bound) return handlers.onSetRange(chip.colKey, chip.bound, null);
    if (chip.colKey) return handlers.onToggleValue(chip.colKey, chip.value);
    return undefined;
  };

  const head = h(
    'div',
    { className: 'brf-section-head' },
    h('p', { className: 'brf-section-title' }, 'Deals'),
    rows.length
      ? h(
          'p',
          { className: 'brf-label brf-label-9', style: { marginLeft: 'auto' } },
          shown.length === rows.length ? `${rows.length} indexed` : `${shown.length} of ${rows.length} indexed`
        )
      : null
  );

  if (unavailable || !rows.length) {
    return h(
      'section',
      { className: 'brf-index', id: 'deals', 'data-testid': 'deal-index' },
      head,
      h(
        'p',
        { className: 'brf-index-note' },
        unavailable
          ? 'The deal index could not be read for this request, so it is not being shown rather than shown stale.'
          : 'No deals are published at this release.'
      )
    );
  }

  return h(
    'section',
    { className: 'brf-index', id: 'deals', 'data-testid': 'deal-index' },
    head,
    h(
      'div',
      { className: 'brf-index-search' },
      h('input', {
        type: 'search',
        value: queryText,
        onChange: (e) => setQueryText(e.target.value),
        placeholder: 'Filter by party or firm name…',
        'aria-label': 'Filter the deal index by party or firm name',
        'data-testid': 'deal-index-search',
      }),
      // UI copy rule (CLAUDE.md, binding): the hint that used to sit here —
      // "every column heading sorts and filters" — explained an obvious
      // control. The caret on each heading says it. Replaced by a control that
      // does something.
      h(ColumnPicker, {
        visible,
        openKey,
        onOpenKey: setOpenKey,
        onToggle: (key) => setVisible((prev) => F.toggleColumn(prev, key)),
        onShowAll: () => setVisible(F.COLUMNS.map((c) => c.key)),
        onReset: () => setVisible(F.DEFAULT_VISIBLE_KEYS),
      })
    ),
    h(FilterChips, { filters, queryText, onRemove: removeChip, onClearAll: clearAll }),
    h(
      'div',
      { className: 'brf-index-scroll' },
      h(
        'table',
        { className: 'brf-index-table' },
        h(
          'thead',
          null,
          h(
            'tr',
            null,
            columns.map((col) =>
              h(FilterableTh, { key: col.key, col, sort, filters, options: options[col.key], openKey, onOpenKey: setOpenKey, onSort, handlers })
            )
          )
        ),
        h(
          'tbody',
          null,
          shown.length
            ? shown.map((deal) => h(DealRow, { deal, columns, key: deal.deal_id }))
            : h(
                'tr',
                null,
                h('td', { colSpan: columns.length, className: 'brf-index-empty' }, 'No deals match these filters.')
              )
        )
      )
    )
  );
}

module.exports = { DealIndex, indexRow, announcedLabel, partiesLabel };
