// WP-V5-015 (step 13) — FILTER_LIST executor.
//
// III.0: "deal/action filters → deal or action list; indexed."
//
// Deal-level predicates evaluate over the II.9 substrate:
//   - a bare field is a `deal_facts.dim` (structure, size_bucket, era, …).
//     deal_facts.dim is an OPEN registry column, so there is no closed field
//     list to hardcode here; the dim is passed straight through as a filter.
//   - `track_count` counts LEAF tracks per II.4 ("Deal-level phase counts sum
//     over leaf tracks only") — cohort children count, split parents do not
//     double-count.
//   - `comparability.*` reads the comparability table.
//
// SPEC RESOLUTION (documented): the IR example uses
// `comparability.complete = true`, but no `complete` column exists — II.9's
// COMPLETE definition is an INPUT to the 013c builder, which encodes ¬COMPLETE
// as status='excluded' with reason 'thin_extraction'/'unvalidated_filing_path'
// (lib/resolve/comparability.js comparabilityStatus, step 1). So
// `comparability.complete = true` is read as "this deal has at least one
// comparability row with status='comparable'", which is COMPLETE ∧ COMPARABLE
// by the builder's own construction. We do not reimplement the rule — we read
// what the builder wrote.

'use strict';

const { runUnion, applyLimits, stripInternal } = require('../select');
const { resolveSelect } = require('../concepts');
const { encodeInList } = require('../rest');
const { countOpenWorld, tallyRowFlags } = require('../coverage');
const { envelope, coverageBlock, citation, typedCount } = require('../typed');
const { lowRecallBanner, subjectsFromIr } = require('../banner');
const { releaseStamp, summarizeExclusions } = require('./phrasebook');
const { releaseDealIds } = require('../asof');

const DEFAULT_PAGE_SIZE = 50;

/** Unwrap a deal_facts.value jsonb into a comparable scalar. */
function factScalar(v) {
  if (v !== null && typeof v === 'object' && !Array.isArray(v) && 'value' in v) return v.value;
  return v;
}

function comparePredicate(op, actual, expected) {
  switch (op) {
    case 'eq': return actual === expected || String(actual) === String(expected);
    case 'in': return expected.some((e) => actual === e || String(actual) === String(e));
    case 'gte': return actual !== null && actual !== undefined && Number(actual) >= Number(expected);
    case 'lte': return actual !== null && actual !== undefined && Number(actual) <= Number(expected);
    case 'contains': return String(actual ?? '').toLowerCase().includes(String(expected).toLowerCase());
    case 'exists': return actual !== null && actual !== undefined;
    case 'absent': return actual === null || actual === undefined;
    default: throw new Error(`query-exec: unsupported deal-filter op ${op}`);
  }
}

/**
 * Evaluate deal_filters, returning the qualifying deal ids plus the typed
 * basis for each qualification.
 * @returns {Promise<{dealIds: string[], facts: Map, excluded: Array, queries: Array}>}
 */
async function evaluateDealFilters(client, dealFilters, ctx) {
  const factPreds = [];
  const compPreds = [];
  const trackPreds = [];
  for (const p of dealFilters) {
    if (p.field === 'track_count') trackPreds.push(p);
    else if (p.field.startsWith('comparability.')) compPreds.push(p);
    else factPreds.push(p);
  }

  const queries = [];
  const excluded = [];
  const restrictTo = ctx.dealIds || releaseDealIds(ctx.release);

  // --- deal_facts: one request for every dim in play ---
  const factsByDeal = new Map();
  if (factPreds.length) {
    const dims = [...new Set(factPreds.map((p) => p.field))];
    const params = [`dim=${encodeInList(dims)}`, 'select=deal_id,dim,value,basis'];
    if (restrictTo && restrictTo.length) params.push(`deal_id=${encodeInList(restrictTo)}`);
    const q = params.join('&');
    queries.push({ table: 'deal_facts', query: q });
    const rows = await client.selectAll('deal_facts', q);
    for (const r of rows) {
      if (!factsByDeal.has(r.deal_id)) factsByDeal.set(r.deal_id, new Map());
      factsByDeal.get(r.deal_id).set(r.dim, r);
    }
  }

  // --- comparability ---
  const compByDeal = new Map();
  if (compPreds.length) {
    const params = ['select=deal_id,stat_family,status,reason'];
    if (restrictTo && restrictTo.length) params.push(`deal_id=${encodeInList(restrictTo)}`);
    if (ctx.options.statFamily) params.push(`stat_family=eq.${encodeURIComponent(ctx.options.statFamily)}`);
    const q = params.join('&');
    queries.push({ table: 'comparability', query: q });
    const rows = await client.selectAll('comparability', q);
    for (const r of rows) {
      if (!compByDeal.has(r.deal_id)) compByDeal.set(r.deal_id, []);
      compByDeal.get(r.deal_id).push(r);
    }
  }

  // --- track_count: leaf tracks only (II.4) ---
  const trackCounts = new Map();
  if (trackPreds.length) {
    const params = ['select=id,deal_id,parent_track_id,is_cohort,cardinality', 'superseded_at=is.null'];
    if (restrictTo && restrictTo.length) params.push(`deal_id=${encodeInList(restrictTo)}`);
    const q = params.join('&');
    queries.push({ table: 'tracks', query: q });
    const rows = await client.selectAll('tracks', q);
    const parents = new Set(rows.map((r) => r.parent_track_id).filter(Boolean).map(String));
    for (const r of rows) {
      if (parents.has(String(r.id))) continue; // split parent: not a leaf
      trackCounts.set(r.deal_id, (trackCounts.get(r.deal_id) || 0) + 1);
    }
  }

  // Candidate universe: whatever any substrate mentioned, restricted by the
  // release when one is pinned.
  const universe = new Set([
    ...factsByDeal.keys(),
    ...compByDeal.keys(),
    ...trackCounts.keys(),
    ...(restrictTo || []),
  ]);

  const dealIds = [];
  const facts = new Map();
  for (const dealId of universe) {
    let ok = true;
    const basis = [];
    for (const p of factPreds) {
      const row = (factsByDeal.get(dealId) || new Map()).get(p.field);
      const actual = row ? factScalar(row.value) : null;
      if (!comparePredicate(p.op, actual, p.value)) { ok = false; break; }
      if (row) basis.push({ dim: p.field, value: row.value, basis: row.basis, basis_ref: { table: 'deal_facts', id: `${dealId}:${p.field}` } });
    }
    if (ok) {
      for (const p of compPreds) {
        const rows = compByDeal.get(dealId) || [];
        const key = p.field.slice('comparability.'.length);
        let actual;
        if (key === 'complete') actual = rows.some((r) => r.status === 'comparable');
        else actual = rows.map((r) => r[key]).find((v) => v !== null && v !== undefined) ?? null;
        if (key === 'complete') {
          if (!comparePredicate(p.op, actual, p.value)) { ok = false; break; }
        } else if (!rows.some((r) => comparePredicate(p.op, r[key], p.value))) { ok = false; break; }
        basis.push({ dim: p.field, value: actual, basis: { source: 'comparability_builder' }, basis_ref: { table: 'comparability', id: dealId } });
      }
    }
    if (ok) {
      for (const p of trackPreds) {
        const n = trackCounts.get(dealId) ?? null;
        if (!comparePredicate(p.op, n, p.value)) { ok = false; break; }
        basis.push({ dim: 'track_count', value: n, basis: { source: 'tracks', rule: 'leaf_tracks_only' }, basis_ref: { table: 'tracks', id: dealId } });
      }
    }
    if (ok) {
      dealIds.push(dealId);
      facts.set(dealId, basis);
    } else {
      excluded.push({ id: null, deal_id: dealId, reason: 'deal_filter_unmet' });
    }
  }
  dealIds.sort();
  return { dealIds, facts, excluded, queries };
}

async function executeFilterList(ir, ctx) {
  const { client, release, options } = ctx;
  const limit = ir.limit_contract || {};
  const pageSize = limit.page_size || DEFAULT_PAGE_SIZE;
  const perDealCap = limit.per_deal_cap || null;

  const excluded = [];
  const queries = [];
  let dealIds = ctx.dealIds || null;
  let facts = new Map();

  if (ir.deal_filters) {
    const df = await evaluateDealFilters(client, ir.deal_filters, ctx);
    dealIds = df.dealIds;
    facts = df.facts;
    excluded.push(...df.excluded);
    queries.push(...df.queries);
  }

  const { select, concept } = await resolveSelect(client, ir);

  let rows;
  let chainExceptions = [];
  let dateFuzzy = 0;
  let capsApplied = 0;
  let truncated = false;

  if (select) {
    // Action/position/phase list, bounded by the qualifying deals.
    const union = await runUnion(client, select, { release, dealIds, limit: ctx.candidateCeiling || null, path: '' });
    excluded.push(...union.excluded);
    chainExceptions = union.chain_exceptions;
    dateFuzzy = union.date_fuzzy;
    queries.push(...union.queries);
    const limited = applyLimits(union.rows, { pageSize, perDealCap });
    rows = limited.rows.map(stripInternal);
    capsApplied = limited.capsApplied;
    truncated = limited.truncated;
  } else {
    // Deal list. A deal row cites its deal_facts basis (II.9: every dim
    // carries its derivation basis) — the citation object is present and says
    // why it has no span, never silently absent.
    const dealRows = (dealIds || []).map((dealId) => ({
      source: 'deals',
      id: dealId,
      deal_id: dealId,
      track_id: null,
      action_id: null,
      label: { dimension: 'deal', key: dealId },
      qualifying_facts: facts.get(dealId) || [],
      citation: { ...citation(null), unresolved_reason: 'deal_level_row_cites_deal_facts_basis' },
    }));
    const limited = applyLimits(dealRows, { pageSize, perDealCap: null });
    rows = limited.rows;
    truncated = limited.truncated;
  }

  const ow = await countOpenWorld(client, release, concept ? concept.text_signature : options.textSignature || [], {
    dealIds,
    cap: options.coverageCap,
  });

  const flags = tallyRowFlags(rows);
  const coverage = coverageBlock({
    matched: rows.length,
    openWorldHits: ow.open_world,
    guardFailedHits: ow.guard_failed,
    servedRowsGuardFlagged: flags.guard_failed_rows,
    dateFuzzy,
    perDealCapsApplied: capsApplied,
    capped: ow.capped,
    cap: ow.cap,
    basisRef: { table: 'coverage_index', id: null },
    signatureUsed: ow.counted ? ow.signature : null,
    exclusions: summarizeExclusions(excluded),
  });

  const banner = await lowRecallBanner({
    ledger: options.recallLedger,
    subjects: subjectsFromIr(ir, {
      select,
      concept,
      extra: select ? rows.map((r) => r.label && r.label.key) : [],
    }),
    rowCount: rows.length,
  });

  return envelope({
    kind: 'FILTER_LIST',
    level: ir.level || 'deal',
    compiledQuery: ir,
    concept,
    release: releaseStamp(release),
    rows,
    coverage,
    page: { page_size: pageSize, per_deal_cap: perDealCap, truncated },
    banner,
    extra: {
      result_shape: select ? 'evidence_rows' : 'deal_rows',
      deal_ids: dealIds,
      deal_count: typedCount((dealIds || []).length, { table: 'deals_local', id: null }),
      chain_exceptions: chainExceptions,
      queries,
    },
  });
}

module.exports = { DEFAULT_PAGE_SIZE, factScalar, comparePredicate, evaluateDealFilters, executeFilterList };
