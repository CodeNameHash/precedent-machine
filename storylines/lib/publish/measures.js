// WP-V5-014 (step 12) — per-deal rule context, COMPLETE inputs and per-stat
// measures, computed from the live L2 ledger at publish time.
//
// II.9 is emphatic that the builder implements SIGNED specs and never
// improvises stat identities. This module therefore contains no stat
// vocabulary of its own: every entry in MEASURES is keyed by a stat_key that
// must exist in db/seeds/vocab/stat-registry.json, and a registry stat with no
// MEASURES entry is an ERROR at load time (a silently unmeasured stat would
// publish a null value with no reason, which is exactly the "aggregate lies
// politely" failure II.9 exists to prevent).
//
// The readings below are the same ones the step-10 pre-flight ran (all 14
// evaluable, nesting OK); they are restated here rather than imported because
// scripts/econ/run-step910.js is another packet's file and exports nothing.
// The publisher's reading of a signed `measure` string is its own and is
// tested; where a reading differs from the seed's prose it is called out.

'use strict';

const { isNullish } = require('../stats-semantics');
const { interval, notLaterThan } = require('../query-exec/intervals');
const { components } = require('../query-exec/select');
const { DIRECT_ONLY_LINK_TYPES } = require('../query-ir/validate');

const MEASURES_VERSION = 'publish-measures-v1.2.0';

// II.9 / stat-registry: a date is RESOLVED when the filing states or contains
// it. interval/unresolved boundaries are excluded, never guessed to a midpoint.
const RESOLVED_DATE_KINDS = new Set(['stated', 'contained']);

function dateResolved(action) {
  return Boolean(action.occurred_on) && RESOLVED_DATE_KINDS.has(action.date_kind);
}

function daysBetween(a, b) {
  if (!a || !b) return null;
  const ms = Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`);
  if (!Number.isFinite(ms)) return null;
  return Math.round(ms / 86400000);
}

/** The execution of the merger agreement, when its own date is resolved. */
function signingDateOf(deal) {
  const execs = deal.actions
    .filter((a) => a.action_type === 'document_executed' && a.agreement_type === 'merger_agreement' && dateResolved(a))
    .map((a) => a.occurred_on)
    .sort();
  return execs.length ? execs[0] : null;
}

/** Earliest F1 outreach/contact action with a resolved date. */
function firstContactOf(deal) {
  const f1 = deal.actions.filter((a) => a.family === 'F1' && dateResolved(a)).map((a) => a.occurred_on).sort();
  return f1.length ? f1[0] : null;
}

/** II.9 rule context in the DS rule vocabulary ONLY. */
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

  const leaves = tracksOfDeal.filter((t) => !tracksOfDeal.some((c) => c.parent_track_id === t.id));
  const unresolvedCohort = leaves.some((t) => t.is_cohort && !t.counterparty_party_id);
  const trackCountKnown = leaves.length > 0 ? !unresolvedCohort : null;

  return { outcomes, action_families: families, resolved_dates: resolvedDates, track_count_known: trackCountKnown };
}

/** II.9 deal-COMPLETE inputs, from the live ledger. */
function completeOf(deal) {
  const acts = deal.actions;
  const guardPassRate = acts.length ? acts.filter((a) => a.guard_passed).length / acts.length : 0;
  return {
    background_located: acts.length > 0 && acts.every((a) => a.filing_version_id),
    extraction_ok: acts.length > 0,
    guard_pass_rate: guardPassRate,
    unresolved_chain_exceptions: acts.filter((a) => !a.filing_version_id).map((a) => a.id),
  };
}

/* ------------------------------- the measures ----------------------------- */

/* --------------------- ruling A: exclusivity declined ---------------------- */

// Ben's ruling (2026-07-25, Principle-7 owner approval to change the signed
// measure): a deal counts as DECLINED when the target expressly refused
// exclusivity OR counterproposed a shorter period.
//
// That is the position substrate: an exclusivity-term position whose stance is
// `rejected` (expressly refused) or `countered` (counterproposed), gated by the
// same thread precondition the concept carries — the counter must answer a
// recorded exclusivity_requested, or a stray mention of "no exclusivity" would
// count as a refusal of a request nobody made.
//
// This MIRRORS branch 3 of the exclusivity_declined concept predicate rather
// than paraphrasing it: same term_key, same stance set, same responds_to thread
// closure, same three-valued ordering rule (provably-later fails; indeterminate
// passes, as POSSIBLE does). Re-deriving it independently is how the stat and
// the phrasebook drifted apart in the first place.
const DECLINE_TERM_KEY = 'exclusivity';
const DECLINE_STANCES = new Set(['rejected', 'countered']);
const DECLINE_LINK_TYPE = 'responds_to';
const DECLINE_PRIOR_TYPE = 'exclusivity_requested';

/** Interval for an action, as lib/query-exec/rest.js SOURCES.actions computes it. */
function actionInterval(action) {
  if (!action) return interval(null, null);
  return interval(action.date_lo ?? action.occurred_on ?? null, action.date_hi ?? action.occurred_on ?? null);
}

/**
 * The exclusivity-decline positions of one deal, under ruling A.
 *
 * @param {object} deal ledger deal ({actions, positions, links})
 * @returns {Array<object>} qualifying position rows (empty ⇒ no decline)
 */
function declinePositions(deal) {
  const candidates = (deal.positions || []).filter(
    (p) => p.term_key === DECLINE_TERM_KEY && DECLINE_STANCES.has(p.stance)
  );
  if (!candidates.length) return [];

  const actionById = new Map((deal.actions || []).map((a) => [String(a.id), a]));
  const priorIds = new Set(
    (deal.actions || []).filter((a) => a.action_type === DECLINE_PRIOR_TYPE).map((a) => String(a.id))
  );
  if (!priorIds.size) return [];

  // responds_to is not a direct-only link type, so the precondition is THREAD
  // closure (III.0 item 28) — connected components over the link graph, the
  // same helper the executor uses.
  const threadLinks = (deal.links || []).filter((l) => l.link_type === DECLINE_LINK_TYPE && l.to_action_id);
  /* istanbul ignore next — the pin is asserted, not branched on */
  if (DIRECT_ONLY_LINK_TYPES.includes(DECLINE_LINK_TYPE)) {
    throw new Error('publish/measures: responds_to became direct-only; the decline thread rule must be revisited');
  }
  const comp = components(threadLinks);
  const byComponent = new Map();
  for (const [node, cid] of comp) {
    if (!byComponent.has(cid)) byComponent.set(cid, new Set());
    byComponent.get(cid).add(node);
  }

  return candidates.filter((p) => {
    const ownerId = p.action_id === null || p.action_id === undefined ? null : String(p.action_id);
    if (!ownerId) return false;
    const cid = comp.get(ownerId);
    const reach = cid === undefined ? new Set() : byComponent.get(cid);
    const own = actionInterval(actionById.get(ownerId));
    for (const other of reach) {
      if (other === ownerId || !priorIds.has(other)) continue;
      // Conservative-inclusive with disclosure, exactly as the executor's
      // requires_prior does: true passes, 'unknown' passes, false does not.
      if (notLaterThan(actionInterval(actionById.get(other)), own) !== false) return true;
    }
    return false;
  });
}

/* ------------------------------ suppression ------------------------------- */

/**
 * Stats the publisher REFUSES to serve a number for.
 *
 * II.9 forbids the builder from re-reading a signed spec, and Principle 7
 * forbids it from minting vocabulary. When the publisher's implementation of a
 * signed `measure` and the ledger disagree badly enough that the number would
 * be WRONG rather than merely narrow, the honest move is neither to publish the
 * wrong number nor to quietly widen the spec — it is to publish an explicit
 * typed null with the reason, and let the owner rule.
 *
 * Absence is data (II.9): a suppressed stat still publishes its cohort counts
 * and its exclusion reasons. What it withholds is the numerator, the value, and
 * the drill — because all three would assert the disputed reading.
 *
 * An entry here is REMOVED, never edited around, once the spec and the measure
 * agree.
 */
const SUPPRESSED_STATS = {
  // EMPTY. exclusivity_declined_rate lived here from the M1 review (blocker B1)
  // until Ben's 2026-07-25 ruling A supplied the owner approval to change the
  // signed measure; the entry was then DELETED, which is how a suppression is
  // meant to end. The machinery — and its tests — stay: it is the general
  // mechanism for "the publisher will not serve a number it cannot stand
  // behind", and the next spec/ledger disagreement will need it.
};

function isSuppressed(statKey) {
  return Object.prototype.hasOwnProperty.call(SUPPRESSED_STATS, statKey);
}

/**
 * Each entry:
 *   value(env)     -> the deal's measure: true/false/number/null. NEVER a
 *                     zero standing in for an absence (II.9).
 *   evidence       -> {sources: [{source, action_types?}]} used to build the
 *                     drill_query. The drill is VERIFIED against the published
 *                     n at publish time; a selector that cannot reproduce it
 *                     falls back to the deal-scoped shape (publish/stats.js).
 */
const MEASURES = {
  first_contact_to_signing_days: {
    value: (e) => daysBetween(e.firstContact, e.signingDate),
    evidence: { action_types: ['document_executed'] },
  },
  exclusivity_grant_rate: {
    value: (e) => e.has('exclusivity_granted'),
    evidence: { action_types: ['exclusivity_granted'] },
  },
  exclusivity_declined_rate: {
    // Ruling A (ben/2026-07-25): expressly refused OR counterproposed a shorter
    // period. Mirrors branch 3 of the exclusivity_declined concept predicate —
    // see declinePositions() above.
    value: (e) => declinePositions(e.deal).length > 0,
    evidence: {
      selectors: [
        {
          source: 'positions',
          where: [
            { field: 'term_key', op: 'eq', value: DECLINE_TERM_KEY },
            { field: 'stance', op: 'in', value: [...DECLINE_STANCES].sort() },
          ],
          note: 'ruling A: expressly refused (rejected) or counterproposed a shorter period (countered)',
        },
      ],
    },
  },
  pause_then_resume_rate: {
    value: (e) => e.has('discussions_paused') && e.has('discussions_resumed'),
    evidence: { action_types: ['discussions_paused', 'discussions_resumed'] },
  },
  topping_bid_rate: {
    value: (e) => e.has('superior_proposal_notice_given') || e.has('superior_proposal_determined'),
    evidence: { action_types: ['superior_proposal_notice_given', 'superior_proposal_determined'] },
  },
  bidder_count: {
    // Leaf counterparty tracks that reached the bidding phase. Null — never 0
    // — when the deal carries an unresolved cohort (II.4 / the applicability
    // rule track_count_known).
    value: (e) => (e.unresolvedCohort ? null : e.biddingLeafTracks),
    evidence: { track_phases: ['bidding'] },
  },
  process_letter_rate: {
    value: (e) => e.has('process_letter_issued'),
    evidence: { action_types: ['process_letter_issued'] },
  },
  market_check_rate: {
    value: (e) => e.has('market_check_outreach_made'),
    evidence: { action_types: ['market_check_outreach_made'] },
  },
  cvr_present_rate: {
    value: (e) => (e.signedPackage ? e.signedPackage.components.some((c) => c.form === 'cvr') : null),
    evidence: { action_types: ['document_executed'] },
  },
  first_to_final_price_bump_pct: {
    value: (e) => e.priceBumpPct,
    evidence: { action_types: ['document_executed'] },
  },
  board_meeting_count: {
    value: (e) => e.deal.actions.filter((a) => a.action_type === 'board_met' || a.action_type === 'special_committee_met').length,
    evidence: { action_types: ['board_met', 'special_committee_met'] },
  },
  advisor_conflict_disclosure_rate: {
    value: (e) => e.has('advisor_conflict_disclosed') || e.has('interest_disclosed'),
    evidence: { action_types: ['advisor_conflict_disclosed', 'interest_disclosed'] },
  },
  unaffected_price_leak_rate: {
    value: (e) => e.has('media_report_published'),
    evidence: { action_types: ['media_report_published'] },
  },
  formal_process_rate: {
    value: (e) => e.has('strategic_review_initiated') || e.has('process_letter_issued'),
    evidence: { action_types: ['strategic_review_initiated', 'process_letter_issued'] },
  },
};

/**
 * first→final per-share bump, from NOMINAL firm headlines only (the stat's
 * value_basis_policy is single_basis_required:nominal).
 */
function priceBumpPct(packages, positionIndex) {
  const nominal = packages
    .filter((p) => p.headline_per_share !== null && p.value_basis === 'nominal')
    .map((p) => {
      const dates = ((p._basis && p._basis.inputs) || [])
        .map((id) => (positionIndex.get(id) || {}).stated_on)
        .filter(Boolean)
        .sort();
      return { value: Number(p.headline_per_share), date: dates.length ? dates[0] : null };
    })
    .filter((x) => x.date)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  if (nominal.length < 2) return null;
  const first = nominal[0].value;
  const last = nominal[nominal.length - 1].value;
  if (!first) return null;
  return Math.round(((last - first) / first) * 10000) / 100;
}

/**
 * Every measure for one deal.
 * @param {object} env {deal, tracksOfDeal, phasesByTrack, signingDate,
 *   firstContact, signedPackage, priceBumpPct}
 */
function measuresOf(env) {
  const leaves = env.tracksOfDeal.filter((t) => !env.tracksOfDeal.some((c) => c.parent_track_id === t.id));
  const e = {
    ...env,
    has: (type) => env.deal.actions.some((a) => a.action_type === type),
    leaves,
    unresolvedCohort: leaves.some((t) => t.is_cohort && !t.counterparty_party_id),
    biddingLeafTracks: leaves.filter((t) => (env.phasesByTrack.get(t.id) || []).some((p) => p.phase === 'bidding'))
      .length,
  };
  const out = {};
  for (const [k, m] of Object.entries(MEASURES)) out[k] = m.value(e);
  return out;
}

/** Assert every signed stat has a measure and vice versa (Principle 7). */
function assertMeasureCoverage(registry) {
  const specKeys = new Set((registry.stats || []).map((s) => s.stat_key));
  const missing = [...specKeys].filter((k) => !MEASURES[k]);
  const extra = Object.keys(MEASURES).filter((k) => !specKeys.has(k));
  if (missing.length) throw new Error(`publish/measures: signed stats with no measure: ${missing.join(', ')}`);
  if (extra.length) throw new Error(`publish/measures: measures for unsigned stats: ${extra.join(', ')}`);
  return true;
}

/** The deal's SIGNED package: latest-stated, widest group (step-9 reading). */
function signedPackageOf(packages, positionIndex) {
  const scored = packages.map((p) => {
    const dates = ((p._basis && p._basis.inputs) || [])
      .map((id) => (positionIndex.get(id) || {}).stated_on)
      .filter(Boolean)
      .sort();
    return { pkg: p, date: dates.length ? dates[dates.length - 1] : '', width: (p.components || []).length };
  });
  scored.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    if (a.width !== b.width) return b.width - a.width;
    return String(a.pkg.id) < String(b.pkg.id) ? 1 : -1;
  });
  return scored.length ? scored[0].pkg : null;
}

module.exports = {
  MEASURES_VERSION,
  DECLINE_TERM_KEY,
  DECLINE_STANCES,
  DECLINE_LINK_TYPE,
  DECLINE_PRIOR_TYPE,
  declinePositions,
  SUPPRESSED_STATS,
  isSuppressed,
  RESOLVED_DATE_KINDS,
  MEASURES,
  dateResolved,
  daysBetween,
  signingDateOf,
  firstContactOf,
  ruleContext,
  completeOf,
  measuresOf,
  priceBumpPct,
  signedPackageOf,
  assertMeasureCoverage,
  isNullish,
};
