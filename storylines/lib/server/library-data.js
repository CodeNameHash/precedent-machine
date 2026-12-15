// WP-V5-018c-front-door/019 — server-side data assembly for the Library page:
// the 12 deals from deal_summaries (L3, live) + the 14 agg_stats market-stats
// rows. Reads L3 tables directly through lib/server/rest-client.js (like
// lib/server/deal-page-data.js reads L2) — deal_summaries/agg_stats are the
// PUBLISHED serving projections (II.7), which is exactly what a library
// index and a market-stats panel are supposed to read.
//
// Per-stat rows are assembled by calling lib/query-exec's own AGGREGATE
// executor (import only — this file does not reimplement the six-count
// denominator or drill-reproduction logic) so the panel gets the identical
// typed envelope, cohort disclosure, and (crucially) the SAME drill_query IR
// the executor verified reproduces the published n — the library page's
// "drill link" is exactly that IR, base64url-encoded straight into the
// phrasebook URL (lib/storylines/ir-url.js).

'use strict';

const { getServerClient, runQuery } = require('./data-layer');
const { resolveRelease, releaseFilter } = require('../query-exec/asof');
const { resolveLatestReleaseStamp } = require('../storylines/release-stamp');

/* ------------------------------------------------- the extra index columns
 * Ben, 2026-07-27, verbatim: "why is the filtering so limited. Why can't we
 * filter by all the columns available in the table. Btw do the column filters
 * match those in the precedent machine project and can we add the same extra
 * columns too?"
 *
 * deal_summaries carries the four fields the old index showed and nothing more,
 * so the consideration form and the advisor/counsel rosters are assembled here,
 * ADDITIVELY, behind `include_columns`. Two rules govern the shape of the read:
 *
 *  - CORPUS-WIDE, NOT PER DEAL. Five bounded reads cover the whole ledger
 *    (1,307 live actions / 3,462 participants / 37 advisor actors / 12
 *    consideration_form facts / 12 signed packages), which is a fraction of the
 *    14 sequential AGGREGATE executions the stats block already costs. A
 *    per-deal loop would be twelve times the round trips for the same answer.
 *  - THE JOIN IS REIMPLEMENTED, NOT IMPORTED. lib/server/merger-brief-adapter.js
 *    performs a similar sides-by-actor fold, but it is a deal-page module that
 *    reads eleven tables for one deal; this packet may not modify it and must
 *    not pull it onto the phrasebook's latency budget. Its two load-bearing
 *    conventions are carried across verbatim: a live row is one with neither
 *    superseded_at nor superseded_by_id, and buy-side advisors are recorded per
 *    SIDE — never attributed to a named bidder.
 */

/** merger-brief-adapter.js's own liveness test, restated as a REST filter. */
const LIVE_ROW_FILTER = 'superseded_at=is.null&superseded_by_id=is.null';

/**
 * Consideration component forms, said in English. `special_dividend` is a
 * registry-shaped key and may never reach rendered text (the phrasebook's
 * no-raw-keys rule, tests/ui/phrasebook/no-raw-keys.test.js). Presentation
 * strings only — no form is minted here, they are the four the ledger carries.
 */
const FORM_LABEL = { cash: 'cash', stock: 'stock', cvr: 'CVR', special_dividend: 'special dividend' };
/** Canonical reading order, so "cash + CVR" never renders as "CVR + cash". */
const FORM_ORDER = ['cash', 'stock', 'cvr', 'special_dividend'];

/**
 * The signed package's component forms as one label: "cash", "cash + CVR",
 * "stock + special dividend". Typed `component.form` values only — never a
 * verbatim span, never an inference from the headline number.
 */
function considerationLabel(pkg) {
  if (!pkg || !Array.isArray(pkg.components)) return null;
  const forms = [...new Set(pkg.components.map((c) => c && c.form).filter(Boolean))];
  if (!forms.length) return null;
  const ordered = forms
    .slice()
    .sort((a, b) => {
      const ia = FORM_ORDER.indexOf(a);
      const ib = FORM_ORDER.indexOf(b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.localeCompare(b);
    })
    .map((f) => FORM_LABEL[f] || String(f).replace(/_/g, ' '));
  const joined = ordered.join(' + ');
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

/**
 * Per-deal consideration label + advisor/counsel rosters, keyed by deal_id.
 * Total by construction: a deal with no signed package, or no advisor recorded
 * on any side, comes back with nulls and empty arrays rather than being absent
 * — the index renders an em dash for those, never a fabricated value.
 *
 * @param {object} client a lib/server/rest-client.js style reader
 * @returns {Promise<Map<string, {consideration: string|null, target_advisors: string[], target_counsel: string[], acquirer_advisors: string[], acquirer_counsel: string[]}>>}
 */
async function loadDealColumns(client) {
  const columns = new Map();
  const ensure = (dealId) => {
    if (!columns.has(dealId)) {
      columns.set(dealId, {
        consideration: null,
        target_advisors: [],
        target_counsel: [],
        acquirer_advisors: [],
        acquirer_counsel: [],
      });
    }
    return columns.get(dealId);
  };

  // (1) which consideration package each deal actually signed. Same selection
  // rule as components/storylines/deal/lib.js selectCurrentPackage(): the
  // deal_facts.consideration_form basis names the package, and nothing else does.
  const forms = await client.selectAll('deal_facts', 'select=deal_id,basis&dim=eq.consideration_form');
  const packageIdByDeal = new Map();
  for (const f of forms) {
    const source = f.basis && f.basis.source;
    if (source) packageIdByDeal.set(f.deal_id, source);
  }
  // (2) those packages, by id — never the whole 145-row table.
  const pkgIds = [...new Set(packageIdByDeal.values())];
  const packagesById = new Map();
  if (pkgIds.length) {
    const pkgs = await client.selectAll('consideration_packages', `select=id,components&id=in.(${pkgIds.join(',')})`);
    for (const p of pkgs) packagesById.set(p.id, p);
  }
  for (const [dealId, pkgId] of packageIdByDeal) {
    ensure(dealId).consideration = considerationLabel(packagesById.get(pkgId));
  }

  // (3)(4)(5) the advisor rosters: actions carry the deal, participants carry
  // the side, actors carry the firm name and its type.
  const actions = await client.selectAll('actions', `select=id,deal_id&${LIVE_ROW_FILTER}`);
  const dealOfAction = new Map(actions.map((a) => [a.id, a.deal_id]));
  const participants = await client.selectAll('action_participants', 'select=action_id,party_id,side');
  const advisors = await client.selectAll(
    'actors',
    'select=id,canonical_name,actor_type&actor_type=in.(financial_advisor,law_firm)'
  );
  const advisorById = new Map(advisors.map((a) => [a.id, a]));

  // Sets while folding (a firm appears on dozens of actions), arrays at the end.
  const sets = new Map();
  for (const p of participants) {
    const dealId = dealOfAction.get(p.action_id);
    const actor = advisorById.get(p.party_id);
    if (!dealId || !actor || !p.side || !actor.canonical_name) continue;
    // v5 records buy-side engagement against the SIDE, so the column is
    // "acquirer-side": it is never claimed for a named bidder.
    const bucket =
      p.side === 'target'
        ? actor.actor_type === 'financial_advisor'
          ? 'target_advisors'
          : 'target_counsel'
        : p.side === 'bidder'
          ? actor.actor_type === 'financial_advisor'
            ? 'acquirer_advisors'
            : 'acquirer_counsel'
          : null;
    if (!bucket) continue;
    if (!sets.has(dealId)) sets.set(dealId, {});
    const byBucket = sets.get(dealId);
    if (!byBucket[bucket]) byBucket[bucket] = new Set();
    byBucket[bucket].add(actor.canonical_name);
  }
  for (const [dealId, byBucket] of sets) {
    const row = ensure(dealId);
    for (const [bucket, names] of Object.entries(byBucket)) {
      row[bucket] = [...names].sort((a, b) => a.localeCompare(b));
    }
  }

  return columns;
}

/**
 * @param {{client?: object, release_id?: string|null, include_stats?: boolean, include_columns?: boolean}} [opts]
 *   `release_id` pins explicitly (tests); otherwise the LATEST release row is
 *   resolved dynamically every call (gate-review M2 fix — never hardcoded,
 *   tracks the publisher's most recent cut with no redeploy) and used as the
 *   default.
 *
 *   `include_stats` (default true) may be set false by a caller that wants the
 *   deal index ONLY. The stats block runs one AGGREGATE execution per published
 *   (stat_key, cohort) pair — 14 sequential round trips in release 1, priced
 *   for a page that renders once per release. The phrasebook
 *   (../pages/storylines/index.js) now carries the same deal index below its
 *   answers and is on the query latency budget instead, so it opts out. The
 *   returned shape is unchanged; `stats` is simply empty.
 *
 *   `include_columns` (default false) merges the extra filterable columns —
 *   consideration form and the four advisor/counsel rosters — onto each deal
 *   (see loadDealColumns above). Off by default so no existing caller pays for
 *   five reads it does not render; a failure to assemble them degrades the
 *   COLUMNS, never the index (the deals come back with nulls and empty arrays).
 * @returns {Promise<{release: object, releaseStamp: object, deals: object[], stats: object[]}>}
 */
async function loadLibraryPage(opts = {}) {
  const client = opts.client || getServerClient();
  // Gate-review M2 fix: an explicit release_id (even when it resolves to the
  // live head's own id) engages resolveRelease's watermark_applied:true path,
  // which is what actually pins L3 reads to the release boundary instead of
  // silently drifting on live_head — see lib/query-exec/asof.js.
  const releaseStamp = opts.release_id ? null : await resolveLatestReleaseStamp(client);
  const releaseId = opts.release_id || (releaseStamp && releaseStamp.release_id) || null;
  const release = await resolveRelease(client, releaseId);
  const rf = releaseFilter(release);

  const summaryRows = await client.selectAll(
    'deal_summaries',
    `select=deal_id,release_id,payload${rf ? `&${rf}` : ''}&order=deal_id`
  );
  const deals = summaryRows.map((row) => shapeDealSummary(row));

  if (opts.include_columns) {
    // Wrapped: the extra columns are an addition to an index that already
    // renders without them. A failed read leaves every row's added fields at
    // their empty defaults (em dashes, no filter options) rather than taking
    // the whole section down.
    let columns = new Map();
    try {
      columns = await loadDealColumns(client);
    } catch (_) {
      columns = new Map();
    }
    for (const deal of deals) {
      const extra = columns.get(deal.deal_id);
      deal.consideration = (extra && extra.consideration) || null;
      deal.target_advisors = (extra && extra.target_advisors) || [];
      deal.target_counsel = (extra && extra.target_counsel) || [];
      deal.acquirer_advisors = (extra && extra.acquirer_advisors) || [];
      deal.acquirer_counsel = (extra && extra.acquirer_counsel) || [];
    }
  }

  // Distinct published (stat_key, cohort) pairs at this release — the set the
  // panel renders, one AGGREGATE execution each (bounded: 14 rows in release 1).
  const statRows =
    opts.include_stats === false
      ? []
      : await client.selectAll('agg_stats', `select=stat_key,cohort${rf ? `&${rf}` : ''}&order=stat_key`);
  const stats = [];
  for (const s of statRows) {
    // III.0/lib/query-ir/validate.js: `cohort`, when present, must be a
    // NON-EMPTY predicate array — the default (unfiltered) cohort is
    // expressed by omitting the key entirely, not by an empty array.
    const aggregate = { stat_key: s.stat_key };
    if (Array.isArray(s.cohort) && s.cohort.length) aggregate.cohort = s.cohort;
    const ir = { kind: 'AGGREGATE', level: 'deal', aggregate };
    // eslint-disable-next-line no-await-in-loop -- bounded (14), sequential is
    // simpler to reason about than fan-out for a page that renders once per
    // release and is not on the phrasebook's latency budget.
    const result = await runQuery(ir, { client, release_id: release.release_id });
    stats.push({ ir, result });
  }

  return {
    release,
    releaseStamp: releaseStamp || {
      release_id: release.release_id,
      created_at: null,
      ordinal: null,
      total: null,
      as_of: release.as_of,
    },
    deals,
    stats,
  };
}

function shapeDealSummary(row) {
  const p = row.payload || {};
  const header = p.header || {};
  const phases = (p.timeline && p.timeline.deal_phases) || [];
  const currentPhase = phases.length ? phases[phases.length - 1] : null;
  return {
    deal_id: row.deal_id,
    target: header.target ?? null,
    acquirer: header.acquirer ?? null,
    sector: header.sector ?? null,
    announce_date: header.announce_date ?? null,
    headline_per_share: (p.consideration && p.consideration.headline_per_share) || null,
    consideration_present: Boolean(p.consideration && p.consideration.present),
    current_phase: currentPhase ? { phase: currentPhase.phase, certainty: currentPhase.certainty } : null,
    counts: p.counts || null,
    comparability_complete: p.comparability ? p.comparability.complete : null,
  };
}

module.exports = { loadLibraryPage, shapeDealSummary, loadDealColumns, considerationLabel };
