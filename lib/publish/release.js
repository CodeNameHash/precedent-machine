// WP-V5-014 (step 12) — release + watermark construction, and the
// idempotency contract.
//
// REBUILD-ROADMAP II.8 (binding): "Releases are rows, not stamps:
// releases(release_id, created_at, publish_run_ids[], vocab_version,
// extractor_versions[], deal_watermarks jsonb) — deal_watermarks maps each deal
// to the max l2_revision included. As-of = revisions ≤ watermark."
//
// II.7 (binding): "L3 is disposable and rebuildable from L2 — a partial publish
// run is resolved by re-running publish (idempotent), verified by its receipt."
//
// IDEMPOTENCY DESIGN. L3 rows are release-keyed, not revisioned: migration
// 202607241006 gives phrase_index/agg_stats/coverage_index/deal_summaries a
// `release_id` FK and NO row_version/lineage_key, and l2_revisions.table_name
// is a closed check-list that does not admit any L3 table. So L3 is
// TRUNCATE-AND-REBUILD by schema design, and the receipt chain (pipeline_runs
// + releases.publish_run_ids) IS its lineage — there is no revision history to
// keep and none is fabricated.
//
// Releases, by contrast, are append-only history. A re-run over unchanged
// upstream must therefore NOT mint a second release. The publisher computes a
// content hash over (watermarks + every planned L3 row) and stores it on the
// publish run's output_counts; a re-run whose hash matches the active
// release's publish run is a verified no-op.

'use strict';

const { contentHash } = require('./hash');

const RELEASE_VERSION = 'publish-release-v1.0.0';

/**
 * Max l2_revisions.id per deal — the as-of watermark (II.8).
 *
 * l2_revisions has no deal_id column; the deal is `row->>deal_id` for every
 * rewindable table except deals_local, where the row_id IS the deal id. Both
 * readings are applied, so no revision is silently unattributed.
 *
 * @param {Array<{id: number|string, table_name: string, row_id: string, deal_id: string|null}>} revisions
 * @param {string[]} dealIds every deal that must appear in the release
 * @returns {{watermarks: object, unattributed: Array, per_deal_counts: object}}
 */
function computeWatermarks(revisions, dealIds) {
  const max = new Map(dealIds.map((d) => [d, 0]));
  const counts = new Map(dealIds.map((d) => [d, 0]));
  const unattributed = [];
  for (const r of revisions) {
    const dealId = r.table_name === 'deals_local' ? r.row_id : r.deal_id;
    if (!dealId || !max.has(dealId)) {
      unattributed.push({ id: Number(r.id), table_name: r.table_name, row_id: r.row_id });
      continue;
    }
    const id = Number(r.id);
    if (id > max.get(dealId)) max.set(dealId, id);
    counts.set(dealId, counts.get(dealId) + 1);
  }
  const watermarks = {};
  for (const d of [...dealIds].sort()) watermarks[d] = max.get(d);
  return {
    watermarks,
    unattributed,
    per_deal_counts: Object.fromEntries([...counts.entries()].sort()),
  };
}

/**
 * The publish content hash: everything a release pins, in canonical form.
 * Deliberately EXCLUDES release_id, run ids and timestamps — those differ on
 * every run by construction and would defeat the no-op check.
 */
function publishContentHash(plan) {
  return contentHash({
    watermarks: plan.watermarks,
    phrase_index: plan.phrase_index.map((r) => [
      r.action_type,
      r.attr_hash,
      r.phrase_cluster_id,
      r.action_id,
      r.deal_id,
      r.span_hash,
      r.quality_score,
    ]),
    agg_stats: plan.agg_stats.map((r) => [r.stat_key, r.cohort, r.value, r.n, r.denominators, r.excluded, r.drill_query]),
    coverage_index: plan.coverage_index.map((r) => [r.deal_id, r.action_id, r.reason, r.span_text]),
    deal_summaries: plan.deal_summaries.map((r) => [r.deal_id, r.payload.payload_hash]),
    cluster_id_map: plan.cluster_id_map,
  });
}

/**
 * Decide whether this publish needs a new release.
 *
 * @param {string|null} activeHash content hash recorded by the active
 *   release's publish run (null when there is no release yet)
 * @param {string} plannedHash
 * @param {{rowsPresent: boolean}} state whether the active release's L3 rows
 *   are actually in the database (a crashed publish leaves a release with
 *   missing rows; that is NOT a no-op, it is a rebuild)
 */
function releaseDecision(activeHash, plannedHash, state = {}) {
  if (!activeHash) return { action: 'mint', reason: 'no_active_release' };
  if (activeHash !== plannedHash) return { action: 'mint', reason: 'upstream_changed' };
  if (state.rowsPresent === false) return { action: 'rebuild_in_place', reason: 'active_release_rows_missing' };
  return { action: 'noop', reason: 'unchanged_upstream' };
}

/**
 * As-of law check (II.8): under the release's own watermarks, every revision
 * that produced the published state is ≤ the watermark, and no revision above
 * it exists yet. Returns per-deal detail so a spot-check can name the deal.
 */
function checkAsOfLaw(watermarks, revisions) {
  const maxByDeal = new Map();
  for (const r of revisions) {
    const dealId = r.table_name === 'deals_local' ? r.row_id : r.deal_id;
    if (!dealId) continue;
    const id = Number(r.id);
    if (!maxByDeal.has(dealId) || id > maxByDeal.get(dealId)) maxByDeal.set(dealId, id);
  }
  const perDeal = [];
  let ok = true;
  for (const [dealId, wm] of Object.entries(watermarks)) {
    const live = maxByDeal.get(dealId) ?? 0;
    const above = live > wm;
    if (above) ok = false;
    perDeal.push({ deal_id: dealId, watermark: wm, max_live_revision: live, revisions_above_watermark: above });
  }
  perDeal.sort((a, b) => a.deal_id.localeCompare(b.deal_id));
  return { ok, per_deal: perDeal };
}

module.exports = { RELEASE_VERSION, computeWatermarks, publishContentHash, releaseDecision, checkAsOfLaw };
