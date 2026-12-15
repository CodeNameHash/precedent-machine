// WP-V5-015 (step 13) — as-of resolution through release watermarks.
//
// REBUILD-ROADMAP II.8 (binding): "Releases are rows, not stamps:
// releases(release_id, …, deal_watermarks jsonb) — deal_watermarks maps each
// deal to the max l2_revision included. As-of = revisions ≤ watermark. Query
// executors read L2 through the active release's watermark, so a post-publish
// resolver run cannot drift a release-stamped result."
//
// Default is live head: no rewind, and L3 lookups use the newest release row
// (L3 tables are release-keyed by construction, II.7).

'use strict';

const { encodeInList } = require('./rest');

const RELEASE_COLS = 'release_id,created_at,publish_run_ids,vocab_version_id,extractor_versions,deal_watermarks';

// Rows per l2_revisions `in.()` filter. Bounded so a wide per-deal candidate
// set (as-of mode fetches every row in the deal, not just live matches) still
// costs ONE request per chunk rather than one per row.
const REVISION_ID_CHUNK = 100;

/**
 * @typedef {object} ResolvedRelease
 * @property {string|null} release_id     release used for L3 reads
 * @property {string|null} vocab_version
 * @property {string[]} extractor_versions
 * @property {object} deal_watermarks     deal_id -> max l2_revisions.id
 * @property {'release'|'live_head'} as_of
 * @property {boolean} watermark_applied  true only for an explicit release
 */

/**
 * Resolve the release context for a query.
 * @param {object} client SupabaseRest-like ({selectAll, count})
 * @param {string|null} releaseId
 * @returns {Promise<ResolvedRelease>}
 */
async function resolveRelease(client, releaseId) {
  if (releaseId) {
    const rows = await client.selectAll('releases', `release_id=eq.${encodeURIComponent(releaseId)}&select=${RELEASE_COLS}`);
    if (!rows.length) {
      const err = /** @type {Error & {code?: string}} */ (new Error(`query-exec: release ${releaseId} not found`));
      err.code = 'RELEASE_NOT_FOUND';
      throw err;
    }
    const r = rows[0];
    return {
      release_id: r.release_id,
      vocab_version: r.vocab_version_id ?? null,
      extractor_versions: r.extractor_versions || [],
      deal_watermarks: r.deal_watermarks || {},
      as_of: 'release',
      watermark_applied: true,
    };
  }
  const rows = await client.selectAll('releases', `select=${RELEASE_COLS}&order=created_at.desc&limit=1`);
  const r = rows[0];
  return {
    release_id: r ? r.release_id : null,
    vocab_version: r ? r.vocab_version_id ?? null : null,
    extractor_versions: r ? r.extractor_versions || [] : [],
    deal_watermarks: r ? r.deal_watermarks || {} : {},
    as_of: 'live_head',
    watermark_applied: false,
  };
}

/** PostgREST filter pinning an L3 table to the release, or null at live head
 *  with no releases at all. */
function releaseFilter(release) {
  return release.release_id ? `release_id=eq.${encodeURIComponent(release.release_id)}` : null;
}

/** Deals visible under this release (empty ⇒ no restriction, live head). */
function releaseDealIds(release) {
  if (!release.watermark_applied) return null;
  return Object.keys(release.deal_watermarks || {});
}

// l2_revisions.table_name is a closed check-list; only these L2 tables can be
// rewound. Anything else is served live and disclosed as such.
const REWINDABLE = new Set([
  'actions',
  'action_participants',
  'positions',
  'postures',
  'action_links',
  'tracks',
  'party_relationships',
  'deals_local',
]);

/**
 * Rewind live L2 rows to their state as-of the release watermark.
 *
 * Returns the as-of row set plus typed disclosures: rows that did not exist at
 * the watermark are EXCLUDED (never silently served), rows with no revision
 * history at all are kept and graded `pre-ledger` (II.8 chain_exception —
 * visible, tolerated, counted).
 *
 * @param {object} client
 * @param {string} table l2_revisions.table_name
 * @param {Array<object>} rows live rows (each with id + deal id resolver)
 * @param {ResolvedRelease} release
 * @param {(row: object) => string|null} dealIdOf
 * @returns {Promise<{rows: Array, rewound: string[], excluded: Array, chain_exceptions: string[]}>}
 */
async function applyWatermark(client, table, rows, release, dealIdOf) {
  if (!release.watermark_applied || !rows.length) {
    return { rows, rewound: [], excluded: [], chain_exceptions: [] };
  }
  if (!REWINDABLE.has(table)) {
    // Derived/serving tables are release-keyed, not revisioned (II.7).
    return { rows, rewound: [], excluded: [], chain_exceptions: [] };
  }

  const watermarks = release.deal_watermarks || {};
  const excluded = [];
  const inRelease = [];
  for (const row of rows) {
    const dealId = dealIdOf(row);
    if (dealId === null || !(dealId in watermarks)) {
      excluded.push({ id: row.id, deal_id: dealId, reason: 'deal_not_in_release' });
      continue;
    }
    inRelease.push(row);
  }
  if (!inRelease.length) return { rows: [], rewound: [], excluded, chain_exceptions: [] };

  // Batch the revision fetch per candidate cohort, chunked so the `in.()`
  // filter cannot overflow PostgREST's echoed query header. One call per
  // ~100 rows — never N+1 per row.
  const ids = inRelease.map((r) => String(r.id));
  const revs = [];
  for (let i = 0; i < ids.length; i += REVISION_ID_CHUNK) {
    const chunk = ids.slice(i, i + REVISION_ID_CHUNK);
    revs.push(
      ...(await client.selectAll(
        'l2_revisions',
        `table_name=eq.${encodeURIComponent(table)}&row_id=${encodeInList(chunk)}` +
          `&select=id,row_id,row_version,row&order=id.asc`
      ))
    );
  }
  const byRow = new Map();
  for (const rev of revs) {
    const list = byRow.get(rev.row_id) || [];
    list.push(rev);
    byRow.set(rev.row_id, list);
  }

  const out = [];
  const rewound = [];
  const chainExceptions = [];
  for (const row of inRelease) {
    const dealId = dealIdOf(row);
    const wm = Number(watermarks[dealId]);
    const history = byRow.get(String(row.id)) || [];
    if (!history.length) {
      // No revision history: pre-ledger legacy row (II.8 backfill rule). Serve
      // live, disclose the exception — never drop, never pretend.
      out.push(row);
      chainExceptions.push(String(row.id));
      continue;
    }
    const asOf = history.filter((h) => Number(h.id) <= wm).pop();
    if (!asOf) {
      excluded.push({ id: row.id, deal_id: dealId, reason: 'created_after_watermark' });
      continue;
    }
    const latest = history[history.length - 1];
    if (Number(latest.id) <= wm) {
      out.push(row); // live state IS the as-of state
    } else {
      out.push({ ...asOf.row, id: row.id, __as_of_row_version: asOf.row_version });
      rewound.push(String(row.id));
    }
  }
  return { rows: out, rewound, excluded, chain_exceptions: chainExceptions };
}

/**
 * Is this row live AS OF the watermark? Supersession is itself revisable, so
 * under a pinned release it must be read off the REWOUND row — a row
 * superseded after the release was cut was still live when it was published.
 */
function isLiveAsOf(row) {
  return !row.superseded_at && !row.superseded_by_id;
}

/**
 * Rewind an arbitrary set of rows (used for hop/embed rows whose mutable
 * columns feed an EXISTS predicate). Returns a Map keyed by row id.
 */
async function rewindById(client, table, rows, release, dealIdOf) {
  const wm = await applyWatermark(client, table, rows, release, dealIdOf);
  const byId = new Map();
  for (const row of wm.rows) byId.set(String(row.id), row);
  return { byId, excluded: wm.excluded, chain_exceptions: wm.chain_exceptions };
}

module.exports = {
  RELEASE_COLS,
  REVISION_ID_CHUNK,
  REWINDABLE,
  isLiveAsOf,
  rewindById,
  resolveRelease,
  releaseFilter,
  releaseDealIds,
  applyWatermark,
};
