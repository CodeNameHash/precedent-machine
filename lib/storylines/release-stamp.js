// Gate-review follow-up (M2 fix) — resolve the LATEST release row dynamically
// (never hardcoded: the publisher cuts new releases independently, e.g.
// release 3 while this was being written) and build the display stamp every
// page needs: short release id, published_at, an ordinal ("release N"), and
// the as-of label. Also the single source of truth for WHICH release_id to
// pin query-exec reads to — pages must pass this release_id into execute()/
// runQuery() so serving reads through the release's watermark (II.8) instead
// of silently drifting on live_head (watermark_applied:false, which makes a
// post-publish resolver run invisible — exactly the M2 gate finding).
//
// This module only READS the releases table (via the injected client); it
// mints nothing and writes nothing.

'use strict';

/**
 * @param {object} client SupabaseRest-like ({selectAll})
 * @returns {Promise<{release_id: string|null, created_at: string|null,
 *   ordinal: number|null, total: number, as_of: 'release'|'live_head'}>}
 */
async function resolveLatestReleaseStamp(client) {
  // Small table (single digits of rows for the life of this corpus) — one
  // request, ordered ascending so array length/index doubles as the ordinal
  // without a second count query.
  const rows = await client.selectAll('releases', 'select=release_id,created_at&order=created_at.asc');
  if (!rows.length) {
    return { release_id: null, created_at: null, ordinal: null, total: 0, as_of: 'live_head' };
  }
  const latest = rows[rows.length - 1];
  return {
    release_id: latest.release_id,
    created_at: latest.created_at,
    ordinal: rows.length,
    total: rows.length,
    as_of: 'release',
  };
}

/** First 8 chars of a release uuid — enough to eyeball-distinguish, never used as a lookup key. */
function shortReleaseId(releaseId) {
  return releaseId ? String(releaseId).slice(0, 8) : null;
}

/**
 * Deterministic display label (IV.5 rule 2b — never invented prose, every
 * word traces to a typed field). Shared by TrustStrip's release row.
 */
function formatReleaseLabel(stamp) {
  if (!stamp || stamp.as_of !== 'release' || !stamp.release_id) {
    return 'as-of: live head (no release published yet — reads are unpinned)';
  }
  const short = shortReleaseId(stamp.release_id);
  const published = stamp.created_at ? new Date(stamp.created_at).toISOString().slice(0, 10) : 'unknown date';
  const ordinal = stamp.ordinal ? `release ${stamp.ordinal}` : 'release';
  return `as-of: ${ordinal} watermarks — ${short} — published ${published}`;
}

module.exports = { resolveLatestReleaseStamp, shortReleaseId, formatReleaseLabel };
