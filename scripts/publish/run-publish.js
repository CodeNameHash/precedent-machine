#!/usr/bin/env node
// WP-V5-014 (step 12) — the LIVE publish run.
//
// Usage:
//   node scripts/publish/run-publish.js                 # plan + gate only, no writes
//   node scripts/publish/run-publish.js --apply         # gate, then publish
//   node scripts/publish/run-publish.js --apply --twice # + idempotency proof
//   node scripts/publish/run-publish.js --json out.json # dump the plan report
//
// ORDER IS BINDING (step-9/10 pattern): the drill gate runs BEFORE any write.
// A RED gate writes no L3 row at all — only the pipeline_runs receipt, flipped
// to 'failed', so the blocked run is auditable (II.8: the receipt is an
// integrity witness).

'use strict';

const fs = require('node:fs');
const { execSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const { loadEnvLocal } = require('../resolve/env');
const { loadPublishLedger } = require('../../lib/publish/load');
const { planPublish, attachDrills, applyPublish, PUBLISHER_VERSION } = require('../../lib/publish');
const { checkAsOfLaw } = require('../../lib/publish/release');
const { execute } = require('../../lib/query-exec');
const { spanHash } = require('../../lib/publish/hash');
const { runUnion } = require('../../lib/query-exec/select');
const { applyWatermark } = require('../../lib/query-exec/asof');

// Ledger-size tripwire: refuse to publish over an unexpected ledger.
const EXPECTED = { deals: 12, actions_max: 1400, actions_min: 1200 };

function gitRef() {
  try {
    return execSync('git rev-parse HEAD', { cwd: `${__dirname}/../..` }).toString().trim();
  } catch {
    return null;
  }
}

/**
 * Per-concept matched / date-fuzzy counts from the concepts' COMPILED
 * PREDICATES (typed matching). text_signature is never used here — it is used
 * only by lib/publish/coverage.js, for counting.
 *
 * The pass runs PER DEAL, not corpus-wide: a corpus-wide `requires_prior`
 * selector puts every candidate action id into one `in.()` filter, and
 * PostgREST echoes the whole query back in its Content-Location header, which
 * overflows Node's 16 KB header limit. Per-deal scoping is also what serving
 * does, so this is the shape the executors are budgeted for.
 */
async function matchedByConcept(rest, concepts, release, dealIds) {
  const out = new Map();
  for (const c of concepts) {
    const matched = new Map();
    const fuzzy = new Map();
    const ir = c.compiled_predicate;
    let mode = 'none';

    if (ir && ir.select) {
      // Selector concepts: count raw union matches, uncapped. This is the
      // baseline both release verifiers compare against, so it must stay the
      // publisher's own method.
      mode = 'union';
      for (const dealId of dealIds) {
        const union = await runUnion(rest, ir.select, { release, dealIds: [dealId], path: '' });
        for (const r of union.rows) {
          if (!r.deal_id) continue;
          matched.set(r.deal_id, (matched.get(r.deal_id) || 0) + 1);
          if (r.date && (r.date.fuzzy || r.date.unresolved)) fuzzy.set(r.deal_id, (fuzzy.get(r.deal_id) || 0) + 1);
        }
      }
    } else if (ir && ir.sequence) {
      // SEQUENCE concepts have no `select` — their answer is the III.0
      // three-valued interval evaluation over ordered steps, which only the
      // executor performs. Previously they were skipped, so 4 of 21 concepts
      // published a silent 0 (the 17-vs-21 gap). They are baselined through
      // execute(), the public entry point — no executor change needed.
      //
      // II.7 pins SEQUENCE coverage to the date_fuzzy count from POSSIBLE-mode
      // evaluation, which is exactly what the envelope reports, so the fuzzy
      // figure here is the spec's own quantity rather than a row-level proxy.
      mode = 'sequence';
      for (const dealId of dealIds) {
        const res = await execute(ir, {
          client: rest,
          release_id: release.release_id || null,
          deal_ids: [dealId],
          span_hash: spanHash,
        });
        const rows = res.rows.filter((r) => r.deal_id === dealId);
        if (rows.length) matched.set(dealId, rows.length);
        const df = res.coverage && res.coverage.date_fuzzy ? res.coverage.date_fuzzy.value || 0 : 0;
        if (df) fuzzy.set(dealId, df);
      }
    }

    out.set(c.key, { matched, date_fuzzy: fuzzy, mode });
  }
  return out;
}

async function main() {
  const argv = process.argv.slice(2);
  const doApply = argv.includes('--apply');
  const doTwice = argv.includes('--twice');
  const jsonAt = argv.indexOf('--json');
  const jsonPath = jsonAt >= 0 ? argv[jsonAt + 1] : null;

  const { url, key } = loadEnvLocal();
  const t0 = Date.now();
  const ledger = await loadPublishLedger(url, key);
  const rest = ledger.rest;
  console.log(`publisher ${PUBLISHER_VERSION}`);
  console.log('ledger:', JSON.stringify(ledger.totals), `(${Date.now() - t0} ms)`);
  if (ledger.totals.deals !== EXPECTED.deals) {
    throw new Error(`refusing to publish over an unexpected ledger: ${JSON.stringify(ledger.totals)}`);
  }
  if (ledger.totals.actions > EXPECTED.actions_max || ledger.totals.actions < EXPECTED.actions_min) {
    throw new Error(`refusing to publish: action count ${ledger.totals.actions} outside the expected band`);
  }

  /* ---- II.8 stage receipts: a half-applied upstream run blocks publish ---- */
  const openReceipts = await rest.selectAll(
    'pipeline_runs',
    'status=neq.ok&select=run_id,stage,status,started_at,notes&order=started_at'
  );
  const halfApplied = openReceipts.filter((r) => r.status === 'begun' || r.status === 'partial');
  console.log(`open receipts: ${openReceipts.length} (blocking: ${halfApplied.length})`);
  for (const r of openReceipts) {
    console.log(`  ${r.status.padEnd(7)} ${r.stage.padEnd(10)} ${r.run_id} ${String(r.notes || '').slice(0, 90)}`);
  }
  if (halfApplied.length) {
    // II.8: "a crashed run leaves a visible `partial` receipt and its outputs
    // are excluded from publish until resolved."
    throw new Error(
      `refusing to publish: ${halfApplied.length} run(s) are begun/partial — their outputs may be half-applied`
    );
  }

  /* ---- prior clusters, for the II.7 stability contract ---- */
  const priorRows = await rest.selectAll('phrase_index', 'select=phrase_cluster_id,span_hash&order=phrase_cluster_id');
  const priorClusters = new Map();
  for (const r of priorRows) {
    if (!priorClusters.has(r.phrase_cluster_id)) priorClusters.set(r.phrase_cluster_id, []);
    if (!priorClusters.get(r.phrase_cluster_id).includes(r.span_hash)) {
      priorClusters.get(r.phrase_cluster_id).push(r.span_hash);
    }
  }
  console.log(`prior clusters: ${priorClusters.size}`);

  /* ---- concept matched counts (typed predicates only) ---- */
  const liveHead = { release_id: null, deal_watermarks: {}, watermark_applied: false, as_of: 'live_head' };
  const tMatch = Date.now();
  const dealIdsAll = ledger.deals.map((d) => d.deal_id).sort();
  const matched = await matchedByConcept(rest, ledger.concepts, liveHead, dealIdsAll);
  const modes = {};
  for (const v of matched.values()) modes[v.mode] = (modes[v.mode] || 0) + 1;
  console.log(
    `concept match pass: ${ledger.concepts.length} concepts ${JSON.stringify(modes)} (${Date.now() - tMatch} ms)`
  );
  const baselined = [...matched.values()].filter((v) => v.mode !== 'none').length;
  console.log(`  concepts with a coverage baseline: ${baselined}/${ledger.concepts.length}`);

  /* ------------------------------- the plan ------------------------------- */
  const tPlan = Date.now();
  const plan = planPublish(ledger, { priorClusters, matchedByConcept: matched });
  console.log(`plan built in ${Date.now() - tPlan} ms`);

  console.log('\n=== CLUSTERING ===');
  console.log(JSON.stringify(plan.cluster_stats, null, 1));
  console.log(
    'largest groups:',
    JSON.stringify(
      [...plan.cluster_groups].sort((a, b) => b.actions - a.actions).slice(0, 8).map((g) => ({
        type: g.action_type,
        actions: g.actions,
        spans: g.distinct_spans,
        clusters: g.clusters,
        largest: g.largest,
      }))
    )
  );

  /* --------------------------- the drill gate ----------------------------- */
  console.log('\n=== DRILL GATE (every drill_query must reproduce its published n) ===');
  const drillReport = await attachDrills(plan, (ir, o) => execute(ir, { ...o, client: rest, span_hash: spanHash }), {
    release_id: null,
  });
  for (const d of drillReport) {
    const last = d.attempts[d.attempts.length - 1] || {};
    console.log(
      `  ${d.ok ? 'OK  ' : 'FAIL'} ${d.stat_key.padEnd(34)} n=${String(last.published_n ?? '?').padStart(3)}` +
        ` rows=${String(last.drill_rows ?? '?').padStart(3)} distinct=${String(last.drill_distinct_deals ?? '?').padStart(3)}` +
        ` shape=${d.chosen_shape || 'none'}`
    );
  }
  const drillsOk = drillReport.every((d) => d.ok);

  console.log('\n=== agg_stats ===');
  for (const s of plan.agg_stats) {
    const v = s.value;
    console.log(
      `  ${s.stat_key.padEnd(34)} value=${v.value === null ? 'null' : String(v.value)} ${v.unit.padEnd(12)}` +
        ` n=${String(s.n).padStart(2)} denom=${s.denominators.denominator}` +
        ` [e${s.denominators.eligible}/a${s.denominators.applicable}/x${s.denominators.examined}/c${s.denominators.comparable}/p${s.denominators.present}/X${s.denominators.excluded}]`
    );
  }

  console.log('\n=== coverage ===');
  console.log(`  coverage_index rows: ${plan.coverage_index.length} (open_world=${plan.excluded_counts.open_world}, guard_failed=${plan.excluded_counts.guard_failed})`);
  console.log(`  matrix: ${plan.coverage_matrix.length} cells = ${ledger.concepts.length} concepts x ${plan.deal_ids.length} deals`);
  console.log(`  totals: ${JSON.stringify(plan.coverage_summary.totals)}`);

  console.log('\n=== deal_summaries ===');
  console.log(`  ${plan.deal_summaries.length} payloads; bytes=${Buffer.byteLength(JSON.stringify(plan.deal_summaries.map((s) => s.payload)))}`);

  console.log('\n=== watermarks ===');
  console.log(`  ${Object.keys(plan.watermarks).length} deals; unattributed revisions=${plan.watermark_detail.unattributed.length}`);
  console.log(`  as-of law: ${plan.as_of_law.ok ? 'OK' : 'VIOLATED'}`);
  console.log(`  content_hash: ${plan.content_hash}`);

  if (jsonPath) {
    const { registry: _r, clusters: _c, ...report } = plan;
    fs.writeFileSync(jsonPath, JSON.stringify({ ...report, drill_report: drillReport }, null, 1));
    console.log(`\nplan report -> ${jsonPath}`);
  }

  if (!drillsOk) {
    console.error('\nDRILL GATE RED — stopping before any write (II.8: a drill that cannot reproduce its aggregate marks the release broken).');
    process.exitCode = 2;
    return;
  }
  if (!plan.as_of_law.ok) {
    console.error('\nAS-OF LAW VIOLATED — stopping before any write.');
    process.exitCode = 2;
    return;
  }
  console.log('\nGATE GREEN.');
  if (!doApply) {
    console.log('--apply not requested; nothing written.');
    return;
  }

  /* --------------------------------- apply -------------------------------- */
  const runId = randomUUID();
  const tApply = Date.now();
  const result = await applyPublish(rest, plan, { runId, gitRef: gitRef(), notes: 'WP-V5-014 L3 publish (release 1)' });
  console.log(`\napply: decision=${result.decision.action} (${result.decision.reason}) release=${result.release_id} run=${runId}`);
  console.log(`written: ${JSON.stringify(result.written)} verified=${result.verified} (${Date.now() - tApply} ms)`);

  /* ---------------------- as-of spot check (2 deals) ---------------------- */
  const release = {
    release_id: result.release_id,
    deal_watermarks: plan.watermarks,
    watermark_applied: true,
    as_of: 'release',
    vocab_version: null,
    extractor_versions: [],
  };
  const spot = plan.deal_ids.slice(0, 2);
  console.log('\n=== AS-OF SPOT CHECK (replay watermark filtering via query-exec asof) ===');
  for (const dealId of spot) {
    const live = ledger.byDeal.get(dealId).actions;
    const wmResult = await applyWatermark(rest, 'actions', live, release, (r) => r.deal_id);
    const liveIds = new Set(live.map((a) => String(a.id)));
    const asOfIds = new Set(wmResult.rows.map((a) => String(a.id)));
    const same = liveIds.size === asOfIds.size && [...liveIds].every((i) => asOfIds.has(i));
    const published = plan.phrase_index.filter((r) => r.deal_id === dealId).length;
    console.log(
      `  ${dealId} live=${liveIds.size} as_of=${asOfIds.size} identical=${same}` +
        ` rewound=${wmResult.rewound.length} excluded=${wmResult.excluded.length}` +
        ` chain_exceptions=${wmResult.chain_exceptions.length} phrase_index_rows=${published}`
    );
    if (!same) {
      console.error('  AS-OF MISMATCH: revisions ≤ watermark do not reproduce the published state.');
      process.exitCode = 3;
    }
  }
  const lawAfter = checkAsOfLaw(plan.watermarks, ledger.revisions);
  console.log(`  as-of law (all 12 deals): ${lawAfter.ok ? 'OK' : 'VIOLATED'}`);

  /* --------------------------- idempotency proof -------------------------- */
  if (doTwice) {
    console.log('\n=== IDEMPOTENCY PROOF (second publish over unchanged upstream) ===');
    const releasesBefore = await rest.count('releases', 'select=*');
    const ledger2 = await loadPublishLedger(url, key);
    const prior2 = new Map();
    const priorRows2 = await rest.selectAll('phrase_index', 'select=phrase_cluster_id,span_hash&order=phrase_cluster_id');
    for (const r of priorRows2) {
      if (!prior2.has(r.phrase_cluster_id)) prior2.set(r.phrase_cluster_id, []);
      if (!prior2.get(r.phrase_cluster_id).includes(r.span_hash)) prior2.get(r.phrase_cluster_id).push(r.span_hash);
    }
    const matched2 = await matchedByConcept(rest, ledger2.concepts, liveHead, dealIdsAll);
    const plan2 = planPublish(ledger2, { priorClusters: prior2, matchedByConcept: matched2 });
    await attachDrills(plan2, (ir, o) => execute(ir, { ...o, client: rest, span_hash: spanHash }), { release_id: null });
    console.log(`  content_hash pass-1: ${plan.content_hash}`);
    console.log(`  content_hash pass-2: ${plan2.content_hash}`);
    console.log(`  hashes identical: ${plan.content_hash === plan2.content_hash}`);

    const runId2 = randomUUID();
    const result2 = await applyPublish(rest, plan2, { runId: runId2, gitRef: gitRef(), notes: 'WP-V5-014 idempotency proof' });
    console.log(`  apply-2: decision=${result2.decision.action} (${result2.decision.reason}) release=${result2.release_id}`);
    // The invariant is that the SECOND publish adds nothing — not that the
    // corpus only ever has one release. Releases are append-only history
    // (II.8), so after a genuine upstream change the count legitimately goes
    // up by exactly the one release this run minted, and never again.
    const releasesAfter = await rest.count('releases', 'select=*');
    console.log(`  releases before idempotency pass: ${releasesBefore}; after: ${releasesAfter} (must be unchanged)`);
    console.log(`  release id unchanged: ${result2.release_id === result.release_id}`);
    const drift =
      releasesAfter !== releasesBefore ||
      result2.release_id !== result.release_id ||
      result2.decision.action !== 'noop' ||
      plan.content_hash !== plan2.content_hash;
    console.log(`  ZERO DRIFT: ${!drift}`);
    if (drift) process.exitCode = 4;
  }

  const counts = {};
  for (const t of ['phrase_index', 'agg_stats', 'coverage_index', 'deal_summaries', 'cluster_id_map', 'releases']) {
    counts[t] = await rest.count(t, 'select=*');
  }
  console.log(`\nfinal L3 counts: ${JSON.stringify(counts)}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { matchedByConcept };
