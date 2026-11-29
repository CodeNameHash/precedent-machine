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
const { applyWatermark, isLiveAsOf, rewindById, releaseDealIds } = require('./asof');
const { numericCompare, UNKNOWN } = require('../stats-semantics');
const { DIRECT_ONLY_LINK_TYPES } = require('../query-ir/validate');

// Bounded candidate fetch per selector at LIVE HEAD, where the mutable
// predicates are pushed down and the match set is already small (III.0:
// per-deal candidate sets are index-bounded; no unbounded scans at request
// time). Hitting it is now DISCLOSED (`candidates_truncated`), never silent.
const DEFAULT_CANDIDATE_LIMIT = 500;

// As-of mode cannot push mutable predicates, so it must fetch the whole
// candidate cohort for the release's deals and filter after rewinding. A fixed
// 500 here silently dropped 118 of the corpus's 618 live positions and made a
// pinned corpus-wide flagship answer 3 rows instead of the published 5.
//
// The fetch is therefore PAGED TO COMPLETENESS (the client's selectAll walks
// Range pages until exhausted) and bounded by the release's own deal set
// rather than by a row count. This ceiling is a runaway guard only — an order
// of magnitude above the whole 12-deal corpus — and crossing it is a LOUD
// typed disclosure that the drift verifiers treat as failure.
const AS_OF_CANDIDATE_CEILING = 20000;

// Ids per `in.()` filter, so a corpus-wide candidate set cannot overflow the
// query PostgREST echoes back in its Content-Location header.
const ID_FILTER_CHUNK = 100;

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

/* --------------------- as-of predicate evaluation ------------------------- */
//
// M1 GATE FIX (release-replay drift). Under a pinned release these predicates
// were pushed into the PostgREST fetch and therefore evaluated against LIVE
// state, before the row could be rewound. They are now evaluated HERE, against
// the row as it stood at the watermark — which fixes both observed directions
// at once, because the fetch no longer filters on the mutable column at all:
//   (a) a row whose value was corrected away after the release is still
//       fetched, rewinds to its published value, and still answers;
//   (b) a row that only matches live rewinds to its watermark value and drops
//       out of the historical answer.

/** Read a (possibly `attrs->>x`) column off a row. */
function readColumn(row, column) {
  if (column.includes('->>')) {
    const [base, key] = column.split('->>');
    const obj = row[base] || {};
    return obj[key];
  }
  return row[column];
}

const NUMERIC_TYPES = new Set(['int', 'numeric']);

/**
 * Evaluate one predicate against an already-rewound value.
 * Numeric comparisons go through the ONE shared semantics module (II.9): a
 * comparison over null is 'unknown', never a silent false.
 * @returns {boolean|'unknown'}
 */
function compareAsOf(op, actual, expected, type) {
  const missing = actual === null || actual === undefined;
  switch (op) {
    case 'exists':
      return !missing;
    case 'absent':
      return missing;
    case 'eq':
      if (missing) return false;
      if (typeof expected === 'boolean') return Boolean(actual) === expected;
      return String(actual) === String(expected);
    case 'in':
      if (missing) return false;
      return (expected || []).some((e) => String(actual) === String(e));
    case 'gte':
    case 'lte': {
      if (NUMERIC_TYPES.has(type)) {
        const r = numericCompare(op, actual, expected);
        return r === UNKNOWN ? UNKNOWN : r;
      }
      if (missing) return UNKNOWN; // dates/text: absent is unknown, not false
      return op === 'gte' ? String(actual) >= String(expected) : String(actual) <= String(expected);
    }
    case 'contains':
      if (missing) return false;
      if (Array.isArray(actual)) return actual.some((v) => String(v) === String(expected));
      return String(actual).toLowerCase().includes(String(expected).toLowerCase());
    default:
      throw new Error(`query-exec: unsupported as-of op ${op}`);
  }
}

/**
 * Evaluate a deferred predicate against a rewound row.
 * Dotted hops keep EXISTS semantics: true iff SOME rewound hop row matches.
 * @param {object} row the rewound main row (hop rows attached under their alias)
 * @param {object} d {predicate, resolved}
 * @param {Map<string, Map<string, object>>} hopRewinds alias -> id -> rewound row
 * @returns {boolean|'unknown'}
 */
function evaluateDeferred(row, d, hopRewinds) {
  const { predicate, resolved } = d;
  if (!resolved.embed) {
    return compareAsOf(predicate.op, readColumn(row, resolved.column), predicate.value, resolved.type);
  }
  const alias = resolved.embed.alias;
  const raw = row[alias];
  const list = raw === null || raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  const rewound = hopRewinds.get(alias);
  let sawUnknown = false;
  for (const hopRow of list) {
    const asOfRow = rewound ? rewound.get(String(hopRow.id)) : hopRow;
    // A hop row that did not exist at the watermark cannot witness EXISTS.
    if (!asOfRow) continue;
    if (rewound && !isLiveAsOf(asOfRow)) continue;
    const verdict = compareAsOf(
      predicate.op,
      readColumn(asOfRow, resolved.hopColumn),
      predicate.value,
      resolved.type
    );
    if (verdict === true) return true;
    if (verdict === UNKNOWN) sawUnknown = true;
  }
  return sawUnknown ? UNKNOWN : false;
}

/**
 * Rewind every deferred hop's embedded rows in one batched pass per hop table.
 */
async function rewindHops(client, rawRows, compiled, release) {
  const hopRewinds = new Map();
  const chainExceptions = [];
  for (const hop of compiled.deferredHops || []) {
    if (!hop.rewind) continue;
    const collected = [];
    const seen = new Set();
    for (const row of rawRows) {
      const raw = row[hop.alias];
      const list = raw === null || raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
      for (const hopRow of list) {
        if (!hopRow || hopRow.id === undefined || seen.has(String(hopRow.id))) continue;
        seen.add(String(hopRow.id));
        collected.push(hopRow);
      }
    }
    if (!collected.length) {
      hopRewinds.set(hop.alias, new Map());
      continue;
    }
    const { byId, chain_exceptions: ce } = await rewindById(
      client,
      hop.table,
      collected,
      release,
      (r) => r.deal_id ?? null
    );
    hopRewinds.set(hop.alias, byId);
    chainExceptions.push(...ce);
  }
  return { hopRewinds, chain_exceptions: chainExceptions };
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
    // Chunked: a corpus-wide candidate set is thousands of ids, and PostgREST
    // echoes the whole query back in a response header.
    const links = [];
    for (let i = 0; i < candidateActionIds.length; i += ID_FILTER_CHUNK) {
      const chunk = candidateActionIds.slice(i, i + ID_FILTER_CHUNK);
      links.push(
        ...(await client.selectAll(
          'action_links',
          `link_type=eq.${encodeURIComponent(rp.link_type)}&from_action_id=${encodeInList(chunk)}` +
            `&superseded_at=is.null&superseded_by_id=is.null&select=from_action_id,to_action_id`
        ))
      );
    }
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
  const release = ctx.release || { watermark_applied: false };
  // Live head is the unchanged, zero-overhead path: everything pushes down.
  const asOf = Boolean(release.watermark_applied);
  // As-of mode cannot push the mutable predicates, so the fetch MUST stay
  // bounded some other way: the release's own deal_watermarks enumerate every
  // deal it covers, and deal_id is immutable-at-rest. Rows outside that set
  // are excluded as `deal_not_in_release` anyway, so scoping to it changes no
  // answer and keeps the query index-bounded (III.0: no request-time scans).
  const scopeDealIds = ctx.dealIds && ctx.dealIds.length
    ? ctx.dealIds
    : asOf
      ? releaseDealIds(release)
      : null;
  // If the CALLER named deals the release does not cover, that is a dropped
  // request and must be disclosed — narrowing the scope must never be silent.
  const outOfRelease =
    asOf && ctx.dealIds && ctx.dealIds.length
      ? ctx.dealIds.filter((d) => !(d in (release.deal_watermarks || {})))
      : [];
  // Live head keeps the small fixed page; as-of asks for one row past the
  // runaway ceiling so an overrun is detectable rather than indistinguishable
  // from a complete fetch.
  const fetchLimit = asOf ? (ctx.limit || AS_OF_CANDIDATE_CEILING) + 1 : ctx.limit || DEFAULT_CANDIDATE_LIMIT;
  const compiled = compileSelector(selector, {
    dealIds: asOf && outOfRelease.length ? scopeDealIds.filter((d) => d in (release.deal_watermarks || {})) : scopeDealIds,
    trackIds: ctx.trackIds || null,
    path: ctx.path,
    limit: fetchLimit,
    order: ctx.order,
    asOf,
  });
  let raw = await client.selectAll(compiled.table, compiled.query);

  // Truncation is DATA, not silence — in either mode.
  const effectiveCeiling = asOf ? fetchLimit - 1 : fetchLimit;
  const truncated = raw.length > effectiveCeiling || (!asOf && raw.length >= effectiveCeiling);
  if (raw.length > effectiveCeiling) raw = raw.slice(0, effectiveCeiling);

  const src = SOURCES[selector.source];
  const wm = await applyWatermark(client, src.table, raw, release, (row) => rowDealId(selector.source, row));

  const excluded = wm.excluded.map((e) => ({ ...e, reason: e.reason }));
  if (truncated) {
    excluded.push({
      id: null,
      deal_id: null,
      reason: 'candidates_truncated',
      source: selector.source,
      fetched: raw.length,
      ceiling: effectiveCeiling,
      as_of: compiled.as_of,
    });
  }
  for (const dealId of outOfRelease) {
    excluded.push({ id: null, deal_id: dealId, reason: 'deal_not_in_release' });
  }
  const chainExceptions = [...wm.chain_exceptions];
  let dateFuzzy = 0;
  let kept = wm.rows;

  if (compiled.as_of) {
    // 1. hop rows for deferred EXISTS predicates, batched per hop table
    const hops = await rewindHops(client, wm.rows, compiled, release);
    chainExceptions.push(...hops.chain_exceptions);

    // 2. supersession as-of (deferred from the fetch, since it is revisable)
    const live = [];
    for (const row of kept) {
      if (compiled.deferredLive.length && !isLiveAsOf(row)) {
        excluded.push({ id: row.id, deal_id: rowDealId(selector.source, row), reason: 'superseded_at_watermark' });
        continue;
      }
      live.push(row);
    }

    // 3. track scoping, deferred because actions.track_id is rebuilt by R7
    const wantTracks = ctx.trackIds && ctx.trackIds.length ? new Set(ctx.trackIds.map(String)) : null;

    // 4. the mutable predicates, against the rewound row
    const passed = [];
    for (const row of live) {
      if (wantTracks && src.trackColumn && !wantTracks.has(String(row[src.trackColumn]))) continue;
      let verdict = true;
      let unknown = false;
      for (const d of compiled.deferred) {
        const r = evaluateDeferred(row, d, hops.hopRewinds);
        if (r === false) { verdict = false; break; }
        if (r === UNKNOWN) unknown = true;
      }
      if (!verdict) {
        excluded.push({
          id: row.id,
          deal_id: rowDealId(selector.source, row),
          reason: 'predicate_unmet_at_watermark',
        });
        continue;
      }
      if (unknown) {
        // II.9: a comparison over null is unknown — it routes to the coverage
        // footer, never silently to true or false.
        excluded.push({
          id: row.id,
          deal_id: rowDealId(selector.source, row),
          reason: 'predicate_unknown_at_watermark',
        });
        continue;
      }
      passed.push(row);
    }
    kept = passed;
  }

  let rows = kept.map((row) => shapeRow(selector.source, row, { anchor: ctx.anchor, branch: ctx.branch }));
  // A chain exception is only interesting for a row that actually answers;
  // as-of mode fetches the whole deal cohort, so filter the grading to the
  // surviving rows rather than reporting every row it looked at.
  const survivingIds = new Set(rows.map((r) => String(r.id)));
  let gradedChainExceptions = chainExceptions.filter((id) => survivingIds.has(String(id)));

  if (selector.requires_prior) {
    const rp = await applyRequiresPrior(client, selector.source, rows, selector.requires_prior, ctx);
    rows = rp.rows;
    excluded.push(...rp.excluded);
    dateFuzzy += rp.date_fuzzy;
    const stillHere = new Set(rows.map((r) => String(r.id)));
    gradedChainExceptions = gradedChainExceptions.filter((id) => stillHere.has(String(id)));
  }

  return {
    rows,
    excluded,
    chain_exceptions: gradedChainExceptions,
    as_of: compiled.as_of,
    deferred_predicates: compiled.deferred.map((d) => d.predicate.field),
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
  AS_OF_CANDIDATE_CEILING,
  ID_FILTER_CHUNK,
  compareAsOf,
  evaluateDeferred,
  rewindHops,
  readColumn,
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
