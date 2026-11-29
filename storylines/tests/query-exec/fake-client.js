// WP-V5-015 test harness — an in-memory PostgREST emulator implementing the
// SupabaseRest read interface (selectAll / count / selectPage).
//
// The point is that the executors' COMPOSED QUERIES are exercised, not
// bypassed: filters, `in.()` lists, `!inner` embeds, embed-scoped filters,
// `or=(…plfts…)`, order and limit all evaluate here exactly as PostgREST would
// evaluate them, so a mis-composed query fails a unit test instead of failing
// in production.

'use strict';

// Embed name -> {table, column, target, kind}. `column`/`target` describe the
// FK: rows of `table` join to the parent on table.column = parent.target
// (to-many) or parent.column = table.target (to-one).
const RELATIONSHIPS = {
  'actions:positions': { table: 'positions', kind: 'many', fk: 'action_id', pk: 'id' },
  'actions:postures': { table: 'postures', kind: 'many', fk: 'action_id', pk: 'id' },
  'actions:action_participants': { table: 'action_participants', kind: 'many', fk: 'action_id', pk: 'id' },
  'positions:actions': { table: 'actions', kind: 'one', fk: 'action_id', pk: 'id' },
  'postures:actions': { table: 'actions', kind: 'one', fk: 'action_id', pk: 'id' },
  'track_phases:tracks': { table: 'tracks', kind: 'one', fk: 'track_id', pk: 'id' },
  'track_phases:actions!track_phases_start_action_id_fkey': { table: 'actions', kind: 'one', fk: 'start_action_id', pk: 'id' },
  'track_phases:actions!track_phases_end_action_id_fkey': { table: 'actions', kind: 'one', fk: 'end_action_id', pk: 'id' },
  'deal_phases:actions!deal_phases_start_action_id_fkey': { table: 'actions', kind: 'one', fk: 'start_action_id', pk: 'id' },
  'action_links:actions!action_links_from_action_id_fkey': { table: 'actions', kind: 'one', fk: 'from_action_id', pk: 'id' },
};

function dec(v) {
  return decodeURIComponent(v);
}

/** Split `a=b&c=d` respecting parentheses (or=(…,…) contains commas, not &). */
function splitParams(query) {
  return query ? query.split('&').filter(Boolean) : [];
}

function parseInList(raw) {
  // in.("a","b")
  const inner = raw.slice(4, -1);
  if (!inner) return [];
  const out = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === '"' && inner[i - 1] !== '\\') { inQuote = !inQuote; continue; }
    if (ch === ',' && !inQuote) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur !== '') out.push(cur);
  return out.map((v) => dec(v).replace(/\\"/g, '"'));
}

function tokenize(text) {
  return String(text)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1);
}

/** Evaluate one `col=op.value` filter against a row. */
function matchFilter(row, col, raw) {
  const value = row === null || row === undefined ? undefined : getColumn(row, col);
  if (raw.startsWith('in.(')) {
    const list = parseInList(raw);
    return list.some((v) => String(value) === String(v));
  }
  // `plfts(english).query` — the text-search config rides on the op token.
  const cfg = /^(plfts|fts|phfts)\(([a-z]+)\)\./.exec(raw);
  const dot = cfg ? cfg[0].length - 1 : raw.indexOf('.');
  const op = cfg ? cfg[1] : raw.slice(0, dot);
  const arg = raw.slice(dot + 1);
  switch (op) {
    case 'eq': return String(value) === dec(arg);
    case 'neq': return String(value) !== dec(arg);
    case 'gte': return value !== null && value !== undefined && cmp(value, dec(arg)) >= 0;
    case 'lte': return value !== null && value !== undefined && cmp(value, dec(arg)) <= 0;
    case 'is': return dec(arg) === 'null' ? value === null || value === undefined : Boolean(value) === (dec(arg) === 'true');
    case 'not': {
      const innerRaw = raw.slice(4);
      return !matchFilter(row, col, innerRaw);
    }
    case 'ilike': {
      const pattern = dec(arg).replace(/\*/g, '');
      return String(value ?? '').toLowerCase().includes(pattern.toLowerCase());
    }
    case 'cs': {
      const want = dec(arg).replace(/[{}]/g, '');
      return Array.isArray(value) && value.includes(want);
    }
    case 'plfts':
    case 'fts': {
      const needle = tokenize(dec(arg.replace(/^\(english\)\./, '')));
      const hay = new Set(tokenize(sourceTextFor(row, col, value)));
      return needle.length > 0 && needle.every((t) => hay.has(t));
    }
    default:
      throw new Error(`fake-client: unsupported op "${op}" in "${col}=${raw}"`);
  }
}

/** span_tsv is generated from span_text; the emulator resolves it here. */
function sourceTextFor(row, col, value) {
  if (col === 'span_tsv') return row.span_text ?? '';
  return value ?? '';
}

function cmp(a, b) {
  const na = Number(a);
  const nb = Number(b);
  if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}

function getColumn(row, col) {
  if (col.includes('->>')) {
    const [base, key] = col.split('->>');
    const obj = row[base] || {};
    return obj[key];
  }
  return row[col];
}

/** Parse `select=` into local columns + embeds. */
function parseSelect(raw) {
  const cols = [];
  const embeds = [];
  let depth = 0;
  let cur = '';
  for (const ch of raw) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) { cols.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur) cols.push(cur);
  const local = [];
  for (const c of cols) {
    const m = /^([a-z_]+):([^(]+)\(([^)]*)\)$/.exec(c);
    if (m) {
      const [, alias, spec, sub] = m;
      const inner = spec.endsWith('!inner');
      const relSpec = inner ? spec.slice(0, -'!inner'.length) : spec;
      embeds.push({ alias, relSpec, inner, cols: sub.split(',').filter(Boolean) });
    } else {
      local.push(c);
    }
  }
  return { local, embeds };
}

class FakeRest {
  /** @param {Record<string, Array<object>>} tables */
  constructor(tables) {
    this.tables = tables;
    this.calls = [];
  }

  _run(table, query) {
    this.calls.push({ table, query });
    const params = splitParams(query);
    let selectRaw = '*';
    const filters = [];
    const embedFilters = [];
    const orFilters = [];
    let order = null;
    let limit = null;
    for (const p of params) {
      const eq = p.indexOf('=');
      const key = p.slice(0, eq);
      const val = p.slice(eq + 1);
      if (key === 'select') { selectRaw = val; continue; }
      if (key === 'order') { order = val; continue; }
      if (key === 'limit') { limit = Number(val); continue; }
      if (key === 'or') { orFilters.push(val.slice(1, -1)); continue; }
      if (key.includes('.') && !key.includes('->>')) {
        const [alias, ...rest] = key.split('.');
        embedFilters.push({ alias, col: rest.join('.'), raw: val });
        continue;
      }
      filters.push({ col: key, raw: val });
    }

    const { local, embeds } = parseSelect(selectRaw);
    const base = this.tables[table] || [];
    let rows = base.filter((row) => filters.every((f) => matchFilter(row, f.col, f.raw)));

    // or=(a.op.v,b.op.v)
    for (const clause of orFilters) {
      const parts = splitOr(clause);
      rows = rows.filter((row) =>
        parts.some((part) => {
          const i = part.indexOf('.');
          return matchFilter(row, part.slice(0, i), part.slice(i + 1));
        })
      );
    }

    // embeds
    const shaped = [];
    for (const row of rows) {
      const out = {};
      if (local.length === 1 && local[0] === '*') Object.assign(out, row);
      else for (const c of local) out[c] = getColumn(row, c);
      let keep = true;
      for (const e of embeds) {
        const rel = RELATIONSHIPS[`${table}:${e.relSpec}`];
        if (!rel) throw new Error(`fake-client: unknown relationship ${table}:${e.relSpec}`);
        const target = this.tables[rel.table] || [];
        let related;
        if (rel.kind === 'many') {
          related = target.filter((t) => String(t[rel.fk]) === String(row[rel.pk]));
        } else {
          related = target.filter((t) => String(t[rel.pk]) === String(row[rel.fk]));
        }
        const mine = embedFilters.filter((f) => f.alias === e.alias);
        if (mine.length) related = related.filter((t) => mine.every((f) => matchFilter(t, f.col, f.raw)));
        if (e.inner && !related.length) { keep = false; break; }
        const project = (t) => {
          if (e.cols.length === 1 && e.cols[0] === '*') return { ...t };
          const o = {};
          for (const c of e.cols) o[c] = getColumn(t, c);
          return o;
        };
        out[e.alias] = rel.kind === 'many' ? related.map(project) : related.length ? project(related[0]) : null;
      }
      if (keep) shaped.push(out);
    }

    if (order) {
      const [col, dir] = order.split('.');
      shaped.sort((a, b) => (dir === 'desc' ? cmp(b[col], a[col]) : cmp(a[col], b[col])));
    }
    const total = shaped.length;
    return { rows: limit ? shaped.slice(0, limit) : shaped, total };
  }

  async selectAll(table, query) {
    return this._run(table, query).rows;
  }

  async count(table, query) {
    return this._run(table, query).total;
  }

  async selectPage(table, query, { from = 0, to = 999 } = {}) {
    const { rows, total } = this._run(table, query);
    return { rows: rows.slice(from, to + 1), total };
  }
}

function splitOr(clause) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of clause) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

module.exports = { FakeRest, RELATIONSHIPS, parseSelect, matchFilter, parseInList };
