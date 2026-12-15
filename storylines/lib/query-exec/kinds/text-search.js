// WP-V5-015 (step 13) — TEXT_SEARCH executor (the explicit fallback lane).
//
// III.0: "free text → Postgres tsvector/GIN over verbatim spans (canon's
// in-process BM25 is corpus-proportional at request time and is NOT ported) —
// the explicit fallback lane, labeled 'text search, not typed answer'."
//
// Two substrates, both server-side full text, both capped:
//   1. actions.verbatim_span — the typed ledger's own spans.
//   2. coverage_index.span_tsv — the open-world + guard-failed pool, which is
//      exactly what a typed query could NOT answer and is GIN-indexed (II.7).
//
// DEPENDENCY NOTE (reported, not worked around): migration 202607241006 puts
// the generated tsvector + GIN index on coverage_index only; actions has no
// tsvector column. The filter emitted here (`verbatim_span=plfts(english).…`)
// is correct PostgREST and correct SQL, but until the step-5/step-12 owner
// adds a GIN index over to_tsvector(actions.verbatim_span) it is not an index
// hit. The executor caps the scan (`limit`) so the fallback lane can never
// become corpus-proportional, and reports `indexed: false` for that substrate
// so the surface can say so out loud.

'use strict';

const { releaseFilter } = require('../asof');
const { encodeInList, CITATION_COLS } = require('../rest');
const { selectPage } = require('../client');
const { envelope, coverageBlock, citation, typedCount } = require('../typed');
const { releaseStamp } = require('./phrasebook');
const { textSearchBanner } = require('../banner');

const DEFAULT_PAGE_SIZE = 25;
const RESULT_LABEL = 'text search, not typed answer';

async function executeTextSearch(ir, ctx) {
  const { client, release, options } = ctx;
  const pageSize = (ir.limit_contract && ir.limit_contract.page_size) || DEFAULT_PAGE_SIZE;
  const text = ir.text;
  const fts = `plfts(english).${encodeURIComponent(text)}`;

  const dealIds = ctx.dealIds || null;

  // --- 1. typed ledger spans ---
  const actionParams = [
    `select=${[...CITATION_COLS, 'action_type', 'occurred_on', 'date_lo', 'date_hi', 'date_kind'].join(',')}`,
    `verbatim_span=${fts}`,
    'superseded_by_id=is.null',
    'superseded_at=is.null',
  ];
  if (dealIds && dealIds.length) actionParams.push(`deal_id=${encodeInList(dealIds)}`);
  const actionQuery = actionParams.join('&');
  const actionPage = await selectPage(client, 'actions', actionQuery, { cap: pageSize });

  // --- 2. the open-world / guard-failed pool (GIN-indexed) ---
  const covParams = ['select=deal_id,action_id,reason,span_text', `span_tsv=${fts}`];
  const rf = releaseFilter(release);
  if (rf) covParams.push(rf);
  if (dealIds && dealIds.length) covParams.push(`deal_id=${encodeInList(dealIds)}`);
  const covQuery = covParams.join('&');
  const covPage = await selectPage(client, 'coverage_index', covQuery, { cap: pageSize });

  const rows = [
    ...actionPage.rows.map((r) => ({
      source: 'actions',
      id: String(r.id),
      deal_id: r.deal_id,
      label: { dimension: 'action_type', key: r.action_type },
      typed_answer: false,
      match_substrate: 'typed_ledger_span',
      date: { lo: r.date_lo ?? r.occurred_on ?? null, hi: r.date_hi ?? r.occurred_on ?? null, kind: r.date_kind ?? null },
      citation: citation(r),
    })),
    ...covPage.rows.map((r) => ({
      source: 'coverage_index',
      id: String(r.action_id),
      deal_id: r.deal_id,
      label: { dimension: 'coverage_reason', key: r.reason },
      typed_answer: false,
      match_substrate: r.reason, // open_world | guard_failed
      date: { lo: null, hi: null, kind: null },
      // The coverage pool stores span_text, not offsets; the citation names
      // the action so the inspector can walk back to the real span.
      citation: {
        ...citation(null),
        citation_action_id: String(r.action_id),
        verbatim_span: r.span_text,
        unresolved_reason: 'coverage_index_span_has_no_stored_offsets',
      },
    })),
  ].slice(0, pageSize);

  const coverage = coverageBlock({
    matched: rows.length,
    openWorldHits: covPage.rows.filter((r) => r.reason === 'open_world').length,
    guardFailedHits: covPage.rows.filter((r) => r.reason === 'guard_failed').length,
    servedRowsGuardFlagged: rows.filter((r) => r.citation && r.citation.guard_passed === false).length,
    dateFuzzy: 0,
    perDealCapsApplied: 0,
    capped: actionPage.capped || covPage.capped,
    cap: pageSize,
    basisRef: { table: 'coverage_index', id: null },
    exclusions: [],
  });

  return envelope({
    kind: 'TEXT_SEARCH',
    level: ir.level || 'deal',
    compiledQuery: ir,
    release: releaseStamp(release),
    rows,
    coverage,
    page: { page_size: pageSize, per_deal_cap: null, truncated: actionPage.capped || covPage.capped },
    banner: textSearchBanner({ rowCount: rows.length }),
    extra: {
      typed_answer: false,
      result_label: RESULT_LABEL,
      substrates: [
        {
          table: 'actions',
          column: 'verbatim_span',
          indexed: Boolean(options.actionsSpanIndexed),
          total: typedCount(actionPage.total, { table: 'actions', id: null }),
          query: actionQuery,
        },
        {
          table: 'coverage_index',
          column: 'span_tsv',
          indexed: true,
          total: typedCount(covPage.total, { table: 'coverage_index', id: null }),
          query: covQuery,
        },
      ],
    },
  });
}

module.exports = { DEFAULT_PAGE_SIZE, RESULT_LABEL, executeTextSearch };
