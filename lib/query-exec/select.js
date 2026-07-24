// WP-V5-015 (step 13) — shared selector runner: IR selector → typed rows.
//
// Used by PHRASEBOOK, FILTER_LIST and every SEQUENCE step. One selector = one
// PostgREST request (plus at most one request for a requires_prior thread
// graph). Rows come back shaped: typed record, citation quintuple, date
// interval — nothing unlabeled, nothing untyped, nothing dropped in silence.

'use strict';

const {
  compileSelector,
  citationRowFor,
  rowDateBounds,
  rowDealId,
  rowTrackId,
  rowActionId,
  SOURCES,
  encodeInList,
} = require('./rest');
const { citation, typedNumber } = require('./typed');
const { interval, notLaterThan } = require('./intervals');
const { applyWatermark } = require('./asof');
const { DIRECT_ONLY_LINK_TYPES } = require('../query-ir/validate');

// Bounded candidate fetch per selector (III.0: per-deal candidate sets are
// index-bounded; no unbounded scans at request time).
const DEFAULT_CANDIDATE_LIMIT = 500;

/* ------------------------------ row shaping ------------------------------- */

// Numeric columns that must travel typed (IV.5 rule 1). Everything else on a
// record is a registry key, a date, a boolean, an id, or a verbatim string.
const NUMERIC_COLUMNS = {
  actions: { confidence: () => 'confidence_score' },
  positions: { value_numeric: (row) => row.value_unit || 'unitless' },
  postures: {},
  track_phases: {},
  deal_phases: {},
};

/** Convert a raw row into a typed, inspectable record (IV.5 rule 3). */
function typeRecord(sourceKey, row) {
  const src = SOURCES[sourceKey];
  const numerics = NUMERIC_COLUMNS[sourceKey] || {};
  const out = {};
  for (const col of src.selectCols) {
    if (!(col in row)) continue;
    const v = row[col];
    if (col in numerics) {
      out[col] = v === null || v === undefined
        ? typedNumber(null, numerics[col](row), { table: src.table, id: String(row.id) }, { reason: 'not_stated' })
        : typedNumber(Number(v), numerics[col](row), { table: src.table, id: String(row.id) });
      continue;
    }
    out[col] = v;
  }
  return out;
}

/** The label a result row answers under (registry key, never prose). */
function rowLabel(sourceKey, row) {
  switch (sourceKey) {
    case 'actions': return { dimension: 'action_type', key: row.action_type };
    case 'positions': return { dimension: 'term_key', key: row.term_key };
    case 'postures': return { dimension: 'posture_type', key: row.posture_type };
    case 'track_phases':
    case 'deal_phases': return { dimension: 'phase', key: row.phase };
    default: return { dimension: null, key: null };
  }
}

/**
 * Shape one raw REST row.
 * @param {string} sourceKey
 * @param {object} row
 * @param {{anchor?: string, branch?: number}} [opts]
 */
function shapeRow(sourceKey, row, opts = {}) {
  const src = SOURCES[sourceKey];
  const { row: citeRow, borrowedFrom } = citationRowFor(sourceKey, row);
  const [lo, hi] = rowDateBounds(sourceKey, row, opts.anchor);
  const iv = interval(lo, hi);
  return {
    source: sourceKey,
    id: String(row.id),
    deal_id: rowDealId(sourceKey, row),
    track_id: rowTrackId(sourceKey, row),
    action_id: rowActionId(sourceKey, row) === null ? null : String(rowActionId(sourceKey, row)),
    label: rowLabel(sourceKey, row),
    branch: opts.branch ?? null,
    anchor: src.boundaryInterval ? opts.anchor || 'start' : null,
    date: {
      lo,
      hi,
      resolved: iv.resolved,
      fuzzy: iv.fuzzy,
      unresolved: iv.unresolved,
      kind: row.date_kind ?? null,
      certainty: row.certainty ?? null,
    },
    interval: iv,
    citation: citation(citeRow, { borrowedFrom }),
    record: typeRecord(sourceKey, row),
  };
}

/* ---------------------------- requires_prior ------------------------------ */

function closureFor(rp) {
  if (rp.closure) return rp.closure;
  // Pinned semantics (III.0/F10): triggered_by is the DIRECT link only, never
  // transitive thread closure.
  return DIRECT_ONLY_LINK_TYPES.includes(rp.link_type) ? 'direct' : 'thread';
}

/** Undirected connected components over a link set. */
function components(links) {
  const adj = new Map();
  const add = (a, b) => {
    if (!a || !b) return;
    if (!adj.has(a)) adj.set(a, new Set());
    adj.get(a).add(b);
  };
  for (const l of links) {
    add(String(l.from_action_id), String(l.to_action_id));
    add(String(l.to_action_id), String(l.from_action_id));
  }
  const comp = new Map();
  let next = 0;
  for (const node of adj.keys()) {
    if (comp.has(node)) continue;
    const id = next++;
    const stack = [node];
    while (stack.length) {
      const n = stack.pop();
      if (comp.has(n)) continue;
      comp.set(n, id);
      for (const m of adj.get(n) || []) if (!comp.has(m)) stack.push(m);
    }
  }
  return comp;
}

/**
 * Apply a selector-level `requires_prior` precondition.
 *
 * SPEC RESOLUTION (documented): schema.json defines the precondition as "the
 * matched row must belong to an action_links thread of link_type containing an
 * EARLIER row matching selector". "Earlier" is evaluated with the same
 * three-valued interval rule as SEQUENCE: provably-later ⇒ fail; provably-not-
 * later ⇒ pass; indeterminate ⇒ pass AND count as date_fuzzy (conservative-
 * inclusive with disclosure, mirroring POSSIBLE).
 */
async function applyRequiresPrior(client, sourceKey, rows, rp, ctx) {
  const kept = [];
  const excluded = [];
  let dateFuzzy = 0;
  if (!rows.length) return { rows: kept, excluded, date_fuzzy: 0 };

  const dealIds = [...new Set(rows.map((r) => r.deal_id).filter(Boolean))];
  const inner = await runSelector(client, rp.selector, {
    ...ctx,
    dealIds: dealIds.length ? dealIds : ctx.dealIds,
    path: `${ctx.path || ''}/requires_prior/selector`,
  });
  const innerByAction = new Map();
  for (const ir of inner.rows) {
    if (ir.action_id) innerByAction.set(ir.action_id, ir);
  }
  if (!innerByAction.size) {
    for (const r of rows) excluded.push({ id: r.id, deal_id: r.deal_id, reason: 'requires_prior_unmet' });
    return { rows: kept, excluded, date_fuzzy: 0 };
  }

  const closure = closureFor(rp);
  const candidateActionIds = [...new Set(rows.map((r) => r.action_id).filter(Boolean))];

  let reachable; // candidate action id -> Set(inner action ids in reach)
  if (closure === 'direct') {
    const links = candidateActionIds.length
      ? await client.selectAll(
          'action_links',
          `link_type=eq.${encodeURIComponent(rp.link_type)}&from_action_id=${encodeInList(candidateActionIds)}` +
            `&superseded_at=is.null&superseded_by_id=is.null&select=from_action_id,to_action_id`
        )
      : [];
    reachable = new Map();
    for (const l of links) {
      const from = String(l.from_action_id);
      if (!l.to_action_id) continue;
      if (!reachable.has(from)) reachable.set(from, new Set());
      reachable.get(from).add(String(l.to_action_id));
    }
  } else {
    // Thread closure: one request for the whole link graph of this type over
    // the deals in scope (bounded by the candidate deal set), then connected
    // components in memory. No transitive REST fan-out.
    const links = dealIds.length
      ? await client.selectAll(
          'action_links',
          `link_type=eq.${encodeURIComponent(rp.link_type)}&superseded_at=is.null&superseded_by_id=is.null` +
            `&from.deal_id=${encodeInList(dealIds)}` +
            `&select=from_action_id,to_action_id,from:actions!action_links_from_action_id_fkey!inner(deal_id)`
        )
      : [];
    const comp = components(links);
    const byComponent = new Map();
    for (const [node, cid] of comp) {
      if (!byComponent.has(cid)) byComponent.set(cid, new Set());
      byComponent.get(cid).add(node);
    }
    reachable = new Map();
    for (const aid of candidateActionIds) {
      const cid = comp.get(aid);
      reachable.set(aid, cid === undefined ? new Set() : byComponent.get(cid));
    }
  }

  for (const r of rows) {
    if (!r.action_id) {
      excluded.push({ id: r.id, deal_id: r.deal_id, reason: 'requires_prior_unevaluable' });
      continue;
    }
    const reach = reachable.get(r.action_id) || new Set();
    let verdict = false;
    let fuzzy = false;
    for (const other of reach) {
      if (other === r.action_id) continue;
      const priorRow = innerByAction.get(other);
      if (!priorRow) continue;
      const earlier = notLaterThan(priorRow.interval, r.interval);
      if (earlier === true) { verdict = true; fuzzy = false; break; }
      if (earlier === 'unknown') { verdict = true; fuzzy = true; }
    }
    if (verdict) {
      if (fuzzy) dateFuzzy += 1;
      kept.push({ ...r, requires_prior: { link_type: rp.link_type, closure, satisfied_by_fuzzy_date: fuzzy } });
    } else {
      excluded.push({ id: r.id, deal_id: r.deal_id, reason: 'requires_prior_unmet' });
    }
  }
  return { rows: kept, excluded, date_fuzzy: dateFuzzy };
}

/* ------------------------------ the runner -------------------------------- */

/**
 * Run one IR selector.
 * @param {object} client
 * @param {object} selector
 * @param {object} ctx {release, dealIds?, trackIds?, limit?, path?, anchor?, branch?}
 * @returns {Promise<{rows: Array, excluded: Array, chain_exceptions: string[],
 *   date_fuzzy: number, query: string, table: string}>}
 */
async function runSelector(client, selector, ctx = {}) {
  const compiled = compileSelector(selector, {
    dealIds: ctx.dealIds || null,
    trackIds: ctx.trackIds || null,
    path: ctx.path,
    limit: ctx.limit || DEFAULT_CANDIDATE_LIMIT,
    order: ctx.order,
  });
  const raw = await client.selectAll(compiled.table, compiled.query);

  const src = SOURCES[selector.source];
  const wm = await applyWatermark(client, src.table, raw, ctx.release, (row) => rowDealId(selector.source, row));

  let rows = wm.rows.map((row) => shapeRow(selector.source, row, { anchor: ctx.anchor, branch: ctx.branch }));
  const excluded = wm.excluded.map((e) => ({ ...e, reason: e.reason }));
  let dateFuzzy = 0;

  if (selector.requires_prior) {
    const rp = await applyRequiresPrior(client, selector.source, rows, selector.requires_prior, ctx);
    rows = rp.rows;
    excluded.push(...rp.excluded);
    dateFuzzy += rp.date_fuzzy;
  }

  return {
    rows,
    excluded,
    chain_exceptions: wm.chain_exceptions,
    date_fuzzy: dateFuzzy,
    table: compiled.table,
    query: compiled.query,
  };
}

/**
 * Run every branch of a `select.union` (OR of typed selectors) and merge,
 * deduping on (source, id) so a row matched by two branches counts once.
 */
async function runUnion(client, select, ctx = {}) {
  const seen = new Set();
  const rows = [];
  const excluded = [];
  const chainExceptions = [];
  const queries = [];
  let dateFuzzy = 0;
  for (const [i, selector] of select.union.entries()) {
    const r = await runSelector(client, selector, { ...ctx, branch: i, path: `${ctx.path || ''}/select/union/${i}` });
    queries.push({ branch: i, table: r.table, query: r.query });
    for (const row of r.rows) {
      const key = `${row.source}:${row.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(row);
    }
    excluded.push(...r.excluded);
    chainExceptions.push(...r.chain_exceptions);
    dateFuzzy += r.date_fuzzy;
  }
  return { rows, excluded, chain_exceptions: chainExceptions, date_fuzzy: dateFuzzy, queries };
}

/**
 * Drop internal-only computation artifacts before a row is served. `interval`
 * holds day-number arithmetic used by the sequence/requires_prior evaluator;
 * the user-facing form is `date {lo, hi, …}`, which is what ships.
 */
function stripInternal(row) {
  const { interval: _iv, ...rest } = row;
  return rest;
}

/**
 * Apply the per-deal cap and page size from the limit contract. Returns the
 * capped rows plus the number of deals a cap actually bit on (disclosed as
 * `per_deal_caps_applied`, III.0).
 */
function applyLimits(rows, { pageSize, perDealCap }) {
  let capsApplied = 0;
  let kept = rows;
  if (perDealCap) {
    const perDeal = new Map();
    const capped = [];
    const bitten = new Set();
    for (const r of rows) {
      const key = r.deal_id || '__no_deal__';
      const n = perDeal.get(key) || 0;
      if (n >= perDealCap) {
        bitten.add(key);
        continue;
      }
      perDeal.set(key, n + 1);
      capped.push(r);
    }
    capsApplied = bitten.size;
    kept = capped;
  }
  const truncated = pageSize ? kept.length > pageSize : false;
  return { rows: pageSize ? kept.slice(0, pageSize) : kept, capsApplied, truncated };
}

module.exports = {
  DEFAULT_CANDIDATE_LIMIT,
  typeRecord,
  shapeRow,
  runSelector,
  runUnion,
  applyLimits,
  stripInternal,
  applyRequiresPrior,
  closureFor,
  components,
};
