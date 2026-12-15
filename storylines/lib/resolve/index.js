// Data Model v2 resolver orchestration (docs/architecture/DATA-MODEL-V2.md §4.2 + §9).
// resolveDealPure runs the resolution passes over one deal's mentions and
// returns a plan of L2 rows. Pure (no DB, no LLM); persistence lives in
// persist.js and the optional LLM assist is injected by the caller.
//
// Active passes: R1 dates (+ §9 unresolved-date escalation), R2
// canonicalization (+ recapped_in), R3 agreement lineages, R4 positions +
// postures (the approved unified model that replaced bid_terms /
// term_positions), R5 interests, R6 holdings.

const { RESOLVER_VERSION } = require('./constants');
const { resolveOccurrences } = require('./occurrences');
const { resolveAgreements } = require('./agreements');
const { resolvePositions } = require('./positions');
const { resolveInterests } = require('./interests');
const { resolveHoldings } = require('./holdings');

/** Most frequent actor for a role across a deal's mentions. */
function dominantActor(mentions, role) {
  const counts = new Map();
  for (const m of mentions) {
    for (const a of m.actors || []) {
      if (a.role !== role) continue;
      counts.set(a.actor_id, (counts.get(a.actor_id) || 0) + 1);
    }
  }
  let best = null;
  for (const [id, n] of counts) if (!best || n > best.n) best = { id, n };
  return best ? best.id : null;
}

function actorIdsForRole(mentions, role) {
  const ids = new Set();
  for (const m of mentions) {
    for (const a of m.actors || []) if (a.role === role) ids.add(a.actor_id);
  }
  return ids;
}

/**
 * Run all active resolution passes over one deal.
 * @param {{dealId: string, mentions: object[], paragraphs: object[], assist?: object}} input
 * @returns {object} plan — everything persist.js needs, plus report material.
 */
function resolveDealPure({ dealId, mentions, paragraphs, assist }) {
  // Extractor-stamped background statements (v0.4.0) never enter the
  // timeline passes; the §9 escalation inside R1/R2 may reclassify more.
  const timelineMentions = mentions.filter((m) => m.mention_kind !== 'background_statement');
  const extractorBackground = mentions
    .filter((m) => m.mention_kind === 'background_statement')
    .map((m) => ({ mention_id: m.id, reason: 'extractor_stamped' }));

  // R1 + R2 (+ §9 escalation + recapped_in)
  const { occurrences, references, flags, backgroundStatements } = resolveOccurrences({
    mentions: timelineMentions,
    paragraphs,
    assist,
  });

  // mention -> occurrence map (primary mentions and folded references alike),
  // so downstream passes date every row off the resolved graph.
  const occByKey = new Map(occurrences.map((o) => [o.key, o]));
  const occurrenceOf = new Map();
  for (const occ of occurrences) occurrenceOf.set(occ.primary_mention.id, occ);
  for (const ref of references) occurrenceOf.set(ref.mention_id, occByKey.get(ref.occurrence_key));

  // R3 — agreement lineages
  const r3 = resolveAgreements({ mentions: timelineMentions, occurrenceOf, assist });

  // R4 — positions + postures (background statements can carry positions —
  // e.g. standing dividend policy — so R4 sees ALL current mentions).
  const r4 = resolvePositions({ mentions, occurrenceOf });

  // R5 — interests
  const r5 = resolveInterests({ mentions });

  // R6 — holdings
  const r6 = resolveHoldings({
    mentions,
    targetActorId: dominantActor(mentions, 'target'),
    bidderActorIds: actorIdsForRole(mentions, 'bidder'),
  });

  return {
    dealId,
    resolverVersion: RESOLVER_VERSION,
    occurrences,
    references,
    backgroundStatements: [...extractorBackground, ...backgroundStatements],
    agreements: r3.agreements,
    positions: r4.positions,
    postures: r4.postures,
    interests: r5.interests,
    interestsExcluded: r5.excluded,
    holdings: r6.holdings,
    flags: [...flags, ...r3.flags, ...r4.flags, ...r5.flags, ...r6.flags],
  };
}

module.exports = { resolveDealPure, RESOLVER_VERSION };
