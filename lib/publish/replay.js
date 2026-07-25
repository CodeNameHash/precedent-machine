// WP-V5-014 (step 12) — release replay comparison (II.8 drift invariant).
//
// Pure comparison logic, separated from the script so it is unit-testable
// without a database. `published` is what a release RECORDED at publish time
// (the per-concept coverage counts stored in its deal_summaries payloads);
// `replayed` is what the executor answers TODAY at that release's watermark.
// They must agree, cell for cell — that agreement is what "release-stamped"
// means (II.8: "a post-publish resolver run cannot drift a release-stamped
// result").

'use strict';

const REPLAY_VERSION = 'publish-replay-v1.0.0';

/**
 * Compare a release's recorded answer against its replayed answer.
 *
 * A cell present in one map and absent from the other is NOT silently skipped:
 * an absent replay cell counts as 0 (the concept answered nothing there), and
 * an absent published cell is reported as `unrecorded` rather than assumed —
 * a release published before a concept existed has nothing to be measured
 * against, and pretending otherwise would manufacture a drift report.
 *
 * @param {Map<string, number>} published `${concept_key}|${deal_id}` -> count
 * @param {Map<string, number>} replayed same keying
 * @param {{conceptFilter?: string|null}} [opts]
 */
function compareReplay(published, replayed, opts = {}) {
  const filter = opts.conceptFilter || null;
  const drifted = [];
  const unrecorded = [];
  let checked = 0;

  for (const [cell, replayedCount] of [...replayed.entries()].sort()) {
    const [conceptKey, dealId] = cell.split('|');
    if (filter && conceptKey !== filter) continue;
    if (!published.has(cell)) {
      unrecorded.push({ concept_key: conceptKey, deal_id: dealId, replayed: replayedCount });
      continue;
    }
    checked += 1;
    const publishedCount = published.get(cell);
    if (publishedCount !== replayedCount) {
      drifted.push({
        concept_key: conceptKey,
        deal_id: dealId,
        published: publishedCount,
        replayed: replayedCount,
        delta: replayedCount - publishedCount,
      });
    }
  }

  return {
    replay_version: REPLAY_VERSION,
    checked,
    stable: checked - drifted.length,
    drifted,
    unrecorded,
  };
}

/** Roll several release comparisons into one verdict. */
function summarizeReplay(results) {
  return {
    replay_version: REPLAY_VERSION,
    releases: results.length,
    releases_with_drift: results.filter((r) => r.drifted.length > 0).length,
    cells_checked: results.reduce((n, r) => n + r.checked, 0),
    cells_drifted: results.reduce((n, r) => n + r.drifted.length, 0),
    ok: results.every((r) => r.drifted.length === 0),
  };
}

module.exports = { REPLAY_VERSION, compareReplay, summarizeReplay };
