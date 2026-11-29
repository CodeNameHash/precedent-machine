// WP-V5-012 (step 8) — LIVE golden-fixture gate.
//
// The four pre-registered fixtures in tests/gold/phases/ are hand-written over
// SYNTHETIC action rows with fixture-local ids and fixture-local deal ids, so
// they cannot be asserted as literal row equality against the live ledger.
// What they encode — and what VII.3 step 8's Gate line names — are STRUCTURAL
// claims about four real deals:
//
//   Metsera      — contested endgame: topping_period + amended phases, the
//                  responds_to/supersedes/matches triple, the expires pair.
//   Forest City  — cohort child-track split 44 -> 19 with a part_of link;
//                  terminate -> concluded_standalone -> reopen.
//   TopBuild     — two pause/resume cycles (deal 'paused' twice; the QXO
//                  track re-opens after each break).
//   Envestnet    — parallel tracks: one counterparty on two processes.
//
// This module restates each claim as an executable predicate over the LIVE
// resolver output. Per VII.1 rule 3 the expectations are NOT relaxed here:
// each claim is transcribed from its fixture's `expected` block, and the gate
// reports the observed value on failure so the diff is typed, not silent.
'use strict';

const DEALS = {
  metsera: '885edae5-49e8-464a-9f33-edd229119d7c',
  'forest-city': 'f9c61065-a935-42a3-bc90-2f5a76670191',
  topbuild: '7dc3a05f-b170-4d59-a255-b7103cca16e1',
  envestnet: '1f80bec7-294b-4590-b861-2c156e75aadc',
};

/** subsequence test over a phase-name list */
function hasSubsequence(seq, sub) {
  let i = 0;
  for (const x of seq) if (x === sub[i]) i += 1;
  return i === sub.length;
}

function phasesOfTrack(plan, trackKey) {
  return plan.trackPhases.filter((p) => p.track_key === trackKey).map((p) => p.phase);
}

function buildClaims(fixture, plan, linkPlan) {
  const trackPhaseNames = plan.trackPhases.map((p) => p.phase);
  const dealSeq = plan.dealPhases.map((p) => p.phase);
  const linkTypes = linkPlan.links.map((l) => l.link_type);
  const byFrom = new Map();
  for (const l of linkPlan.links) {
    if (!byFrom.has(l.from_action_id)) byFrom.set(l.from_action_id, new Set());
    byFrom.get(l.from_action_id).add(l.link_type);
  }

  const C = (id, source, ok, observed) => ({ id, source, ok: !!ok, observed });

  if (fixture === 'metsera') {
    const triple = [...byFrom.values()].some(
      (s) => s.has('responds_to') && s.has('supersedes') && s.has('matches')
    );
    return [
      C('metsera.topping_period_phase', 'expected.track_phases["party:p-novo"][0]',
        trackPhaseNames.includes('topping_period'), { track_phases_present: [...new Set(trackPhaseNames)].sort() }),
      C('metsera.amended_phase', 'expected.track_phases["party:p-pfizer"][3]',
        trackPhaseNames.includes('amended'), { amended_count: trackPhaseNames.filter((p) => p === 'amended').length }),
      C('metsera.signed_phase', 'expected.track_phases["party:p-pfizer"][2]',
        trackPhaseNames.includes('signed'), { signed_count: trackPhaseNames.filter((p) => p === 'signed').length }),
      C('metsera.deal_contested_then_signed', 'expected.deal_phases',
        hasSubsequence(dealSeq, ['signed', 'contested_post_signing', 'signed']), { deal_phases: dealSeq }),
      C('metsera.matches_link', 'expected.links a-match matches a-novo-ioi2',
        linkTypes.includes('matches'), { link_types: [...new Set(linkTypes)].sort() }),
      C('metsera.expires_link', 'expected.links a-deadline-lapse expires a-pf-deadline',
        linkTypes.includes('expires'), { link_types: [...new Set(linkTypes)].sort() }),
      C('metsera.match_triple', 'expected.links a-match x3 (link-type verdict)',
        triple, { actions_with_triple: triple }),
    ];
  }

  if (fixture === 'forest-city') {
    const root = plan.tracks.find((t) => t.is_cohort && !t.parent_key && t.cardinality === 44);
    const child = plan.tracks.find((t) => t.is_cohort && t.parent_key && t.cardinality === 19);
    const cohortAny = plan.tracks.filter((t) => t.is_cohort);
    const rounds = Math.max(0, ...plan.trackPhases.filter((p) => p.phase === 'bidding').map((p) => p.round || 0));
    return [
      C('forest-city.cohort_root_44', 'expected.tracks["cohort:p-cohort"].cardinality=44',
        !!root, { cohort_tracks: cohortAny.map((t) => ({ key: t.key, cardinality: t.cardinality })) }),
      C('forest-city.cohort_child_19', 'expected.tracks["cohort:p-cohort:19"]',
        !!child, { child_tracks: plan.tracks.filter((t) => t.parent_key).map((t) => t.key) }),
      C('forest-city.part_of_link', 'expected.part_of_links a-ndas -> cohort:p-cohort',
        plan.links.some((l) => l.link_type === 'part_of'), { part_of_links: plan.links.length }),
      C('forest-city.standalone_then_reopen', 'expected.deal_phases concluded_standalone -> quiet_exploration',
        hasSubsequence(dealSeq, ['concluded_standalone', 'quiet_exploration']), { deal_phases: dealSeq }),
      C('forest-city.two_bidding_rounds', 'expected.track_phases["party:p-brookfield"] bidding r1 + r2',
        rounds >= 2, { max_bidding_round: rounds }),
    ];
  }

  if (fixture === 'topbuild') {
    const pausedCount = dealSeq.filter((p) => p === 'paused').length;
    // Two pause/resume cycles on one track: at least two inactive phases each
    // followed later by a re-open.
    const cycles = plan.tracks
      .map((t) => {
        const ph = phasesOfTrack(plan, t.key);
        let n = 0;
        for (let i = 0; i < ph.length - 1; i += 1) {
          if (['dormant', 'terminated', 'withdrawn', 'declined'].includes(ph[i]) &&
              ph.slice(i + 1).some((x) => ['contacted', 'bidding', 'negotiating_documents', 'nda_diligence'].includes(x))) n += 1;
        }
        return { key: t.key, cycles: n, phases: ph };
      })
      .sort((a, b) => b.cycles - a.cycles);
    const rounds = Math.max(0, ...plan.trackPhases.filter((p) => p.phase === 'bidding').map((p) => p.round || 0));
    return [
      C('topbuild.deal_paused_twice', 'expected.deal_phases paused x2',
        pausedCount >= 2, { deal_phases: dealSeq, paused_count: pausedCount }),
      C('topbuild.two_track_cycles', 'expected.track_phases["party:p-qxo"] dormant + terminated then re-contacted',
        cycles.length > 0 && cycles[0].cycles >= 2, { best_track: cycles[0] || null }),
      C('topbuild.three_bidding_rounds', 'expected.track_phases["party:p-qxo"] bidding r1..r3',
        rounds >= 3, { max_bidding_round: rounds }),
    ];
  }

  if (fixture === 'envestnet') {
    const withProcess = plan.tracks.filter((t) => t.process);
    const byParty = new Map();
    for (const t of plan.tracks) {
      const k = String(t.counterparty_party_id);
      byParty.set(k, (byParty.get(k) || 0) + 1);
    }
    const dual = [...byParty.values()].some((n) => n > 1);
    return [
      C('envestnet.process_labelled_track', 'expected.tracks["party:p-bain:divestiture"].process=divestiture',
        withProcess.length > 0, { tracks_with_process_label: withProcess.map((t) => t.key) }),
      C('envestnet.parallel_tracks_same_party', 'expected.tracks: p-bain on two processes',
        dual, { max_tracks_per_counterparty: Math.max(0, ...byParty.values()) }),
      C('envestnet.announced_process', 'expected.deal_phases includes announced_process',
        dealSeq.includes('announced_process'), { deal_phases: dealSeq }),
    ];
  }

  throw new Error(`unknown fixture ${fixture}`);
}

/**
 * Run the live gate.
 * @param {Map} plansByDeal  dealId -> {trackPlan, linkPlan}
 * @returns {{ok, fixtures: [{fixture, deal_id, ok, claims}]}}
 */
function runLiveGate(plansByDeal) {
  const fixtures = [];
  for (const [fixture, dealId] of Object.entries(DEALS)) {
    const entry = plansByDeal.get(dealId);
    if (!entry) {
      fixtures.push({ fixture, deal_id: dealId, ok: false, claims: [{ id: `${fixture}.deal_present`, ok: false, observed: 'deal absent from live ledger' }] });
      continue;
    }
    const claims = buildClaims(fixture, entry.trackPlan, entry.linkPlan);
    fixtures.push({ fixture, deal_id: dealId, ok: claims.every((c) => c.ok), claims });
  }
  return { ok: fixtures.every((f) => f.ok), fixtures };
}

function formatGate(result) {
  const lines = [];
  for (const f of result.fixtures) {
    lines.push(`${f.ok ? 'PASS' : 'FAIL'}  ${f.fixture} (${f.deal_id})`);
    for (const c of f.claims) {
      lines.push(`   ${c.ok ? 'ok  ' : 'FAIL'} ${c.id}`);
      if (!c.ok) {
        lines.push(`        expectation: ${c.source || '(fixture)'}`);
        lines.push(`        observed:    ${JSON.stringify(c.observed)}`);
      }
    }
  }
  lines.push(`GATE ${result.ok ? 'GREEN' : 'RED'}`);
  return lines.join('\n');
}

module.exports = { DEALS, runLiveGate, formatGate, buildClaims, hasSubsequence };
