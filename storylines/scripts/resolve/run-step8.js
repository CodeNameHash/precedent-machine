#!/usr/bin/env node
// WP-V5-012 (step 8) — LIVE run: R7 track/phase builder + R8 link resolver
// over the full actions ledger, gated on the pre-registered golden fixtures.
//
// Usage:
//   node scripts/resolve/run-step8.js            # gate only, no writes
//   node scripts/resolve/run-step8.js --apply    # gate, then write if GREEN
//   node scripts/resolve/run-step8.js --apply --twice   # + idempotency proof
//
// ORDER IS BINDING (packet step 4): the golden gate runs BEFORE any write.
// A RED gate writes no resolver output at all — only the pipeline_runs stage
// receipt, flipped to 'failed', so the blocked run is auditable (II.8: the
// receipt is an integrity witness).
'use strict';

const { execSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const { loadEnvLocal } = require('./env');
const { loadLiveLedger } = require('./load-live');
const { loadPhaseTransitions, planTracks, TRACKS_RESOLVER_VERSION } = require('../../lib/resolve/tracks');
const { planLinks, LINKS_RESOLVER_VERSION } = require('../../lib/resolve/links');
const { planCoEmissions, CO_EMISSION_SPECS } = require('./co-emissions');
const { runLiveGate, formatGate } = require('./gate-live');
const { applyDealResolveRest, applyCoEmittedActionsRest } = require('./apply-tracks-rest');

// Ledger-size tripwire: refuse to plan over an unexpected ledger. The baseline
// was raised 1327 -> 1344 by the step-6/7 enrichment pass (pipeline_runs
// 66d9560e-edb4-47a4-bacc-fc0d11be69bd), which emitted 17 new actions (endgame
// types, F10 pause/resume, cohort rows). REVIEWED AND BLESSED for this packet:
// 1,344 actions / 3,429 participants verified live before the apply.
// The upper bound is the baseline plus this packet's own pre-registered
// co-emission rows, which the apply appends — without it, a post-apply re-run
// would trip its own write.
const EXPECTED_ACTIONS = Number(process.env.STEP8_EXPECTED_ACTIONS || 1344);
const LEDGER_BOUNDS = { min: EXPECTED_ACTIONS, max: EXPECTED_ACTIONS + CO_EMISSION_SPECS.length };

function gitRef() {
  try {
    return execSync('git rev-parse HEAD', { cwd: `${__dirname}/../..` }).toString().trim();
  } catch {
    return null;
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const doApply = argv.includes('--apply');
  const doTwice = argv.includes('--twice');

  const { url, key } = loadEnvLocal();
  const ledger = await loadLiveLedger(url, key, { expectTotalActions: LEDGER_BOUNDS });
  const rest = ledger.rest;
  console.log('ledger:', JSON.stringify(ledger.totals));

  const table = loadPhaseTransitions();
  console.log(`transitions ${table.doc.version}: ${table.doc.entries.length} entries`);

  /* -------------------------- co-emission fixtures ------------------------- */
  const runId = randomUUID();
  const co = planCoEmissions(ledger.actions, { runId });
  console.log(`co-emissions: resolved=${co.resolved.length} already_present=${co.already_present.length} unresolved=${co.unresolved.length} gaps=${co.gaps.length}`);
  for (const r of co.resolved) console.log('  +', JSON.stringify(r));
  for (const r of co.already_present) console.log('  =', JSON.stringify(r));
  for (const u of co.unresolved) console.log('  !', JSON.stringify(u));
  for (const g of co.gaps) console.log('  ?', JSON.stringify(g));

  // Co-emitted rows participate in the resolve pass as ordinary actions so
  // their links (concurrent_with) and phase effects are computed in one pass.
  const augmented = new Map(ledger.actionsByDeal);
  for (const a of co.actions) {
    augmented.set(a.deal_id, [...(augmented.get(a.deal_id) || []), a]);
  }

  /* ------------------------------- planning -------------------------------- */
  const plansByDeal = new Map();
  const totals = { tracks: 0, cohort_tracks: 0, child_tracks: 0, track_phases: 0, deal_phases: 0, part_of_links: 0, links: 0 };
  const linksByType = {};
  const unresolvedNotes = [];

  for (const [dealId, actions] of augmented) {
    const trackPlan = planTracks(dealId, actions, table, {
      runMeta: { runId },
      actorIndex: ledger.actorIndex,
    });
    const linkPlan = planLinks(dealId, actions, { runMeta: { runId } });
    // The pre-registered co-emission links join the R8 set.
    for (const l of co.links) {
      const from = actions.find((a) => a.id === l.from_action_id);
      if (!from) continue;
      linkPlan.links.push({ ...l, lineage_key: require('../../lib/mapping/lineage').linkLineageKey(l.from_action_ref, l.link_type, l.to_action_ref) });
      linkPlan.counts.by_type[l.link_type] = (linkPlan.counts.by_type[l.link_type] || 0) + 1;
      linkPlan.counts.links += 1;
    }
    plansByDeal.set(dealId, { trackPlan, linkPlan });
    totals.tracks += trackPlan.counts.tracks;
    totals.cohort_tracks += trackPlan.counts.cohort_tracks;
    totals.child_tracks += trackPlan.counts.child_tracks;
    totals.track_phases += trackPlan.counts.track_phases;
    totals.deal_phases += trackPlan.counts.deal_phases;
    totals.part_of_links += trackPlan.counts.part_of_links;
    totals.links += linkPlan.counts.links;
    for (const [k, v] of Object.entries(linkPlan.counts.by_type)) linksByType[k] = (linksByType[k] || 0) + v;
    unresolvedNotes.push(...trackPlan.notes.map((n) => `${dealId}: ${n}`), ...linkPlan.notes.map((n) => `${dealId}: ${n}`));
  }

  console.log('\nplanned totals:', JSON.stringify(totals));
  console.log('links by type:', JSON.stringify(linksByType));

  /* ------------------------------- the gate -------------------------------- */
  const gate = runLiveGate(plansByDeal);
  console.log('\n=== GOLDEN FIXTURE GATE (live ledger) ===');
  console.log(formatGate(gate));

  /* ------------------------------ stage receipt ---------------------------- */
  const receipt = {
    run_id: runId,
    stage: 'resolve',
    deal_id: null,
    input_refs: {
      packet: 'WP-V5-012',
      actions_ledger_rows: ledger.totals.action_rows_current,
      deals: ledger.totals.deals,
      transitions_version: table.doc.version,
      vocab_version: 'v1.4',
      consumed: ['actions', 'action_participants', 'deals_local', 'action_links', 'db/seeds/vocab/phase-transitions.json'],
    },
    code_version: `${TRACKS_RESOLVER_VERSION}+${LINKS_RESOLVER_VERSION}`,
    git_ref: gitRef(),
    status: 'begun',
    notes: 'WP-V5-012 tracks/phases/links live run',
  };
  await rest.insert('pipeline_runs', [receipt], { returning: false });
  console.log(`\npipeline_runs receipt: ${runId} (begun)`);

  if (!gate.ok) {
    await rest.patch('pipeline_runs', `run_id=eq.${runId}`, {
      status: 'failed',
      finished_at: new Date().toISOString(),
      output_counts: { ...totals, gate: 'RED', writes: 0 },
      notes:
        'WP-V5-012 STOPPED at the pre-registered golden-fixture gate — no resolver output written. ' +
        `Failing claims: ${gate.fixtures.flatMap((f) => f.claims.filter((c) => !c.ok).map((c) => c.id)).join(', ')}`,
    }, { returning: false });
    console.error('\nGATE RED — stopping before any resolver write (packet step 4). Receipt flipped to failed.');
    process.exitCode = 2;
    return;
  }

  if (!doApply) {
    await rest.patch('pipeline_runs', `run_id=eq.${runId}`, {
      status: 'ok', finished_at: new Date().toISOString(),
      output_counts: { ...totals, gate: 'GREEN', writes: 0 },
      notes: 'WP-V5-012 gate-only run (no --apply); gate GREEN',
    }, { returning: false });
    console.log('\ngate GREEN; --apply not requested, nothing written.');
    return;
  }

  /* --------------------------------- apply --------------------------------- */
  const causeRef = `step8 tracks ${TRACKS_RESOLVER_VERSION} links ${LINKS_RESOLVER_VERSION} transitions ${table.doc.version}`;
  async function pass(label) {
    const agg = {};
    let changed = false;
    // Co-emitted action rows first: action_links.from_action_id is a FK.
    const coApplied = await applyCoEmittedActionsRest(rest, co, { runId, causeRef });
    for (const [k, v] of Object.entries(coApplied.counts)) agg[k] = (agg[k] || 0) + v;
    changed = changed || Object.values(coApplied.counts).some((n) => n > 0);
    for (const [dealId, plans] of plansByDeal) {
      const r = await applyDealResolveRest(rest, { dealId, ...plans, runId, causeRef });
      for (const [k, v] of Object.entries(r.counts)) agg[k] = (agg[k] || 0) + v;
      changed = changed || r.changed;
    }
    console.log(`apply ${label}: ${JSON.stringify(agg)} changed=${changed}`);
    return { agg, changed };
  }

  const first = await pass('pass-1');
  let second = null;
  if (doTwice) {
    second = await pass('pass-2 (idempotency proof)');
    if (second.changed) console.error('IDEMPOTENCY FAILURE: second pass was not a no-op.');
  }

  await rest.patch('pipeline_runs', `run_id=eq.${runId}`, {
    status: second && second.changed ? 'partial' : 'ok',
    finished_at: new Date().toISOString(),
    output_counts: { ...totals, gate: 'GREEN', pass1: first.agg, pass2: second ? second.agg : null },
    notes: 'WP-V5-012 tracks/phases/links applied',
  }, { returning: false });
  console.log(`\nreceipt ${runId} finished.`);
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
