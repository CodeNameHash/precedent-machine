// WP-V5-015 (step 13) — PHRASEBOOK executor.
//
// III.0: "phrase_index top-K per cluster". II.7: "phrasebook query = indexed
// top-K per cluster, deduped on span_hash, ≤2 rows per deal before fill …
// Serving compares phrase_index.span_hash against the live span at render; a
// mismatch flags the deal for republish rather than serving a stale quote
// silently."
//
// SPEC RESOLUTION (documented): phrase_index is keyed by (action_type,
// attr_hash) and therefore cannot express the position/posture-substrate
// branches of a two-substrate concept such as `exclusivity_declined`. The
// answer SET is therefore computed from the concept's typed predicate over the
// substrate (one request per union branch), and phrase_index is joined in ONE
// further request to supply cluster identity, quality ordering and the
// span_hash staleness check. A single-branch concept is two REST round trips,
// which is the III.0 budget. Rows with no phrase_index entry (pre-publish, or
// a position-substrate branch) are returned labelled `clustered: false` — never
// dropped, never silently unclustered.

'use strict';

const crypto = require('node:crypto');
const { runUnion, applyLimits, stripInternal } = require('../select');
const { resolveSelect } = require('../concepts');
const { releaseFilter } = require('../asof');
const { encodeInList } = require('../rest');
const { countOpenWorld, tallyRowFlags } = require('../coverage');
const { envelope, coverageBlock, typedNumber, typedCount } = require('../typed');
const { lowRecallBanner, subjectsFromIr } = require('../banner');

// II.7 defaults: ≤2 rows per deal before fill; a phrasebook page is a reading
// page, not a dump.
const DEFAULT_PAGE_SIZE = 25;
const DEFAULT_PER_DEAL_CAP = 2;

// The span-hash convention the publisher (WP-V5-014) must share: sha256 hex of
// the exact stored verbatim span. Injectable so the publisher owner can pin a
// different algorithm without editing an executor.
const SPAN_HASH_ALGO = 'sha256';
function defaultSpanHash(text) {
  return crypto.createHash(SPAN_HASH_ALGO).update(text ?? '', 'utf8').digest('hex');
}

async function executePhrasebook(ir, ctx) {
  const { client, release, options } = ctx;
  const limit = ir.limit_contract || {};
  const pageSize = limit.page_size || DEFAULT_PAGE_SIZE;
  const perDealCap = limit.per_deal_cap || DEFAULT_PER_DEAL_CAP;

  const { select, concept } = await resolveSelect(client, ir);
  if (!select) {
    throw new Error('query-exec: PHRASEBOOK requires select or concept_ref (validator-gated)');
  }

  const union = await runUnion(client, select, {
    release,
    limit: ctx.candidateCeiling || null,
    dealIds: ctx.dealIds || null,
    path: '',
  });

  // ---- one join into phrase_index for cluster id + quality + span_hash ----
  const actionIds = [...new Set(union.rows.map((r) => r.action_id).filter(Boolean))];
  const rf = releaseFilter(release);
  let index = [];
  if (actionIds.length && rf) {
    index = await client.selectAll(
      'phrase_index',
      `${rf}&action_id=${encodeInList(actionIds)}` +
        `&select=action_id,action_type,attr_hash,phrase_cluster_id,span_hash,quality_score,deal_id` +
        `&order=quality_score.desc`
    );
  }
  const byAction = new Map();
  for (const row of index) if (!byAction.has(String(row.action_id))) byAction.set(String(row.action_id), row);

  const hashFn = options.spanHash || defaultSpanHash;
  const republishFlags = [];
  const seenSpanHash = new Set();
  const deduped = [];
  for (const r of union.rows) {
    const idx = r.action_id ? byAction.get(r.action_id) : null;
    const liveHash = r.citation.verbatim_span === null ? null : hashFn(r.citation.verbatim_span);
    let stale = false;
    if (idx && idx.span_hash && liveHash && idx.span_hash !== liveHash) {
      stale = true;
      republishFlags.push({ deal_id: r.deal_id, action_id: r.action_id, reason: 'span_hash_mismatch' });
    }
    const spanHash = liveHash;
    // Dedup on span_hash (II.7): the same quote reached by two branches or two
    // index rows is one example.
    if (spanHash && seenSpanHash.has(spanHash)) continue;
    if (spanHash) seenSpanHash.add(spanHash);

    deduped.push({
      ...r,
      citation: { ...r.citation, span_hash: spanHash },
      cluster: {
        phrase_cluster_id: idx ? idx.phrase_cluster_id : `unclustered:${r.label.dimension}:${r.label.key}`,
        clustered: Boolean(idx),
        attr_hash: idx ? idx.attr_hash : null,
        quality_score: idx && idx.quality_score !== null && idx.quality_score !== undefined
          ? typedNumber(Number(idx.quality_score), 'quality_score', { table: 'phrase_index', id: String(idx.action_id) })
          : typedNumber(null, 'quality_score', { table: 'phrase_index', id: null }, { reason: 'not_indexed' }),
      },
      stale_span: stale,
    });
  }

  // top-K per cluster: order by quality desc within cluster, clusters ordered
  // by their best row. Deterministic tie-break on id so pages are stable.
  const qualityOf = (r) => (r.cluster.quality_score.value === null ? -1 : r.cluster.quality_score.value);
  const clusters = new Map();
  for (const r of deduped) {
    const key = r.cluster.phrase_cluster_id;
    if (!clusters.has(key)) clusters.set(key, []);
    clusters.get(key).push(r);
  }
  const orderedClusters = [...clusters.entries()]
    .map(([key, rows]) => {
      rows.sort((a, b) => qualityOf(b) - qualityOf(a) || String(a.id).localeCompare(String(b.id)));
      return { key, rows, best: qualityOf(rows[0]) };
    })
    .sort((a, b) => b.best - a.best || a.key.localeCompare(b.key));

  const flat = orderedClusters.flatMap((c) => c.rows);
  const limited = applyLimits(flat, { pageSize, perDealCap });
  const rows = limited.rows.map(stripInternal);
  const { capsApplied, truncated } = limited;

  // ---- coverage: text_signature counts against coverage_index only ----
  const ow = await countOpenWorld(client, release, concept ? concept.text_signature : [], {
    dealIds: ctx.dealIds || null,
    cap: options.coverageCap,
  });
  const flags = tallyRowFlags(rows);
  const coverage = coverageBlock({
    matched: rows.length,
    openWorldHits: ow.open_world,
    guardFailedHits: ow.guard_failed,
    dateFuzzy: union.date_fuzzy,
    perDealCapsApplied: capsApplied,
    capped: ow.capped,
    cap: ow.cap,
    basisRef: { table: 'coverage_index', id: null },
    signatureUsed: ow.counted ? ow.signature : null,
    servedRowsGuardFlagged: flags.guard_failed_rows,
    exclusions: summarizeExclusions(union.excluded).concat(
      flags.guard_failed_rows
        ? [{ reason: 'served_rows_guard_flagged', count: flags.guard_failed_rows, stage: 'row' }]
        : []
    ),
  });

  // Subjects come from the compiled predicate (works at zero rows), widened by
  // whatever the answer actually returned.
  const banner = await lowRecallBanner({
    ledger: options.recallLedger,
    subjects: subjectsFromIr(ir, { select, concept, extra: rows.map((r) => r.label.key) }),
    rowCount: rows.length,
  });

  return envelope({
    kind: 'PHRASEBOOK',
    level: ir.level || 'deal',
    compiledQuery: ir,
    concept,
    release: releaseStamp(release),
    rows,
    coverage,
    page: { page_size: pageSize, per_deal_cap: perDealCap, truncated },
    banner,
    extra: {
      clusters: orderedClusters.map((c) => ({
        phrase_cluster_id: c.key,
        size: typedCount(c.rows.length, { table: 'phrase_index', id: null }),
      })),
      republish_flags: republishFlags,
      chain_exceptions: union.chain_exceptions,
      queries: union.queries,
      span_hash_algo: SPAN_HASH_ALGO,
    },
  });
}

/** Group typed exclusion reasons into disclosed counts (absence is data). */
function summarizeExclusions(excluded) {
  const byReason = new Map();
  for (const e of excluded) {
    const k = e.reason;
    if (!byReason.has(k)) byReason.set(k, { reason: k, count: 0, deal_ids: new Set() });
    const entry = byReason.get(k);
    entry.count += 1;
    if (e.deal_id) entry.deal_ids.add(e.deal_id);
  }
  return [...byReason.values()].map((e) => ({ reason: e.reason, count: e.count, deal_ids: [...e.deal_ids] }));
}

function releaseStamp(release) {
  return {
    release_id: release.release_id,
    vocab_version: release.vocab_version,
    extractor_versions: release.extractor_versions,
    as_of: release.as_of,
    watermark_applied: release.watermark_applied,
  };
}

module.exports = {
  DEFAULT_PAGE_SIZE,
  DEFAULT_PER_DEAL_CAP,
  SPAN_HASH_ALGO,
  defaultSpanHash,
  executePhrasebook,
  summarizeExclusions,
  releaseStamp,
};
