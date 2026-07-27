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

/**
 * @param {{client?: object, release_id?: string|null, include_stats?: boolean}} [opts]
 *   `release_id` pins explicitly (tests); otherwise the LATEST release row is
 *   resolved dynamically every call (gate-review M2 fix — never hardcoded,
 *   tracks the publisher's most recent cut with no redeploy) and used as the
 *   default.
 *
 *   `include_stats` (default true) may be set false by a caller that wants the
 *   deal index ONLY. The stats block runs one AGGREGATE execution per published
 *   (stat_key, cohort) pair — 14 sequential round trips in release 1, priced
 *   for a page that renders once per release. The phrasebook
 *   (pages/storylines/index.js) now carries the same deal index below its
 *   answers and is on the query latency budget instead, so it opts out. The
 *   returned shape is unchanged; `stats` is simply empty.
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

module.exports = { loadLibraryPage, shapeDealSummary };
