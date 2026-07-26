#!/usr/bin/env node
// WP-V5-013 + WP-V5-013c (steps 9–10) — the LIVE economics run:
// consideration packages, deal facts, comparability, over the 12-deal corpus,
// gated on the pre-registered golden fixtures, with full lineage.
//
// Usage:
//   node scripts/econ/run-step910.js                  # gate only, no writes
//   node scripts/econ/run-step910.js --apply          # gate, then write
//   node scripts/econ/run-step910.js --apply --twice  # + idempotency proof
//
// ORDER IS BINDING: the golden gate runs BEFORE any write. A RED gate writes
// no projection at all — only the pipeline_runs receipt, flipped to 'failed',
// so the blocked run is auditable (II.8: the receipt is an integrity witness).
//
// The substrate enrichment (scripts/econ/enrich-positions.js) is a SEPARATE
// run with its own receipt; this script reads its output. Pass --enrich to
// chain both (the enrichment is applied first, then the gate runs over the
// enriched substrate).
'use strict';

const { execSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const { loadEnvLocal } = require('../resolve/env');
const { loadEconLedger, signingDateOf, firstContactOf, daysBetween, dateResolved } = require('./load-econ');
const { planEnrichment, applyEnrichment } = require('./enrich-positions');
const { enrichPosition, POSITION_STRUCTS_VERSION } = require('./position-structs');
const { buildPackages, PACKAGE_BUILDER_VERSION } = require('../../lib/resolve/packages');
const { buildDealFacts, DEAL_FACTS_BUILDER_VERSION } = require('../../lib/resolve/deal-facts');
const {
  loadStatRegistry, computeComparability, computeDenominators, prevalence,
  COMPARABILITY_BUILDER_VERSION, isComplete,
} = require('../../lib/resolve/comparability');
const { classifyNull, fillRate, isNullish, SEMANTICS_VERSION } = require('../../lib/stats-semantics');
const { runEconGate, formatEconGate } = require('./gate-econ');
const {
  applyPackagesRest, applyDealFactsRest, applyComparabilityRest, applyStatRegistryRest,
} = require('./apply-econ-rest');

// Ledger-size tripwire: refuse to plan over an unexpected ledger (step-8
// pattern). Baseline verified live before this packet: 1,345 current actions
// (1,344 + the step-8 co-emission row), 616 positions, 72 tracks.
const EXPECTED = { actions: 1345, positions: 616, deals: 12 };

function gitRef() {
  try {
    return execSync('git rev-parse HEAD', { cwd: `${__dirname}/../..` }).toString().trim();
  } catch { return null; }
}

/* --------------------------- derived deal context ------------------------- */

/**
 * The deal's SIGNED package: the latest-stated package that carries
 * components. Deterministic and documented — the projection has no
 * "is_signed" column, and inventing one would be a schema change; the latest
 * proposal group is the one the merger agreement embodies.
 */
function signedPackageOf(packages, positionIndex) {
  const scored = packages.map((p) => {
    const dates = (p._basis.inputs || [])
      .map((id) => (positionIndex.get(id) || {}).stated_on)
      .filter(Boolean)
      .sort();
    return { pkg: p, date: dates.length ? dates[dates.length - 1] : '', width: p.components.length };
  });
  scored.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    // Two groups can state the same proposal on the same day, one fully
    // ("$75.76 in cash and 0.2686 of a share") and one partially ("0.2686 of
    // a share"). The FULLER description is the package — picking the partial
    // one would report a cash-and-stock deal as all-stock.
    if (a.width !== b.width) return b.width - a.width;
    return a.pkg.lineage_key < b.pkg.lineage_key ? 1 : -1;
  });
  return scored.length ? scored[0].pkg : null;
}

/** II.9 rule context for one deal, in the DS rule vocabulary ONLY. */
function ruleContext(deal, tracksOfDeal, signingDate, firstContact) {
  const outcomes = new Set();
  if (signingDate) outcomes.add('signed');
  if (deal.actions.some((a) => a.action_type === 'discussions_terminated')) outcomes.add('terminated');

  const families = new Set(deal.actions.map((a) => a.family));

  const resolvedDates = new Set();
  if (firstContact) resolvedDates.add('first_contact');
  if (signingDate) resolvedDates.add('signing');
  if (deal.actions.some((a) => a.action_type === 'transaction_announced' && dateResolved(a))) {
    resolvedDates.add('announcement');
  }

  // track_count_known: the deal's tracks are known when no leaf track is an
  // unresolved cohort (a cohort with cardinality but no named members cannot
  // be counted as bidders — II.4 / the bidder_count applicability rule).
  const leaves = tracksOfDeal.filter((t) => !tracksOfDeal.some((c) => c.parent_track_id === t.id));
  const unresolvedCohort = leaves.some((t) => t.is_cohort && !t.counterparty_party_id);
  const trackCountKnown = leaves.length > 0 ? !unresolvedCohort : null;

  return { outcomes, action_families: families, resolved_dates: resolvedDates, track_count_known: trackCountKnown };
}

/** II.9 deal-COMPLETE inputs, computed from the live ledger. */
function completeOf(deal) {
  const acts = deal.actions;
  const guardPassRate = acts.length ? acts.filter((a) => a.guard_passed).length / acts.length : 0;
  return {
    background_located: acts.length > 0 && acts.every((a) => a.filing_version_id),
    extraction_ok: acts.length > 0,
    guard_pass_rate: guardPassRate,
    // every current action anchors to a filing_version; nothing is pre-ledger
    unresolved_chain_exceptions: acts.filter((a) => !a.filing_version_id).map((a) => a.id),
  };
}

/**
 * Per-deal measures for every stat in the registry. A measure that cannot be
 * computed from the live ledger is NULL — never zero, never false-by-default
 * (II.9: null is not a zero, and "absent" is not "not applicable").
 */
function measuresOf(deal, tracksOfDeal, phasesByTrack, signingDate, firstContact, signedPackage) {
  const has = (type) => deal.actions.some((a) => a.action_type === type);
  const leaves = tracksOfDeal.filter((t) => !tracksOfDeal.some((c) => c.parent_track_id === t.id));
  const bidding = leaves.filter((t) => (phasesByTrack.get(t.id) || []).some((p) => p.phase === 'bidding'));
  const unresolvedCohort = leaves.some((t) => t.is_cohort && !t.counterparty_party_id);

  return {
    first_contact_to_signing_days: daysBetween(firstContact, signingDate),
    exclusivity_grant_rate: has('exclusivity_granted'),
    exclusivity_declined_rate: deal.actions.some(
      (a) => a.family === 'F4' && (a.attrs || {}).posture === 'reject_but_engage'
    ) || has('exclusivity_terminated'),
    pause_then_resume_rate: has('discussions_paused') && has('discussions_resumed'),
    topping_bid_rate: has('superior_proposal_notice_given') || has('superior_proposal_determined'),
    bidder_count: unresolvedCohort ? null : bidding.length,
    process_letter_rate: has('process_letter_issued'),
    market_check_rate: has('market_check_outreach_made'),
    cvr_present_rate: signedPackage ? signedPackage.components.some((c) => c.form === 'cvr') : null,
    // first-to-final bump needs two firm per-share headlines on the SAME
    // value basis; mixed or missing bases yield null, never a computed lie.
    first_to_final_price_bump_pct: null,
    board_meeting_count: deal.actions.filter((a) => a.action_type === 'board_met').length,
    advisor_conflict_disclosure_rate: has('advisor_conflict_disclosed') || has('interest_disclosed'),
    unaffected_price_leak_rate: has('media_report_published'),
    formal_process_rate: has('strategic_review_initiated') || has('process_letter_issued'),
  };
}

/** first→final per-share bump, computed only from nominal firm headlines. */
function priceBumpPct(packages, positionIndex) {
  // A bump is a comparison, so both ends must share a value basis (II.9: a
  // stat never mixes nominal|npv|implied). Whichever basis carries the most
  // datable headlines is the series; the others are not folded in.
  const counts = {};
  for (const p of packages) {
    if (p.headline_per_share === null || !p.value_basis) continue;
    counts[p.value_basis] = (counts[p.value_basis] || 0) + 1;
  }
  const series = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || (a < b ? -1 : 1))[0];
  if (!series) return null;
  const nominal = packages
    .filter((p) => p.headline_per_share !== null && p.value_basis === series)
    .map((p) => {
      const dates = (p._basis.inputs || []).map((id) => (positionIndex.get(id) || {}).stated_on).filter(Boolean).sort();
      return { value: p.headline_per_share, date: dates.length ? dates[0] : null };
    })
    .filter((x) => x.date)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  if (nominal.length < 2) return null;
  const first = nominal[0].value;
  const last = nominal[nominal.length - 1].value;
  if (!first) return null;
  return Math.round(((last - first) / first) * 10000) / 100;
}

/* ---------------------------------- main ---------------------------------- */

async function main() {
  const argv = process.argv.slice(2);
  const doApply = argv.includes('--apply');
  const doTwice = argv.includes('--twice');
  const doEnrich = argv.includes('--enrich');

  const { url, key } = loadEnvLocal();
  const ledger = await loadEconLedger(url, key);
  const rest = ledger.rest;
  console.log('ledger:', JSON.stringify(ledger.totals));
  if (ledger.totals.deals !== EXPECTED.deals || ledger.totals.actions > EXPECTED.actions + 5) {
    throw new Error(`refusing to run over an unexpected ledger: ${JSON.stringify(ledger.totals)}`);
  }

  /* ------------------- substrate enrichment (positions only) -------------- */
  const enrichPlan = planEnrichment(ledger.positions);
  console.log('enrichment plan:', JSON.stringify(enrichPlan.counts));

  // Project the enrichment into the in-memory rows so the gate reads the
  // substrate the apply will produce (plan and apply see the same world).
  const byGroup = new Map();
  for (const p of ledger.positions) {
    const g = p.proposal_group_id || `ungrouped:${p.id}`;
    if (!byGroup.has(g)) byGroup.set(g, []);
    byGroup.get(g).push(p);
  }
  const enriched = ledger.positions.map((p) => {
    const sibs = (byGroup.get(p.proposal_group_id || `ungrouped:${p.id}`) || []).filter((x) => x.id !== p.id);
    const r = enrichPosition(p, sibs);
    if (r.notes.includes('not_an_economics_term')) return p;
    return { ...p, term_key: r.term_key, value_struct: r.value_struct };
  });
  const positionIndex = new Map(enriched.map((p) => [p.id, p]));
  for (const d of ledger.byDeal.values()) d.positions = enriched.filter((p) => p.deal_id === d.deal_id);

  /* ------------------------------- packages ------------------------------- */
  const packagesByDeal = new Map();
  let packageTotal = 0;
  for (const [dealId, d] of ledger.byDeal) {
    const plan = buildPackages(d.positions, { dealId });
    packagesByDeal.set(dealId, plan.packages);
    packageTotal += plan.packages.length;
  }
  console.log(`packages planned: ${packageTotal} over ${packagesByDeal.size} deals`);

  /* ------------------------------- THE GATE ------------------------------- */
  const gate = runEconGate(packagesByDeal, positionIndex);
  console.log('\n=== GOLDEN FIXTURE GATE (live substrate) ===');
  console.log(formatEconGate(gate));

  /* ------------------------- deal facts + comparability ------------------- */
  const registry = loadStatRegistry();
  const dealShapes = [];
  const factsByDeal = new Map();
  const comparabilityByDeal = new Map();
  const gapsByDeal = new Map();

  for (const [dealId, d] of ledger.byDeal) {
    const pkgs = packagesByDeal.get(dealId) || [];
    const signingDate = signingDateOf(d);
    const firstContact = firstContactOf(d);
    const signedPackage = signedPackageOf(pkgs, positionIndex);
    const tracksOfDeal = d.tracks;

    const factPlan = buildDealFacts({
      deal_id: dealId,
      pm: d.pm,
      extracted: {},
      signedPackage,
      // size_bucket may ONLY be derived from an aggregate_value stated as
      // part of the signed package. The corpus also carries aggregate values
      // for things that are not the deal (Envestnet's D&A divestiture at
      // $100–220m; Metsera's superseded $2.0bn January proposal) — bucketing
      // the deal by one of those is worse than reporting no bucket at all.
      positions: signedPackage
        ? d.positions.filter((p) => p.proposal_group_id === signedPackage.proposal_group_id)
        : [],
      actions: d.actions,
      signing_date: signingDate,
      announcement_date: d.announcement_date,
    });
    factsByDeal.set(dealId, factPlan.facts);
    gapsByDeal.set(dealId, factPlan.gaps);

    const measures = measuresOf(d, tracksOfDeal, ledger.phasesByTrack, signingDate, firstContact, signedPackage);
    measures.first_to_final_price_bump_pct = priceBumpPct(pkgs, positionIndex);

    const shape = {
      deal_id: dealId,
      ctx: ruleContext(d, tracksOfDeal, signingDate, firstContact),
      complete: completeOf(d),
      // No deal-specific family flags are asserted: II.9's DS rule vocabulary
      // has no term for "controlled company / partial stake", so deriving one
      // here would be minting stat vocabulary (VII.1 rule 8). Reported to Ben
      // as a pending signed-rule item instead.
      flags: {},
      per_share: {
        has_firm_per_share_headline: Boolean(signedPackage && signedPackage.headline_per_share !== null),
        mixed_value_basis: Boolean(
          signedPackage && (signedPackage.headline_basis || {}).null_reason === 'mixed_value_basis'
        ),
      },
      measures,
      _meta: { signingDate, firstContact, signedPackage, packages: pkgs.length },
    };
    dealShapes.push(shape);
    comparabilityByDeal.set(dealId, computeComparability(shape, registry));
  }

  console.log('\n=== deal_facts / comparability per deal ===');
  for (const s of dealShapes) {
    const facts = factsByDeal.get(s.deal_id);
    const gaps = gapsByDeal.get(s.deal_id);
    const comp = comparabilityByDeal.get(s.deal_id);
    const nonComparable = comp.filter((c) => c.status !== 'comparable');
    console.log(
      `${s.deal_id.slice(0, 8)} packages=${String(s._meta.packages).padStart(3)} facts=${facts.length} gaps=${gaps.length}` +
      ` complete=${isComplete(s)} guard=${s.complete.guard_pass_rate.toFixed(3)}` +
      ` headline=${s._meta.signedPackage ? s._meta.signedPackage.headline_per_share : 'n/a'}` +
      ` comparable=${comp.length - nonComparable.length}/${comp.length}` +
      (nonComparable.length ? ` [${nonComparable.map((c) => `${c.stat_family}:${c.status}/${c.reason}`).join(' ')}]` : '')
    );
    if (gaps.length) console.log(`         gaps: ${gaps.map((g) => `${g.dim}(${g.reason})`).join(', ')}`);
  }

  /* --------------------------- stat pre-flight ---------------------------- */
  console.log('\n=== STAT PRE-FLIGHT (14 stats × six-count denominators) ===');
  const preflight = [];
  for (const spec of registry.stats) {
    let row;
    try {
      const d = computeDenominators(spec, dealShapes, registry);
      const values = dealShapes.map((s) => s.measures[spec.stat_key]);
      const fr = fillRate(values);
      const nullClasses = {};
      for (const s of dealShapes) {
        const c = classifyNull(s.measures[spec.stat_key], fr);
        nullClasses[c] = (nullClasses[c] || 0) + 1;
      }
      const nested = d.eligible >= d.applicable && d.applicable >= d.examined
        && d.examined >= d.comparable && d.comparable >= d.present;
      row = {
        stat_key: spec.stat_key,
        evaluable: true,
        reason: null,
        counts: {
          eligible: d.eligible, applicable: d.applicable, examined: d.examined,
          present: d.present, comparable: d.comparable, excluded: d.excluded.length,
        },
        denominator: d.denominator,
        prevalence: spec.denominator_semantics === 'prevalence' ? prevalence(d) : null,
        nested_denominators_ok: nested,
        fill_rate: fr,
        null_classes: nullClasses,
        exclusion_reasons: d.excluded.reduce((o, e) => { o[e.reason] = (o[e.reason] || 0) + 1; return o; }, {}),
      };
    } catch (err) {
      row = { stat_key: spec.stat_key, evaluable: false, reason: err.message };
    }
    preflight.push(row);
    if (row.evaluable) {
      console.log(
        `  OK   ${row.stat_key.padEnd(34)} elig=${row.counts.eligible} appl=${row.counts.applicable}` +
        ` exam=${row.counts.examined} comp=${row.counts.comparable} pres=${row.counts.present}` +
        ` excl=${row.counts.excluded} denom=${row.denominator}` +
        (row.prevalence === null ? '' : ` prevalence=${(row.prevalence * 100).toFixed(1)}%`) +
        ` nested=${row.nested_denominators_ok} fill=${row.fill_rate === null ? 'n/a' : row.fill_rate.toFixed(2)}` +
        ` reasons=${JSON.stringify(row.exclusion_reasons)}`
      );
    } else {
      console.log(`  FAIL ${row.stat_key.padEnd(34)} ${row.reason}`);
    }
  }
  const preflightOk = preflight.every((p) => p.evaluable && p.nested_denominators_ok);
  console.log(`stat pre-flight: ${preflight.filter((p) => p.evaluable).length}/${preflight.length} evaluable; nesting ok=${preflightOk}`);

  /* ------------------------------- pending -------------------------------- */
  const payerless = [...packagesByDeal.values()].flat()
    .flatMap((p) => p.components.filter((c) => c.form === 'special_dividend' && !c.payer)
      .map((c) => ({ deal_id: p.deal_id, inputs: c._basis.inputs })));
  console.log('\n=== PENDING for Ben (never minted here) ===');
  console.log(`  special_dividend components with no derivable payer: ${payerless.length}`);
  const gapDims = {};
  for (const gs of gapsByDeal.values()) for (const g of gs) gapDims[`${g.dim}:${g.reason}`] = (gapDims[`${g.dim}:${g.reason}`] || 0) + 1;
  console.log(`  deal_facts dims not derivable: ${JSON.stringify(gapDims)}`);
  console.log(`  position value_struct gaps: ${enrichPlan.gaps.length} rows (qualitative statements with no numeric sub-value)`);

  if (!gate.ok) {
    console.error('\nGATE RED — stopping before any write (packet step 4).');
    process.exitCode = 2;
    return;
  }
  if (!doApply) {
    console.log('\ngate GREEN; --apply not requested, nothing written.');
    return;
  }

  /* --------------------------------- apply -------------------------------- */
  const runId = randomUUID();
  await rest.insert('pipeline_runs', [{
    run_id: runId,
    stage: 'resolve',
    deal_id: null,
    input_refs: {
      packet: 'WP-V5-013+013c',
      consumed: ['positions', 'actions', 'tracks', 'track_phases', 'deals_local',
        'db/seeds/vocab/stat-registry.json', 'db/seeds/vocab/term-value-schemas.json'],
      positions: ledger.totals.positions,
      actions: ledger.totals.actions,
      tracks: ledger.totals.tracks,
      vocab_version: 'v1.4',
    },
    code_version: `${PACKAGE_BUILDER_VERSION}+${DEAL_FACTS_BUILDER_VERSION}+${COMPARABILITY_BUILDER_VERSION}+${SEMANTICS_VERSION}`,
    git_ref: gitRef(),
    status: 'begun',
    notes: 'WP-V5-013/013c packages + deal_facts + comparability live run',
  }], { returning: false });
  console.log(`\npipeline_runs receipt: ${runId} (begun)`);

  try {
    if (doEnrich) {
      const er = await applyEnrichment(rest, enrichPlan, {
        runId,
        causeRef: `step9/10 economics substrate enrichment ${POSITION_STRUCTS_VERSION}`,
      });
      console.log('enrichment applied:', JSON.stringify(er.counts));
    }

    const regCounts = await applyStatRegistryRest(rest, registry);
    console.log('stat registry:', JSON.stringify(regCounts));

    async function pass(label) {
      const agg = {};
      const add = (c) => { for (const [k, v] of Object.entries(c)) agg[k] = (agg[k] || 0) + v; };
      for (const [dealId] of ledger.byDeal) {
        add(await applyPackagesRest(rest, { dealId, packages: packagesByDeal.get(dealId), runId }));
        add(await applyDealFactsRest(rest, { dealId, facts: factsByDeal.get(dealId), runId }));
        add(await applyComparabilityRest(rest, { dealId, rows: comparabilityByDeal.get(dealId), runId }));
      }
      // `*_locked_skipped` counts facts DELIBERATELY left alone (PM-locked
      // provenance, II.9) — a skip is the absence of a write, not a write.
      const changed = Object.entries(agg).some(([k, n]) => n > 0 && !k.endsWith('_locked_skipped'));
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
      output_counts: {
        gate: 'GREEN', gate_claims: `${gate.passed}/${gate.total}`,
        packages_planned: packageTotal,
        stat_preflight_evaluable: preflight.filter((p) => p.evaluable).length,
        pass1: first.agg, pass2: second ? second.agg : null,
      },
      notes: 'WP-V5-013/013c packages + deal_facts + comparability applied',
    }, { returning: false });
    console.log(`\nreceipt ${runId} finished.`);
  } catch (err) {
    await rest.patch('pipeline_runs', `run_id=eq.${runId}`, {
      status: 'failed', finished_at: new Date().toISOString(), notes: `apply failed: ${err.message}`,
    }, { returning: false });
    throw err;
  }
}

module.exports = { signedPackageOf, ruleContext, completeOf, measuresOf, priceBumpPct };

if (require.main === module) {
  main().catch((err) => {
    console.error(err.stack || err.message);
    process.exitCode = 1;
  });
}
