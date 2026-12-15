#!/usr/bin/env node
// step-6/7 enrichment — OFFLINE simulator. Applies the enrichment plans to the
// cached ledger in memory, runs the same R7/R8 planners + golden gate the
// step-8 runner uses, and prints the claim verdicts. No DB access at all, so
// plans can be iterated to green before a single row is written.
'use strict';
const { loadCache, loadPlans, applyPlanInMemory, toPlannedActions } = require('./lib-plan');
const { loadPhaseTransitions, planTracks } = require('../../lib/resolve/tracks');
const { planLinks } = require('../../lib/resolve/links');
const { runLiveGate, formatGate, DEALS } = require('../resolve/gate-live');

function main() {
  const only = process.argv.slice(2).filter((a) => !a.startsWith('-'));
  const { actors, deals } = loadCache();
  const actorsByName = new Map();
  for (const a of actors) {
    if (!actorsByName.has(a.canonical_name)) actorsByName.set(a.canonical_name, []);
    actorsByName.get(a.canonical_name).push(a);
  }
  const plans = new Map(loadPlans().map((p) => [p.deal, p]));
  const table = loadPhaseTransitions();
  const plansByDeal = new Map();
  const totals = { updates: 0, participant_updates: 0, participant_inserts: 0, action_inserts: 0 };

  for (const [slug, cache] of Object.entries(deals)) {
    const plan = plans.get(slug) || { deal: slug, deal_id: cache.deal.deal_id };
    // new_actors get a deterministic placeholder id offline; the applier mints
    // the real uuid and re-resolves by name.
    const newActorIds = new Map((plan.new_actors || []).map((a) => [a.canonical_name,
      require('../../lib/mapping/lineage').deterministicUuid(`actor:${plan.deal_id}:${a.canonical_name}`)]));
    const { rows, manifest } = applyPlanInMemory(cache, plan, { actorsByName, newActorIds });
    totals.updates += manifest.action_updates.length;
    totals.participant_updates += manifest.participant_updates.length;
    totals.participant_inserts += manifest.participant_inserts.length;
    totals.action_inserts += manifest.action_inserts.length;
    // The live loader (scripts/resolve/load-live.js) selects `order=id`; the R7
    // tie-break rides on that input order, so the simulation must use it too or
    // it would prove something the live run does not reproduce.
    const acts = toPlannedActions(rows.slice().sort((a, b) => String(a.id).localeCompare(String(b.id))));
    const dealId = cache.deal.deal_id;
    const trackPlan = planTracks(dealId, acts, table, {});
    const linkPlan = planLinks(dealId, acts, {});
    plansByDeal.set(dealId, { trackPlan, linkPlan });
    if (only.length && only.includes(slug)) {
      console.log(`\n### ${slug} (${acts.length} actions)`);
      for (const t of trackPlan.tracks) {
        const ph = trackPlan.trackPhases.filter((p) => p.track_key === t.key);
        console.log(`  track ${t.key} cohort=${t.is_cohort} card=${t.cardinality} parent=${t.parent_key} process=${t.process}`);
        console.log(`    phases: ${ph.map((p) => p.phase + (p.round ? '#' + p.round : '')).join(' -> ') || '(none)'}`);
      }
      console.log(`  deal_phases: ${trackPlan.dealPhases.map((p) => p.phase).join(' -> ')}`);
      const lt = {};
      for (const l of linkPlan.links) lt[l.link_type] = (lt[l.link_type] || 0) + 1;
      console.log(`  links: ${JSON.stringify(lt)}`);
    }
  }

  console.log('\nplan totals:', JSON.stringify(totals));
  const gate = runLiveGate(plansByDeal);
  console.log('\n=== SIMULATED GOLDEN FIXTURE GATE ===');
  console.log(formatGate(gate));
  process.exitCode = gate.ok ? 0 : 2;
}
main();
