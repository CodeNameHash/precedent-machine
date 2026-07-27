// The deal index's filter/sort engine — pure, no React, no DOM.
//
// PROVENANCE: ported from precedent-machine's components/DealsTable.js (the
// Excel/Airtable-style per-column header controls, the value/date range
// semantics, the chip row and the shareable-URL serialization). Ben,
// 2026-07-27, verbatim: "why is the filtering so limited. Why can't we filter
// by all the columns available in the table. Btw do the column filters match
// those in the precedent machine project and can we add the same extra columns
// too?"
//
// WHAT CHANGED IN THE PORT, and why:
//
//  1. PM hardcodes `filters.value` / `filters.date` around its two special
//     columns and keys everything else off a SELECTABLE_KEYS list. Here the
//     whole engine is column-driven: `filters[col.key]` is a Set for
//     text/multi, `{min,max}` for a value column, `{from,to}` for a date
//     column. Same semantics, one table to change when a column is added.
//
//  2. The URL keys are PREFIXED (`idx_`). PM's table owns its whole page's
//     query string; ours is a section of the phrasebook, whose OWN params
//     (?nl=, ?q=, ?concept=, ?type=, ?attr=) are read server-side in
//     getServerSideProps. An unprefixed `q`/`sort` would collide with the
//     IR-in-URL param outright. The per-value encodeURIComponent is kept
//     exactly as PM has it — "Paul, Weiss, Rifkind, Wharton & Garrison LLP" is
//     a real value in this corpus and its commas must survive the round trip.
//
// FILTER SEMANTICS, unchanged from PM: within a column selected values OR
// together; across columns they AND; the free-text box ANDs with everything;
// a date `to` bound is inclusive to the end of that day; nulls sort last
// regardless of direction.

'use strict';

const EM_DASH = '—';

/** URL namespace — see note 2 above. */
const PARAM_PREFIX = 'idx_';

/* ---------------------------------------------------- value shorthand ---- */

/**
 * Accepts "5B" / "500M" / "250k" / "63.15" shorthand — mirrors formatValueShort
 * so what a user types round-trips with what the column displays. Ported
 * verbatim from PM; the B/M/K multipliers are retained even though our column
 * is a PER-SHARE price (tens of dollars, not billions), because the parse must
 * not silently reinterpret a value a reader typed out of habit.
 */
function parseValueShorthand(str) {
  if (str == null) return null;
  const s = String(str).trim().toLowerCase().replace(/[$,\s]/g, '');
  if (!s) return null;
  const m = s.match(/^(-?\d+(?:\.\d+)?)([bmk])?$/);
  if (!m) {
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  const mult = m[2] === 'b' ? 1e9 : m[2] === 'm' ? 1e6 : m[2] === 'k' ? 1e3 : 1;
  return n * mult;
}

function formatValueShort(n) {
  if (n == null || !Number.isFinite(n)) return '';
  const abs = Math.abs(n);
  const trim = (x) => {
    const s = x.toFixed(1);
    return s.endsWith('.0') ? s.slice(0, -2) : s;
  };
  if (abs >= 1e9) return `${trim(n / 1e9)}B`;
  if (abs >= 1e6) return `${trim(n / 1e6)}M`;
  if (abs >= 1e3) return `${trim(n / 1e3)}K`;
  return String(n);
}

/* ------------------------------------------------------------- columns --- */

/**
 * Single source of truth for header rendering, distinct-value computation,
 * filtering and sorting.
 *
 * PM's "Value" column is aggregate deal value. The v5 ledger deliberately does
 * NOT carry one (merger-brief-adapter records the null reason in as many
 * words: "the v5 ledger records per-share consideration packages, not an
 * enterprise value"), so ours is the headline per-share figure and is labelled
 * as such rather than borrowing PM's caption for a different number.
 *
 * PM's "Buyer Firm"/"Buyer Lawyers" name a firm against a NAMED buyer. v5
 * records advisor engagement per SIDE (action_participants.side), not per named
 * bidder, so the buy-side columns are captioned "Acquirer-side": attributing
 * counsel to a named bidder here would be an inference, not a reading.
 */
const COLUMNS = [
  { key: 'announced', label: 'Announced', kind: 'date', get: (r) => r.announce_date || null },
  { key: 'target', label: 'Target', kind: 'text', get: (r) => r.target || null },
  { key: 'acquirer', label: 'Acquirer', kind: 'text', get: (r) => r.acquirer || null },
  { key: 'sector', label: 'Sector', kind: 'text', get: (r) => r.sector || null },
  {
    key: 'perShare',
    label: 'Per share',
    kind: 'value',
    get: (r) => {
      const n = r.headline_per_share;
      return n && typeof n === 'object' && typeof n.value === 'number' ? n.value : null;
    },
  },
  { key: 'consideration', label: 'Consideration', kind: 'text', get: (r) => r.consideration || null },
  { key: 'targetAdvisors', label: 'Target advisors', kind: 'multi', get: (r) => r.target_advisors || [] },
  { key: 'targetCounsel', label: 'Target counsel', kind: 'multi', get: (r) => r.target_counsel || [] },
  { key: 'acquirerAdvisors', label: 'Acquirer-side advisors', kind: 'multi', get: (r) => r.acquirer_advisors || [] },
  { key: 'acquirerCounsel', label: 'Acquirer-side counsel', kind: 'multi', get: (r) => r.acquirer_counsel || [] },
];

const COLUMN_BY_KEY = new Map(COLUMNS.map((c) => [c.key, c]));
const SELECTABLE_KEYS = COLUMNS.filter((c) => c.kind === 'text' || c.kind === 'multi').map((c) => c.key);
const VALUE_KEYS = COLUMNS.filter((c) => c.kind === 'value').map((c) => c.key);
const DATE_KEYS = COLUMNS.filter((c) => c.kind === 'date').map((c) => c.key);

/** The fields the free-text box reads: parties and firms, as PM does. */
const SEARCH_KEYS = ['target', 'acquirer', 'targetAdvisors', 'targetCounsel', 'acquirerAdvisors', 'acquirerCounsel'];

const DEFAULT_SORT = { key: 'announced', dir: 'desc' };

/* ------------------------------------------------- column visibility ------ */
//
// Ben, 2026-07-27, verbatim: "In the index page - you should be able to add
// columns like in precedent machine".
//
// PROVENANCE, stated plainly because it matters: precedent-machine has NO
// column add/remove affordance. Its components/DealsTable.js renders a fixed
// `COLUMNS` array of ten, every one of them always visible; what its header
// controls offer is sort + a multi-select value filter per column, which this
// table already ported. So there was nothing to copy, and the picker below is
// NEW — built in PM's visual language (the same fixed-position checklist
// popover its ColumnPopover/ChecklistControl pair uses, with PM's own "Select
// all"/"Clear" pair) rather than in a language of its own.
//
// The default-visible set is the ten columns MINUS the four advisor/counsel
// columns: those four are the widest, the sparsest, and the first two things
// the section-10 media queries already drop on a narrow screen, so they are
// the natural things to make addable rather than always-on.
const ADDABLE_KEYS = ['targetAdvisors', 'targetCounsel', 'acquirerAdvisors', 'acquirerCounsel'];
const DEFAULT_VISIBLE_KEYS = COLUMNS.map((c) => c.key).filter((k) => !ADDABLE_KEYS.includes(k));

/** Always in COLUMNS order, never in click order — a table must not reshuffle. */
function normalizeVisible(keys) {
  const wanted = new Set(keys || []);
  return COLUMNS.map((c) => c.key).filter((k) => wanted.has(k));
}

function isDefaultVisible(keys) {
  const a = normalizeVisible(keys);
  return a.length === DEFAULT_VISIBLE_KEYS.length && a.every((k, i) => k === DEFAULT_VISIBLE_KEYS[i]);
}

/** The column objects to render, in table order. */
function visibleColumns(keys) {
  return normalizeVisible(keys).map((k) => COLUMN_BY_KEY.get(k));
}

/**
 * Add or remove one column. The parties column is the row's only link to the
 * deal page, so it is not removable — hiding it would leave a table of
 * unreachable rows. Removing the last column is likewise refused: an empty
 * table is a bug, not a view.
 */
function toggleColumn(keys, key) {
  if (!COLUMN_BY_KEY.has(key) || key === 'target') return normalizeVisible(keys);
  const set = new Set(normalizeVisible(keys));
  if (set.has(key)) {
    if (set.size <= 1) return normalizeVisible(keys);
    set.delete(key);
  } else {
    set.add(key);
  }
  return normalizeVisible([...set]);
}

/**
 * `idx_cols=announced,target,…` -> the visible key list. An absent, empty or
 * wholly unrecognised param falls back to the default set: a hand-edited URL
 * degrades to the normal table, never to a blank one.
 */
function visibleFromParams(q) {
  const s = one(q, 'cols');
  if (!s) return [...DEFAULT_VISIBLE_KEYS];
  const keys = normalizeVisible(s.split(',').filter(Boolean));
  return keys.length ? keys : [...DEFAULT_VISIBLE_KEYS];
}

/** Omitted entirely when the selection is the default — see filtersToQueryParams. */
function visibleToQueryParams(keys) {
  if (isDefaultVisible(keys)) return {};
  return { [`${PARAM_PREFIX}cols`]: normalizeVisible(keys).join(',') };
}

/** Every value a row contributes to a selectable column (0, 1 or many). */
function getValues(col, row) {
  if (col.kind === 'multi') return (col.get(row) || []).filter(Boolean);
  if (col.kind === 'text') {
    const v = col.get(row);
    return v ? [v] : [];
  }
  return [];
}

/* -------------------------------------------------------- filter state --- */

function makeDefaultFilters() {
  const f = {};
  for (const key of SELECTABLE_KEYS) f[key] = new Set();
  for (const key of VALUE_KEYS) f[key] = { min: null, max: null };
  for (const key of DATE_KEYS) f[key] = { from: null, to: null };
  return f;
}

function colHasActiveFilter(col, filters) {
  const f = filters[col.key];
  if (!f) return false;
  if (col.kind === 'value') return f.min != null || f.max != null;
  if (col.kind === 'date') return Boolean(f.from || f.to);
  return f.size > 0;
}

function filterCount(col, filters) {
  const f = filters[col.key];
  if (!f) return 0;
  if (col.kind === 'value') return (f.min != null ? 1 : 0) + (f.max != null ? 1 : 0);
  if (col.kind === 'date') return (f.from ? 1 : 0) + (f.to ? 1 : 0);
  return f.size;
}

function hasAnyActiveFilter(filters, queryText) {
  if (queryText && queryText.trim()) return true;
  return COLUMNS.some((col) => colHasActiveFilter(col, filters));
}

/* -------------------------------------------- the pure filter/sort engine - */

/** Every searchable string on a row, flattened. */
function searchHaystack(row) {
  const out = [];
  for (const key of SEARCH_KEYS) {
    const col = COLUMN_BY_KEY.get(key);
    for (const v of getValues(col, row)) out.push(v);
  }
  return out;
}

function applyFilters(rows, filters, queryText) {
  const q = (queryText || '').trim().toLowerCase();
  return (rows || []).filter((r) => {
    if (q && !searchHaystack(r).some((s) => s && String(s).toLowerCase().includes(q))) return false;

    for (const col of COLUMNS) {
      const f = filters[col.key];
      if (!f) continue;

      if (col.kind === 'text' || col.kind === 'multi') {
        if (!f.size) continue;
        const vals = getValues(col, r);
        if (!vals.some((v) => f.has(v))) return false;
        continue;
      }

      if (col.kind === 'value') {
        if (f.min == null && f.max == null) continue;
        const n = col.get(r);
        // A row with no figure cannot satisfy a bound — PM's rule, kept: an
        // absent number is absent, never treated as zero.
        if (!Number.isFinite(n)) return false;
        if (f.min != null && n < f.min) return false;
        if (f.max != null && n > f.max) return false;
        continue;
      }

      if (col.kind === 'date') {
        if (!f.from && !f.to) continue;
        const d = col.get(r);
        if (!d) return false;
        const t = new Date(d).getTime();
        if (!Number.isFinite(t)) return false;
        if (f.from && t < new Date(f.from).getTime()) return false;
        if (f.to) {
          // Inclusive end of day, as PM does — "to 31 Dec" must include the 31st.
          const end = new Date(f.to);
          end.setHours(23, 59, 59, 999);
          if (t > end.getTime()) return false;
        }
      }
    }
    return true;
  });
}

function sortRows(rows, sort) {
  const col = COLUMN_BY_KEY.get(sort && sort.key);
  if (!col) return rows;
  const dir = sort.dir === 'asc' ? 1 : -1;
  const val = (r) => {
    if (col.kind === 'value') {
      const n = col.get(r);
      return Number.isFinite(n) ? n : null;
    }
    if (col.kind === 'date') {
      const d = col.get(r);
      const t = d ? new Date(d).getTime() : NaN;
      return Number.isFinite(t) ? t : null;
    }
    if (col.kind === 'multi') {
      const vals = col.get(r) || [];
      return vals.length ? vals.join('; ') : null;
    }
    return col.get(r) || null;
  };
  return [...rows].sort((a, b) => {
    const va = val(a);
    const vb = val(b);
    if (va === null && vb === null) return 0;
    if (va === null) return 1; // nulls last regardless of direction (PM)
    if (vb === null) return -1;
    if (typeof va === 'string') return va.localeCompare(vb) * dir;
    return (va - vb) * dir;
  });
}

function sortOptionsFor(kind) {
  if (kind === 'date') return [{ dir: 'desc', label: 'Newest first' }, { dir: 'asc', label: 'Oldest first' }];
  if (kind === 'value') return [{ dir: 'desc', label: 'High to low' }, { dir: 'asc', label: 'Low to high' }];
  return [{ dir: 'asc', label: 'A → Z' }, { dir: 'desc', label: 'Z → A' }];
}

/**
 * Excel-style faceting, ported from PM: a column's checklist lists only values
 * present in the rows that survive every OTHER column's filters, so multi-select
 * within a column stays possible. Already-selected values stay listed even at
 * zero results so they can be un-picked.
 */
function facetOptions(rows, filters, queryText) {
  const out = {};
  for (const col of COLUMNS) {
    if (col.kind !== 'text' && col.kind !== 'multi') continue;
    const others = { ...filters, [col.key]: new Set() };
    const base = applyFilters(rows, others, queryText);
    const set = new Set();
    for (const r of base) for (const v of getValues(col, r)) set.add(v);
    for (const v of filters[col.key] || []) set.add(v);
    out[col.key] = [...set].sort((a, b) => a.localeCompare(b));
  }
  return out;
}

/* --------------------------------------------------- URL (de)serialization */

function filtersToQueryParams(filters, sort, queryText, defaultSort = DEFAULT_SORT) {
  const params = {};
  if (queryText && queryText.trim()) params[`${PARAM_PREFIX}q`] = queryText;
  for (const key of SELECTABLE_KEYS) {
    const set = filters[key];
    // PM's one manual encodeURIComponent pass, kept: commas embedded in firm
    // names ("Paul, Weiss, …") are what the comma separator would otherwise eat.
    if (set && set.size) params[PARAM_PREFIX + key] = [...set].map(encodeURIComponent).join(',');
  }
  for (const key of VALUE_KEYS) {
    const r = filters[key] || {};
    if (r.min != null) params[`${PARAM_PREFIX}${key}Min`] = String(r.min);
    if (r.max != null) params[`${PARAM_PREFIX}${key}Max`] = String(r.max);
  }
  for (const key of DATE_KEYS) {
    const r = filters[key] || {};
    if (r.from) params[`${PARAM_PREFIX}${key}From`] = r.from;
    if (r.to) params[`${PARAM_PREFIX}${key}To`] = r.to;
  }
  // Omit the sort param entirely when it is the default — an unfiltered,
  // default-sorted page never grows a query string.
  if (sort && sort.key && !(sort.key === defaultSort.key && sort.dir === defaultSort.dir)) {
    params[`${PARAM_PREFIX}sort`] = `${sort.key}:${sort.dir}`;
  }
  return params;
}

function one(q, key) {
  const raw = q ? q[PARAM_PREFIX + key] : undefined;
  const s = Array.isArray(raw) ? raw[0] : raw;
  return typeof s === 'string' && s ? s : null;
}

function queryParamsToFilters(q) {
  const filters = makeDefaultFilters();
  for (const key of SELECTABLE_KEYS) {
    const s = one(q, key);
    if (!s) continue;
    filters[key] = new Set(
      s
        .split(',')
        .filter(Boolean)
        .map((tok) => {
          try {
            return decodeURIComponent(tok);
          } catch (_) {
            return tok;
          }
        })
    );
  }
  for (const key of VALUE_KEYS) {
    const min = Number(one(q, `${key}Min`));
    const max = Number(one(q, `${key}Max`));
    filters[key] = {
      min: one(q, `${key}Min`) !== null && Number.isFinite(min) ? min : null,
      max: one(q, `${key}Max`) !== null && Number.isFinite(max) ? max : null,
    };
  }
  for (const key of DATE_KEYS) {
    filters[key] = { from: one(q, `${key}From`), to: one(q, `${key}To`) };
  }
  return filters;
}

function queryTextFromParams(q) {
  return one(q, 'q') || '';
}

function parseSortParam(q, fallback = DEFAULT_SORT) {
  const s = one(q, 'sort');
  if (!s) return fallback;
  const [key, dir] = s.split(':');
  if (!COLUMN_BY_KEY.has(key)) return fallback;
  return { key, dir: dir === 'asc' ? 'asc' : 'desc' };
}

/* ------------------------------------------------------ the chip row ----- */

function buildChips(filters, queryText) {
  const chips = [];
  if (queryText && queryText.trim()) chips.push({ id: 'q', label: `Search: “${queryText.trim()}”` });
  for (const col of COLUMNS) {
    const f = filters[col.key];
    if (!f) continue;
    if (col.kind === 'text' || col.kind === 'multi') {
      for (const v of f) chips.push({ id: `${col.key}:${v}`, label: `${col.label}: ${v}`, colKey: col.key, value: v });
    } else if (col.kind === 'value') {
      if (f.min != null) chips.push({ id: `${col.key}Min`, label: `${col.label} ≥ $${formatValueShort(f.min)}`, colKey: col.key, bound: 'min' });
      if (f.max != null) chips.push({ id: `${col.key}Max`, label: `${col.label} ≤ $${formatValueShort(f.max)}`, colKey: col.key, bound: 'max' });
    } else if (col.kind === 'date') {
      if (f.from) chips.push({ id: `${col.key}From`, label: `${col.label} from ${f.from}`, colKey: col.key, bound: 'from' });
      if (f.to) chips.push({ id: `${col.key}To`, label: `${col.label} to ${f.to}`, colKey: col.key, bound: 'to' });
    }
  }
  return chips;
}

module.exports = {
  EM_DASH,
  PARAM_PREFIX,
  COLUMNS,
  COLUMN_BY_KEY,
  SELECTABLE_KEYS,
  VALUE_KEYS,
  DATE_KEYS,
  SEARCH_KEYS,
  DEFAULT_SORT,
  ADDABLE_KEYS,
  DEFAULT_VISIBLE_KEYS,
  normalizeVisible,
  isDefaultVisible,
  visibleColumns,
  toggleColumn,
  visibleFromParams,
  visibleToQueryParams,
  parseValueShorthand,
  formatValueShort,
  getValues,
  makeDefaultFilters,
  colHasActiveFilter,
  filterCount,
  hasAnyActiveFilter,
  applyFilters,
  sortRows,
  sortOptionsFor,
  facetOptions,
  filtersToQueryParams,
  queryParamsToFilters,
  queryTextFromParams,
  parseSortParam,
  buildChips,
};
