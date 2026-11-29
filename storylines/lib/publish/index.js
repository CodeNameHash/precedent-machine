// WP-V5-014 (step 12) — THE PUBLISHER.
//
// L2 (+ economics projections) -> L3 serving tables, release-stamped.
//
// Two phases, deliberately separated:
//   planPublish(ledger, opts)  — PURE. No writes, no clock, no randomness. It
//     returns every row that would be written plus the content hash the
//     idempotency contract rests on. Everything the tests assert is asserted
//     against a plan.
//   applyPublish(rest, plan, …) — the only writer. Opens a `publish`
//     pipeline_runs receipt BEFORE touching data (II.8 stage receipts), mints
//     or reuses the release, rebuilds the L3 tables, and flips the receipt to
//     ok/partial after a verify pass.
//
// L3 is rebuild-not-revise (see release.js): the schema gives L3 tables a
// release_id FK and no lineage columns, and l2_revisions.table_name does not
// admit them. The receipt chain IS the L3 lineage.

'use strict';

const { loadStatRegistry, computeComparability, isComplete } = require('../resolve/comparability');
const { buildPhraseIndex, CLUSTERER_VERSION } = require('./cluster');
const { buildAggStats, verifyDrills, STATS_VERSION } = require('./stats');
const { buildCoverageIndex, buildCoverageMatrix, summarizeMatrix, COVERAGE_VERSION } = require('./coverage');
const { buildDealSummary, SUMMARY_VERSION } = require('./summaries');
const { computeWatermarks, publishContentHash, releaseDecision, checkAsOfLaw, RELEASE_VERSION } = require('./release');
const {
  MEASURES_VERSION,
  measuresOf,
  ruleContext,
  completeOf,
  signingDateOf,
  firstContactOf,
  signedPackageOf,
  priceBumpPct,
  assertMeasureCoverage,
} = require('./measures');
const { typesByFamily } = require('./load');

const PUBLISHER_VERSION = `publish-v1.0.0(${CLUSTERER_VERSION};${STATS_VERSION};${COVERAGE_VERSION};${SUMMARY_VERSION};${MEASURES_VERSION};${RELEASE_VERSION})`;

/**
 * Plan the whole publish. Pure function of the loaded ledger.
 *
 * @param {object} ledger loadPublishLedger output
 * @param {{registry?: object, priorClusters?: Map<string,string[]>,
 *   matchedByConcept?: Map<string, object>}} [opts]
 */
function planPublish(ledger, opts = {}) {
  const registry = opts.registry || loadStatRegistry();
  assertMeasureCoverage(registry);

  const dealIds = ledger.deals.map((d) => d.deal_id).sort();
  const positionIndex = new Map(ledger.positions.map((p) => [p.id, p]));

  /* ------------------------------ deal shapes ----------------------------- */
  const dealShapes = [];
  const perDeal = new Map();
  for (const dealId of dealIds) {
    const d = ledger.byDeal.get(dealId);
    const signingDate = signingDateOf(d);
    const firstContact = firstContactOf(d);
    const signedPackage = signedPackageOf(d.packages, positionIndex);
    const measures = measuresOf({
      deal: d,
      tracksOfDeal: d.tracks,
      phasesByTrack: ledger.phasesByTrack,
      signingDate,
      firstContact,
      signedPackage,
      priceBumpPct: priceBumpPct(d.packages, positionIndex),
    });
    const shape = {
      deal_id: dealId,
      ctx: ruleContext(d, d.tracks, signingDate, firstContact),
      complete: completeOf(d),
      flags: {},
      per_share: {
        has_firm_per_share_headline: Boolean(signedPackage && signedPackage.headline_per_share !== null),
        mixed_value_basis: Boolean(
          signedPackage && (signedPackage.headline_basis || {}).null_reason === 'mixed_value_basis'
        ),
      },
      measures,
    };
    dealShapes.push(shape);
    perDeal.set(dealId, { d, shape, signingDate, firstContact, signedPackage });
  }

  /* ---------------------------- 1. phrase_index --------------------------- */
  const phrase = buildPhraseIndex(ledger.actions, {
    namesByAction: ledger.namesByAction,
    participantsByAction: ledger.participantsByAction,
    priorClusters: opts.priorClusters || null,
  });

  /* ----------------------------- 2. agg_stats ----------------------------- */
  // The II.7 exclusion counts, baked in at publish and identical for every
  // stat because they describe the CORPUS the stats were computed over.
  const excludedCounts = {
    open_world: ledger.actions.filter((a) => a.action_type === 'open_world').length,
    guard_failed: ledger.actions.filter((a) => a.guard_passed === false).length,
    date_unknown: ledger.actions.filter((a) => a.date_kind === 'unresolved' || a.date_kind === 'interval').length,
  };
  const aggStats = buildAggStats(dealShapes, registry, { excludedCounts });

  /* --------------------------- 3. coverage_index -------------------------- */
  const coverageRows = buildCoverageIndex(ledger.actions);
  const coverageMatrix = buildCoverageMatrix(
    ledger.concepts,
    coverageRows,
    opts.matchedByConcept || new Map(),
    dealIds
  );
  const coverageSummary = summarizeMatrix(coverageMatrix);

  /* --------------------------- 4. deal_summaries -------------------------- */
  const matrixByDeal = new Map(dealIds.map((d) => [d, []]));
  for (const c of coverageMatrix) matrixByDeal.get(c.deal_id).push(c);
  const coverageRowsByDeal = new Map(dealIds.map((d) => [d, []]));
  for (const r of coverageRows) coverageRowsByDeal.get(r.deal_id).push(r);

  const dealSummaries = dealIds.map((dealId) => {
    const { d, shape, signingDate, firstContact, signedPackage } = perDeal.get(dealId);
    const participantCount = d.actions.reduce(
      (n, a) => n + (ledger.participantsByAction.get(String(a.id)) || 0),
      0
    );
    return {
      deal_id: dealId,
      payload: buildDealSummary({
        deal_id: dealId,
        dealRow: d.row,
        actions: d.actions,
        positions: d.positions,
        packages: d.packages,
        signedPackage,
        facts: d.facts,
        tracks: d.tracks,
        phasesByTrack: ledger.phasesByTrack,
        dealPhases: d.deal_phases,
        links: d.links,
        participantCount,
        coverageRows: coverageRowsByDeal.get(dealId),
        coverageMatrixSlice: matrixByDeal.get(dealId),
        measures: shape.measures,
        comparability: d.comparability.length ? d.comparability : computeComparability(shape, registry),
        complete: isComplete(shape),
        signingDate,
        firstContact,
      }),
    };
  });

  /* ------------------------------ 5. release ------------------------------ */
  const wm = computeWatermarks(ledger.revisions, dealIds);

  const plan = {
    publisher_version: PUBLISHER_VERSION,
    deal_ids: dealIds,
    extractor_versions: [...new Set(ledger.actions.map((a) => a.extractor_version).filter(Boolean))].sort(),
    watermarks: wm.watermarks,
    watermark_detail: wm,
    phrase_index: phrase.rows,
    cluster_id_map: phrase.clusterMap,
    clusters: phrase.clusters,
    cluster_stats: phrase.stats,
    cluster_groups: phrase.groups,
    agg_stats: aggStats,
    coverage_index: coverageRows,
    coverage_matrix: coverageMatrix,
    coverage_summary: coverageSummary,
    deal_summaries: dealSummaries,
    deal_shapes: dealShapes,
    excluded_counts: excludedCounts,
    registry,
    as_of_law: checkAsOfLaw(wm.watermarks, ledger.revisions),
  };
  plan.content_hash = publishContentHash(plan);
  return plan;
}

/**
 * Attach + verify drill queries against live data. Separated from planPublish
 * because it is the one part of planning that must execute queries (II.8: the
 * drill is verified, never assumed).
 */
async function attachDrills(plan, execute, opts = {}) {
  const report = await verifyDrills(plan.agg_stats, execute, {
    release_id: opts.release_id || null,
    expandedTypes: typesByFamily(),
  });
  plan.drill_report = report;
  plan.content_hash = publishContentHash(plan);
  return report;
}

/* --------------------------------- apply ---------------------------------- */

const L3_TABLES = ['phrase_index', 'agg_stats', 'coverage_index', 'deal_summaries'];

/**
 * Write the plan. Idempotent: an unchanged plan against an intact active
 * release is a verified no-op and does NOT mint release 2.
 *
 * @param {object} rest SupabaseRest
 * @param {object} plan planPublish output (with drills attached)
 * @param {{runId: string, gitRef?: string|null, vocabVersionId?: string|null,
 *   force?: boolean, notes?: string}} opts
 */
async function applyPublish(rest, plan, opts) {
  const runId = opts.runId;
  if (!runId) throw new Error('publish: applyPublish requires an explicit runId');

  // ---- 1. the active release + its recorded content hash ----
  const releases = await rest.selectAll('releases', 'select=release_id,created_at,publish_run_ids,deal_watermarks&order=created_at.desc&limit=1');
  const active = releases[0] || null;
  let activeHash = null;
  if (active && (active.publish_run_ids || []).length) {
    const runs = await rest.selectAll(
      'pipeline_runs',
      `run_id=eq.${encodeURIComponent(active.publish_run_ids[active.publish_run_ids.length - 1])}&select=run_id,output_counts,status`
    );
    if (runs.length && runs[0].output_counts) activeHash = runs[0].output_counts.content_hash || null;
  }
  let rowsPresent = true;
  if (active) {
    for (const t of L3_TABLES) {
      const n = await rest.count(t, `release_id=eq.${encodeURIComponent(active.release_id)}&select=*`);
      const expected = t === 'deal_summaries' ? plan.deal_summaries.length : plan[t].length;
      if (n !== expected) rowsPresent = false;
    }
  }
  const decision = opts.force
    ? { action: 'mint', reason: 'forced' }
    : releaseDecision(activeHash, plan.content_hash, { rowsPresent });

  // ---- 2. the receipt, BEFORE any data is touched (II.8) ----
  await rest.insert(
    'pipeline_runs',
    [
      {
        run_id: runId,
        stage: 'publish',
        deal_id: null,
        input_refs: {
          packet: 'WP-V5-014',
          consumed: ['actions', 'action_participants', 'positions', 'tracks', 'track_phases', 'deal_phases', 'action_links', 'consideration_packages', 'deal_facts', 'comparability', 'concepts', 'l2_revisions'],
          deals: plan.deal_ids.length,
          active_release_id: active ? active.release_id : null,
          decision: decision.action,
        },
        code_version: plan.publisher_version,
        git_ref: opts.gitRef || null,
        vocab_version_id: opts.vocabVersionId || null,
        status: 'begun',
        notes: opts.notes || 'WP-V5-014 L3 publish',
      },
    ],
    { returning: false }
  );

  if (decision.action === 'noop') {
    await rest.patch(
      'pipeline_runs',
      `run_id=eq.${encodeURIComponent(runId)}`,
      {
        status: 'ok',
        finished_at: new Date().toISOString(),
        output_counts: {
          content_hash: plan.content_hash,
          decision: 'noop',
          release_id: active.release_id,
          written: { phrase_index: 0, agg_stats: 0, coverage_index: 0, deal_summaries: 0, cluster_id_map: 0 },
        },
        notes: `${opts.notes || 'WP-V5-014 L3 publish'} — verified no-op (unchanged upstream); release ${active.release_id} left intact`,
      },
      { returning: false }
    );
    return { decision, release_id: active.release_id, written: null, verified: true, runId };
  }

  try {
    // ---- 3. the release row (L3 rows FK to it, so it goes first) ----
    let releaseId;
    if (decision.action === 'rebuild_in_place') {
      releaseId = active.release_id;
      for (const t of L3_TABLES) await rest.delete(t, `release_id=eq.${encodeURIComponent(releaseId)}`);
      await rest.patch(
        'releases',
        `release_id=eq.${encodeURIComponent(releaseId)}`,
        {
          publish_run_ids: [...(active.publish_run_ids || []), runId],
          deal_watermarks: plan.watermarks,
        },
        { returning: false }
      );
    } else {
      const inserted = await rest.insert('releases', [
        {
          publish_run_ids: [runId],
          vocab_version_id: opts.vocabVersionId || null,
          extractor_versions: opts.extractorVersions || plan.extractor_versions || [],
          deal_watermarks: plan.watermarks,
        },
      ]);
      releaseId = inserted[0].release_id;
    }

    // ---- 4. the L3 rows ----
    const stamp = (r) => ({ ...r, release_id: releaseId, produced_by_run_id: runId });
    const written = {};

    await rest.insert('phrase_index', plan.phrase_index.map(stamp), { returning: false });
    written.phrase_index = plan.phrase_index.length;

    const aggRows = plan.agg_stats.map((r) => {
      const { _plan, _suppressed, stat_family: _f, ...rest_ } = r;
      return stamp(rest_);
    });
    await rest.insert('agg_stats', aggRows, { returning: false });
    written.agg_stats = aggRows.length;

    await rest.insert('coverage_index', plan.coverage_index.map(stamp), { returning: false });
    written.coverage_index = plan.coverage_index.length;

    await rest.insert(
      'deal_summaries',
      plan.deal_summaries.map((r) => stamp({ deal_id: r.deal_id, payload: r.payload })),
      { returning: false }
    );
    written.deal_summaries = plan.deal_summaries.length;

    if (plan.cluster_id_map.length) {
      await rest.insert(
        'cluster_id_map',
        plan.cluster_id_map.map((r) => ({ ...r, produced_by_run_id: runId })),
        { returning: false, onConflict: 'old_cluster_id,new_cluster_id', ignoreDuplicates: true }
      );
    }
    written.cluster_id_map = plan.cluster_id_map.length;

    // ---- 5. verify BEFORE the receipt flips to ok ----
    const verify = {};
    for (const t of L3_TABLES) {
      verify[t] = await rest.count(t, `release_id=eq.${encodeURIComponent(releaseId)}&select=*`);
    }
    const ok =
      verify.phrase_index === plan.phrase_index.length &&
      verify.agg_stats === plan.agg_stats.length &&
      verify.coverage_index === plan.coverage_index.length &&
      verify.deal_summaries === plan.deal_summaries.length;

    await rest.patch(
      'pipeline_runs',
      `run_id=eq.${encodeURIComponent(runId)}`,
      {
        status: ok ? 'ok' : 'partial',
        finished_at: new Date().toISOString(),
        output_counts: { content_hash: plan.content_hash, decision: decision.action, release_id: releaseId, written, verified: verify },
      },
      { returning: false }
    );

    return { decision, release_id: releaseId, written, verified: ok, verify, runId };
  } catch (err) {
    await rest.patch(
      'pipeline_runs',
      `run_id=eq.${encodeURIComponent(runId)}`,
      { status: 'failed', finished_at: new Date().toISOString(), notes: `publish failed: ${String(err.message).slice(0, 400)}` },
      { returning: false }
    );
    throw err;
  }
}

module.exports = { PUBLISHER_VERSION, L3_TABLES, planPublish, attachDrills, applyPublish };
