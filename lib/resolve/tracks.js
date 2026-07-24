// WP-V5-012 (step 8) — R7 track/phase builder.
// Roadmap: REBUILD-ROADMAP.md II.4 (tracks per (deal x counterparty); cohort
// tracks first-class with the child-split rule; track_phases with lo/hi
// boundary pairs and certainty {firm|fuzzy|open}; deal_phases thin derived
// overlay) and VII.3 step 8 (transition table drafted from taxonomy families,
// committed for owner review: db/seeds/vocab/phase-transitions.json).
//
// Split mirrors lib/mapping/map-corpus.js: planTracks is PURE (action rows in,
// plan out — unit-testable, no DB); emitTracksPlanSql renders the identical
// plan as idempotent SQL for application through the Supabase MCP.
//
// Input action rows use the planned-action shape map-corpus produces:
//   {id, lineage_key?, action_type, attrs, agreement_type?, date_kind,
//    occurred_on, date_lo, date_hi,
//    participants: [{party_id, role, side, cardinality, cohort_note?}]}
//
// Drafting resolutions carried here (stated in the packet report):
// - No-demotion guard: pre-signing opens are no-ops while a track is in
//   signed/amended (Metsera: the incumbent's in-window counters must not
//   demote a signed track).
// - Parallel processes: track identity adds the action's attrs.process label
//   (absent = main sale process) so Envestnet's Bain sale + divestiture
//   tracks coexist for one counterparty.
// - deal_phases has no 'amended' value: merger_agreement_amended closes
//   contested_post_signing and the deal re-enters signed.
// - 'paused' is derived: a pause/termination/close that leaves no track in an
//   active phase opens paused; the next active open closes it (reopening as
//   quiet_exploration unless the deal is announced).

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { sha256Hex, linkLineageKey, deterministicUuid } = require('../mapping/lineage');

const TRACKS_RESOLVER_VERSION = 'tracks-v1.0.0';

const TRACK_PHASES = new Set([
  'pre_contact', 'contacted', 'nda_diligence', 'bidding', 'negotiating_documents',
  'exclusive', 'dormant', 'withdrawn', 'declined', 'signed', 'topping_period',
  'amended', 'terminated',
]);
const DEAL_PHASES = new Set([
  'quiet_exploration', 'announced_process', 'paused', 'concluded_standalone',
  'signed', 'contested_post_signing',
]);
// Resting/terminal track phases: a track sitting in one of these (or with no
// open phase at all) is INACTIVE for the deal-paused derivation.
const INACTIVE_PHASES = new Set(['dormant', 'terminated', 'withdrawn', 'declined']);
// Post-signing sticky phases (no-demotion guard).
const POST_SIGNING_PHASES = new Set(['signed', 'amended']);
const PRE_SIGNING_OPENS = new Set([
  'pre_contact', 'contacted', 'nda_diligence', 'bidding', 'negotiating_documents', 'exclusive',
]);
const DEAL_EFFECTS = new Set([
  'announced_process', 'concluded_standalone', 'signed', 'contested_post_signing',
  'contested_resolves_to_signed', 'signed_ends',
]);

const CERT_RANK = { firm: 0, fuzzy: 1, open: 2 };

/* --------------------------- transition table ----------------------------- */

const SEED_PATH = path.join(__dirname, '..', '..', 'db', 'seeds', 'vocab', 'phase-transitions.json');

/** Load + index the committed transition seed. Validates shape hard. */
function loadPhaseTransitions(seedPath = SEED_PATH) {
  const doc = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
  const byType = new Map(); // action_type -> {base, qualified: []}
  for (const e of doc.entries) {
    if (!e.action_type) throw new Error('phase-transitions entry missing action_type');
    if (!['open', 'close', 'none'].includes(e.effect)) {
      throw new Error(`phase-transitions ${e.action_type}: bad effect '${e.effect}'`);
    }
    if (e.effect === 'open' && !TRACK_PHASES.has(e.phase)) {
      throw new Error(`phase-transitions ${e.action_type}: bad phase '${e.phase}'`);
    }
    if (e.deal_effect && !DEAL_EFFECTS.has(e.deal_effect)) {
      throw new Error(`phase-transitions ${e.action_type}: bad deal_effect '${e.deal_effect}'`);
    }
    let slot = byType.get(e.action_type);
    if (!slot) { slot = { base: null, qualified: [] }; byType.set(e.action_type, slot); }
    if (e.qualifiers === null || e.qualifiers === undefined) {
      if (slot.base) throw new Error(`phase-transitions ${e.action_type}: duplicate base entry`);
      slot.base = e;
    } else {
      slot.qualified.push(e);
    }
  }
  for (const [type, slot] of byType) {
    if (!slot.base) throw new Error(`phase-transitions ${type}: qualified entries without a base entry`);
  }
  return { doc, byType };
}

/** Attr lookup covering both the attrs map and first-class columns. */
function attrOf(action, key) {
  if (action.attrs && action.attrs[key] !== undefined) return action.attrs[key];
  if (action[key] !== undefined) return action[key];
  return undefined;
}

/**
 * Most-specific matching entry for an action: a qualified entry whose
 * qualifiers ALL match beats the base; among qualified matches the one with
 * the most qualifier keys wins (deterministic tie-break on JSON order).
 */
function transitionFor(action, table) {
  const slot = table.byType.get(action.action_type);
  if (!slot) return null;
  let best = slot.base;
  let bestN = 0;
  for (const q of slot.qualified) {
    const keys = Object.keys(q.qualifiers);
    if (keys.every((k) => String(attrOf(action, k)) === String(q.qualifiers[k]))) {
      if (keys.length > bestN) { best = q; bestN = keys.length; }
    }
  }
  return best;
}

/* ------------------------- three-valued boundaries ------------------------ */

/**
 * Boundary bounds for an action per II.4 three-valued semantics:
 *   stated/contained -> a point date, certainty firm
 *   interval         -> [date_lo, date_hi], certainty fuzzy
 *   unresolved       -> unknown bounds, certainty open ("never guessed")
 */
function boundsOf(action) {
  const kind = action.date_kind || 'unresolved';
  if ((kind === 'stated' || kind === 'contained') && action.occurred_on) {
    return { lo: action.occurred_on, hi: action.occurred_on, certainty: 'firm' };
  }
  if (kind === 'interval' && (action.date_lo || action.date_hi)) {
    return { lo: action.date_lo || null, hi: action.date_hi || null, certainty: 'fuzzy' };
  }
  return { lo: null, hi: null, certainty: 'open' };
}

function worstCertainty(...certs) {
  let worst = 'firm';
  for (const c of certs) if (CERT_RANK[c] > CERT_RANK[worst]) worst = c;
  return worst;
}

/** Chronological sort key; unresolved rows sort last, input order stable. */
function sortActions(actions) {
  return actions
    .map((a, idx) => ({ a, idx }))
    .sort((x, y) => {
      const dx = x.a.occurred_on || x.a.date_lo || x.a.date_hi || '9999-12-31';
      const dy = y.a.occurred_on || y.a.date_lo || y.a.date_hi || '9999-12-31';
      return dx < dy ? -1 : dx > dy ? 1 : x.idx - y.idx;
    })
    .map((x) => x.a);
}

/* ------------------------------- planner ---------------------------------- */

/* --------------------- principal-counterparty test (II.4) ------------------ */
// II.4: "one per (deal x counterparty)". Advisors, counsel, officers and other
// agents ACTING FOR a principal are not counterparties — admitting them spawns
// phantom tracks that never close, which in turn blocks the deal-level pause
// derivation (allTracksInactive never fires). Three substrate signals are
// used, in this order; none is a hardcoded party list:
//
//  1. participant role/side — `present` and `on_behalf_of` are attendance and
//     agency, never counterparty identity; a null side is unplaced; the
//     target side is the deal's own side.
//  2. participant typology label (`action_participants.cohort_note`, the
//     advisor/counsel/officer typology recovered by the step-6/7 pass) —
//     every *_financial_advisor / *_legal_counsel / *_specialty_counsel /
//     *_regular_counsel / management / director / special_committee_member /
//     financing_source / regulator / litigant / *_shareholder participant is
//     an agent of a principal. `activist` is NOT excluded: activists are
//     principals with their own track (Forest City's Starboard/Scopia).
//  3. actor kind (`actors.actor_type`) — financial_advisor, law_firm and
//     individual are never principal counterparties; the principal is the
//     company the individual acts for.
//
// Signal 3 needs actor metadata, supplied as opts.actorIndex
// (Map party_id -> {canonical_name, actor_type}). Callers without it (the
// synthetic golden fixtures) degrade to signals 1-2, which is why the
// fixtures keep passing unchanged.
//
// OFFICER-ALIAS RECOVERY (documented residual): a handful of live actors are
// mis-typed `company` while naming a natural person ("Ihsan Essaid",
// "Brad Jacobs") because actor merging never united them with the
// individual-typed short forms ("Essaid", "Mr. Jacobs"). Rather than a name
// list, these are detected structurally: an actor whose canonical name is a
// short personal-looking name whose LAST token matches the surname of an
// actor typed `individual` in the same deal is an unmerged alias of that
// person. Cleared when actor merging lands upstream; the rule is a no-op once
// no such duplicates exist.

const AGENT_TYPOLOGIES = new Set([
  'target_financial_advisor', 'bidder_financial_advisor',
  'target_legal_counsel', 'bidder_legal_counsel',
  'target_specialty_counsel', 'bidder_specialty_counsel',
  'target_regular_counsel', 'bidder_regular_counsel',
  'management', 'director', 'special_committee_member', 'officer',
  'financing_source', 'regulator', 'litigant',
  'target_shareholder', 'bidder_shareholder',
]);

const AGENT_ACTOR_TYPES = new Set(['financial_advisor', 'law_firm', 'individual']);

// Corporate-name markers: a name carrying one of these is an entity, never a
// personal alias, even if its last token collides with a surname.
const CORPORATE_MARKER_RE =
  /\b(inc|corp|corporation|co|company|llc|llp|lp|plc|ltd|limited|holdings?|group|partners?|capital|management|advisors?|associates|bank|trust|fund|technologies|industries|international|sponsor|party|parties)\b|&/i;

function surnameOf(name) {
  const tokens = String(name || '')
    .replace(/[.,]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (!tokens.length) return null;
  const last = tokens[tokens.length - 1].toLowerCase();
  return /^[a-z]{3,}$/.test(last) ? last : null;
}

/**
 * Surnames of every actor typed `individual` in the index — the recovery set
 * for mis-typed personal aliases.
 */
function buildOfficerAliasSet(actorIndex) {
  const surnames = new Set();
  if (!actorIndex) return surnames;
  for (const a of actorIndex.values()) {
    if (a && a.actor_type === 'individual') {
      const s = surnameOf(a.canonical_name);
      if (s) surnames.add(s);
    }
  }
  return surnames;
}

/**
 * UNRESOLVED COUNTERPARTY PLACEHOLDER. II.4 tracks are one per (deal x
 * counterparty), and a counterparty must be identifiable: a named entity, a
 * deal-scoped pseudonym ("Sponsor A", is_pseudonym), or an explicit cohort
 * (cardinality > 1 with a cohort note). A bare generic plural noun-phrase at
 * cardinality 1 ("certain parties", "financial sponsors") is none of those —
 * the filing never says who or how many — so minting a first-class track from
 * it asserts a counterparty that is not in evidence, and the resulting
 * never-closing phase blocks the deal-level pause derivation.
 *
 * Detected orthographically + from substrate flags, not by name: no
 * capitalised token anywhere in the canonical name (proper nouns and
 * pseudonyms always carry one), is_pseudonym false, cardinality 1.
 */
function isUnresolvedPlaceholder(actor, participant) {
  if (!actor || !actor.canonical_name) return false;
  if (actor.is_pseudonym) return false;
  if ((participant.cardinality || 1) > 1) return false;
  return !/[A-Z]/.test(String(actor.canonical_name));
}

function isOfficerAlias(actor, surnames) {
  if (!actor || !actor.canonical_name) return false;
  const name = String(actor.canonical_name);
  if (CORPORATE_MARKER_RE.test(name)) return false;
  const tokens = name.replace(/[.,]/g, ' ').split(/\s+/).filter(Boolean);
  if (tokens.length > 3) return false; // long names are entities, not people
  const s = surnameOf(name);
  return !!s && surnames.has(s);
}

/**
 * Participants that carry track identity for an action.
 * @param {object} action
 * @param {object} [ctx] {actorIndex: Map, aliasSurnames: Set, notes: Array}
 */
function trackParticipantsOf(action, ctx = {}) {
  const { actorIndex, aliasSurnames, notes } = ctx;
  return (action.participants || []).filter((p) => {
    // 1. role / side
    if (p.role === 'present' || p.role === 'on_behalf_of') return false;
    if (!p.side || p.side === 'target') return false;
    // 2. typology label
    if (p.cohort_note && AGENT_TYPOLOGIES.has(p.cohort_note)) return false;
    // 3. actor kind (+ officer-alias recovery)
    if (actorIndex) {
      const actor = actorIndex.get(p.party_id);
      if (actor && AGENT_ACTOR_TYPES.has(actor.actor_type)) return false;
      if (actor && isOfficerAlias(actor, aliasSurnames)) {
        if (notes) {
          notes.push(
            `officer alias '${actor.canonical_name}' (actor_type=${actor.actor_type}) excluded from track identity — unmerged duplicate of an individual-typed actor`
          );
        }
        return false;
      }
      if (actor && isUnresolvedPlaceholder(actor, p)) {
        if (notes) {
          notes.push(
            `unresolved counterparty placeholder '${actor.canonical_name}' excluded from track identity — no named party, no pseudonym, cardinality 1`
          );
        }
        return false;
      }
    }
    return true;
  });
}

/**
 * Non-target-side participants that are AGENTS (advisor, counsel, officer,
 * alias) rather than principals. Their acts are still acts OF a principal —
 * see the agent-side attribution rule in tracksFor.
 */
function agentSidesOf(action, ctx = {}) {
  const principals = new Set(trackParticipantsOf(action, ctx).map((p) => p.party_id));
  const sides = new Set();
  for (const p of action.participants || []) {
    if (p.role === 'present' || p.role === 'on_behalf_of') continue;
    if (!p.side || p.side === 'target') continue;
    if (principals.has(p.party_id)) continue;
    sides.add(p.side);
  }
  return sides;
}

// v1.4 registers `process_scope` (main_deal | divestiture | ...) as the
// approved dimension; `process` was this resolver's pre-seed working key. The
// seed key is authoritative, with `process` accepted as a fallback so older
// rows still resolve. `main_deal` is the DEFAULT process and therefore carries
// no label — it must land on the unsuffixed track, not a 'main_deal' sibling.
const DEFAULT_PROCESS_SCOPE = 'main_deal';

function processLabelOf(action) {
  const v = attrOf(action, 'process_scope') ?? attrOf(action, 'process');
  if (!v) return null;
  const s = String(v);
  return s === DEFAULT_PROCESS_SCOPE ? null : s;
}

/**
 * PURE R7 planner for one deal.
 * @param {string} dealId
 * @param {Array} actions - planned-action rows (see header)
 * @param {object} table - loadPhaseTransitions() result
 * @param {object} [opts] {runMeta: {runId}, actorIndex: Map(party_id -> {canonical_name, actor_type})}
 * @returns {tracks, trackPhases, dealPhases, links, counts, notes}
 */
function planTracks(dealId, actions, table, opts = {}) {
  const notes = [];
  const ordered = sortActions(actions);
  const actorIndex = opts.actorIndex || null;
  const aliasSurnames = buildOfficerAliasSet(actorIndex);
  const aliasNoted = new Set();
  const partCtx = {
    actorIndex,
    aliasSurnames,
    notes: {
      push(msg) {
        if (aliasNoted.has(msg)) return; // one note per alias, not per action
        aliasNoted.add(msg);
        notes.push(msg);
      },
    },
  };

  const tracks = new Map(); // key -> track
  const cohortRoots = new Map(); // rootKey -> track
  const partOfLinks = [];

  function mkTrack(key, fields) {
    const lineage = sha256Hex(`track|${dealId}|${key}`);
    const t = {
      key,
      id: deterministicUuid(`track:${lineage}`),
      lineage_key: lineage,
      deal_id: dealId,
      counterparty_party_id: fields.counterparty_party_id ?? null,
      is_cohort: fields.is_cohort || false,
      cardinality: fields.cardinality ?? null,
      parent_key: fields.parent_key ?? null,
      process: fields.process ?? null,
      side: fields.side ?? null,
      label: null,
      has_children: false,
      children: [],
      // phase-machine state
      current: null, // {phase, round, startAction, startBounds}
      biddingRounds: 0,
      everOpened: false,
      phases: [],
    };
    tracks.set(key, t);
    return t;
  }

  /** Resolve the track(s) an action addresses; applies the cohort split rule. */
  function tracksFor(action) {
    const out = [];
    const proc = processLabelOf(action);
    const suffix = proc ? `:${proc}` : '';
    for (const p of trackParticipantsOf(action, partCtx)) {
      const card = p.cardinality || 1;
      if (card > 1) {
        const rootKey = `cohort:${p.party_id}${suffix}`;
        let root = tracks.get(rootKey);
        if (!root) {
          root = mkTrack(rootKey, {
            counterparty_party_id: p.party_id, is_cohort: true, cardinality: card,
            process: proc, side: p.side,
          });
          root.cohort_note = p.cohort_note || null;
          out.push(root);
          continue;
        }
        if (card === root.cardinality) { out.push(root); continue; }
        // II.4 cohort split rule: part of the cohort progresses differently ->
        // spawn a child cohort track; part_of link; remainder annotated.
        const childKey = `${rootKey}:${card}`;
        let child = tracks.get(childKey);
        if (!child) {
          child = mkTrack(childKey, {
            counterparty_party_id: p.party_id, is_cohort: true, cardinality: card,
            parent_key: rootKey, process: proc, side: p.side,
          });
          child.cohort_note = p.cohort_note || null;
          root.has_children = true;
          root.children.push(child);
          partOfLinks.push({
            from_action_id: action.id,
            from_action_ref: action.lineage_key || action.id,
            link_type: 'part_of',
            target_kind: 'track',
            to_track_key: rootKey,
            confidence: 1,
          });
        }
        out.push(child);
      } else {
        const key = `party:${p.party_id}${suffix}`;
        out.push(tracks.get(key) || mkTrack(key, {
          counterparty_party_id: p.party_id, is_cohort: false, process: proc, side: p.side,
        }));
      }
    }

    // AGENT-SIDE ATTRIBUTION. An officer or advisor is not a counterparty, but
    // the act is still an act OF the principal it speaks for ("Mr. Essaid
    // called Mr. Buck to pause discussions" IS QXO pausing). Dropping such an
    // action would silently lose a phase boundary. `party_relationships` does
    // not yet carry officer-of edges, so the principal is recovered from the
    // participant's SIDE: when an action has no principal participant but has
    // agents on a non-target side, it attaches to that side's established
    // principal track — and only when that track is UNAMBIGUOUS (exactly one
    // leaf track on the side, same process). Ambiguity is noted, never guessed.
    if (!out.length) {
      for (const side of agentSidesOf(action, partCtx)) {
        const candidates = [...tracks.values()].filter(
          (t) => t.side === side && (t.process ?? null) === (proc ?? null) && !t.has_children
        );
        if (candidates.length === 1) {
          out.push(candidates[0]);
        } else if (candidates.length > 1) {
          notes.push(
            `agent-side attribution: ${action.action_type} (${action.id}) has only agent participants on side '${side}' and ${candidates.length} candidate principal tracks — not attributed (conservative)`
          );
        }
      }
    }
    return out;
  }

  function closeCurrent(track, action, bounds) {
    const cur = track.current;
    if (!cur) return;
    let endLo = bounds.lo;
    let endHi = bounds.hi;
    let cert = worstCertainty(cur.startBounds.certainty, bounds.certainty);
    // date-sanity invariant: no inverted intervals — if the closing bounds
    // precede the opening bounds, drop the end dates and mark open.
    if (cur.startBounds.lo && endHi && cur.startBounds.lo > endHi) {
      notes.push(`inverted interval suppressed on ${track.key}/${cur.phase} (start ${cur.startBounds.lo} > end ${endHi})`);
      endLo = null; endHi = null; cert = 'open';
    }
    track.phases.push({
      track_key: track.key,
      phase: cur.phase,
      round: cur.round,
      start_action_id: cur.startAction.id,
      end_action_id: action ? action.id : null,
      start_lo: cur.startBounds.lo,
      start_hi: cur.startBounds.hi,
      end_lo: endLo,
      end_hi: endHi,
      certainty: cert,
    });
    track.current = null;
  }

  function openPhase(track, phase, action, bounds) {
    if (track.current && track.current.phase === phase) return false; // same_phase_noop
    if (track.current && POST_SIGNING_PHASES.has(track.current.phase) && PRE_SIGNING_OPENS.has(phase)) {
      // no-demotion guard (Metsera incumbent counters)
      return false;
    }
    closeCurrent(track, action, bounds);
    const round = phase === 'bidding' ? ++track.biddingRounds : null;
    track.current = { phase, round, startAction: action, startBounds: bounds };
    track.everOpened = true;
    return true;
  }

  /* ---- deal overlay machine ---- */
  const dealPhases = [];
  let dealCur = null; // {phase, startAction, startBounds}
  function dealClose(action, bounds) {
    if (!dealCur) return;
    dealPhases.push({
      phase: dealCur.phase,
      start_action_id: dealCur.startAction ? dealCur.startAction.id : null,
      end_action_id: action ? action.id : null,
      start_lo: dealCur.startBounds.lo,
      start_hi: dealCur.startBounds.hi,
      end_lo: bounds ? bounds.lo : null,
      end_hi: bounds ? bounds.hi : null,
      certainty: worstCertainty(dealCur.startBounds.certainty, bounds ? bounds.certainty : 'firm'),
    });
    dealCur = null;
  }
  function dealOpen(phase, action, bounds) {
    if (dealCur && dealCur.phase === phase) return;
    dealClose(action, bounds);
    dealCur = { phase, startAction: action, startBounds: bounds };
  }
  function allTracksInactive() {
    let any = false;
    for (const t of tracks.values()) {
      if (!t.everOpened) continue; // tracks with no phase claims (e.g. activist) don't count
      any = true;
      if (t.current && !INACTIVE_PHASES.has(t.current.phase)) return false;
    }
    return any;
  }

  /* ---- main scan ---- */
  for (const action of ordered) {
    const entry = transitionFor(action, table);
    if (!entry) {
      notes.push(`no transition entry for action_type '${action.action_type}' (${action.id}) — treated as none`);
    }
    const effect = entry ? entry.effect : 'none';
    const dealEffect = entry ? entry.deal_effect || null : null;
    const bounds = boundsOf(action);
    const assigned = tracksFor(action);

    let openedActive = false;
    let inactivating = false;
    for (const track of assigned) {
      if (effect === 'open') {
        const opened = openPhase(track, entry.phase, action, bounds);
        if (opened && !INACTIVE_PHASES.has(entry.phase)) openedActive = true;
        if (INACTIVE_PHASES.has(entry.phase)) inactivating = true;
      } else if (effect === 'close') {
        closeCurrent(track, action, bounds);
        inactivating = true;
      }
    }

    /* deal overlay, in precedence order */
    if (dealEffect === 'announced_process') {
      dealOpen('announced_process', action, bounds);
      continue;
    }
    if (dealEffect === 'signed') {
      dealOpen('signed', action, bounds);
      continue;
    }
    if (dealEffect === 'contested_post_signing') {
      if (dealCur && dealCur.phase === 'signed') dealOpen('contested_post_signing', action, bounds);
      continue;
    }
    if (dealEffect === 'contested_resolves_to_signed') {
      if (dealCur && dealCur.phase === 'contested_post_signing') dealOpen('signed', action, bounds);
      continue;
    }
    if (dealEffect === 'signed_ends') {
      if (dealCur && (dealCur.phase === 'signed' || dealCur.phase === 'contested_post_signing')) {
        dealClose(action, bounds);
      }
      continue;
    }
    if (dealEffect === 'concluded_standalone') {
      dealOpen('concluded_standalone', action, bounds);
      continue;
    }
    if (openedActive) {
      if (!dealCur) {
        dealOpen('quiet_exploration', action, bounds);
      } else if (dealCur.phase === 'paused' || dealCur.phase === 'concluded_standalone') {
        // reopen: back to quiet_exploration (deal_phases has no 'reopened')
        dealOpen('quiet_exploration', action, bounds);
      }
    } else if (inactivating) {
      if (
        dealCur &&
        (dealCur.phase === 'quiet_exploration' || dealCur.phase === 'announced_process') &&
        allTracksInactive()
      ) {
        dealOpen('paused', action, bounds);
      }
    }
  }

  // flush open phases (end open-ended: null end action + bounds)
  for (const t of tracks.values()) {
    if (t.current) {
      const cur = t.current;
      t.phases.push({
        track_key: t.key,
        phase: cur.phase,
        round: cur.round,
        start_action_id: cur.startAction.id,
        end_action_id: null,
        start_lo: cur.startBounds.lo,
        start_hi: cur.startBounds.hi,
        end_lo: null,
        end_hi: null,
        certainty: cur.startBounds.certainty,
      });
      t.current = null;
    }
  }
  if (dealCur) {
    dealPhases.push({
      phase: dealCur.phase,
      start_action_id: dealCur.startAction ? dealCur.startAction.id : null,
      end_action_id: null,
      start_lo: dealCur.startBounds.lo,
      start_hi: dealCur.startBounds.hi,
      end_lo: null,
      end_hi: null,
      certainty: dealCur.startBounds.certainty,
    });
    dealCur = null;
  }

  // labels (incl. cohort remainder annotation) + parent ids
  for (const t of tracks.values()) {
    if (t.is_cohort && !t.parent_key) {
      const childSum = t.children.reduce((n, c) => n + (c.cardinality || 0), 0);
      const remainder = t.cardinality != null ? t.cardinality - childSum : null;
      t.label = `Cohort (${t.cardinality} parties${t.has_children ? `; remainder ${remainder} after child splits` : ''})`;
      t.remainder = t.has_children ? remainder : null;
    } else if (t.is_cohort) {
      t.label = `Cohort subset (${t.cardinality} of parent${t.cohort_note ? `: ${t.cohort_note}` : ''})`;
    } else {
      t.label = `Counterparty ${t.counterparty_party_id}${t.process ? ` (${t.process})` : ''}`;
    }
    t.parent_track_id = t.parent_key ? tracks.get(t.parent_key).id : null;
  }

  const trackList = [...tracks.values()].map((t) => {
    // strip machine state from the plan rows
    const { current, biddingRounds, everOpened, children, ...row } = t;
    return row;
  });
  const trackPhases = trackList.flatMap((t) => tracks.get(t.key).phases);

  // part_of link lineage keys (from-action ref x type x target track lineage)
  const links = partOfLinks.map((l) => ({
    ...l,
    to_track_lineage_key: tracks.get(l.to_track_key).lineage_key,
    to_track_id: tracks.get(l.to_track_key).id,
    lineage_key: linkLineageKey(l.from_action_ref, 'part_of', tracks.get(l.to_track_key).lineage_key),
  }));

  const leafTrackKeys = trackList.filter((t) => !t.has_children).map((t) => t.key);

  return {
    dealId,
    resolverVersion: TRACKS_RESOLVER_VERSION,
    transitionVersion: table.doc.version,
    tracks: trackList,
    trackPhases,
    dealPhases,
    links,
    leafTrackKeys,
    counts: {
      actions_in: actions.length,
      tracks: trackList.length,
      cohort_tracks: trackList.filter((t) => t.is_cohort).length,
      child_tracks: trackList.filter((t) => t.parent_key).length,
      track_phases: trackPhases.length,
      deal_phases: dealPhases.length,
      part_of_links: links.length,
    },
    notes,
    runId: opts.runMeta ? opts.runMeta.runId || null : null,
  };
}

/* ------------------------------ SQL emission ------------------------------ */

const q = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
const qb = (v) => (v === null || v === undefined ? 'null' : v ? 'true' : 'false');
const qn = (v) => (v === null || v === undefined ? 'null' : String(v));
const qj = (v) => (v === null || v === undefined ? `'{}'::jsonb` : `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`);
const CURRENT = 'superseded_by_id is null and superseded_at is null';

/**
 * Render one deal's R7 plan as idempotent SQL (Supabase-MCP-appliable;
 * mirrors lib/mapping/map-corpus.js emitPlanSql). tracks upsert on the
 * v5_tracks_lineage_current_uq partial index with l2_revisions appends
 * (tracks IS lineage/overlayable — II.6); track_phases and deal_phases are
 * DERIVED (never overlayable) and rebuild wholesale per run.
 *
 * NOTE: start/end action references must be real actions.id uuids (the plan
 * is built over persisted mapped actions).
 */
function emitTracksPlanSql(plan, { runId } = {}) {
  const run = runId || plan.runId ||
    deterministicUuid(`run:${plan.dealId}:${plan.resolverVersion}:${plan.transitionVersion}`);
  const causeRef = `track-builder ${plan.resolverVersion} transitions ${plan.transitionVersion}`;
  const out = [];
  out.push(`-- R7 tracks/phases for deal ${plan.dealId} (${plan.resolverVersion}, ${plan.transitionVersion})`);
  out.push(`-- GENERATED by lib/resolve/tracks.js emitTracksPlanSql — idempotent; safe to re-run.`);
  out.push('begin;');
  out.push('');
  out.push(
    `insert into pipeline_runs (run_id, stage, deal_id, input_refs, code_version, finished_at, status, output_counts, notes)\n` +
      `values (${q(run)}, 'resolve', ${q(plan.dealId)}, ${qj({ transitions_version: plan.transitionVersion })}, ${q(plan.resolverVersion)}, now(), 'ok', ${qj(plan.counts)}, 'track-phase-builder (sql-out)')\n` +
      `on conflict (run_id) do nothing;`
  );
  out.push('');

  // parents before children (parent_track_id FK)
  const orderedTracks = [...plan.tracks].sort((a, b) => (a.parent_key ? 1 : 0) - (b.parent_key ? 1 : 0));
  for (const t of orderedTracks) {
    out.push(
      `insert into tracks (id, deal_id, counterparty_party_id, is_cohort, cardinality, parent_track_id, label, lineage_key, produced_by_run_id)\n` +
        `values (${q(t.id)}, ${q(t.deal_id)}, ${q(t.counterparty_party_id)}, ${qb(t.is_cohort)}, ${qn(t.cardinality)}, ${q(t.parent_track_id)}, ${q(t.label)}, ${q(t.lineage_key)}, ${q(run)})\n` +
        `on conflict (lineage_key) where superseded_by_id is null and superseded_at is null\n` +
        `do update set counterparty_party_id = excluded.counterparty_party_id, is_cohort = excluded.is_cohort,\n` +
        `  cardinality = excluded.cardinality, parent_track_id = excluded.parent_track_id, label = excluded.label,\n` +
        `  row_version = tracks.row_version + 1, produced_by_run_id = excluded.produced_by_run_id\n` +
        `where (tracks.counterparty_party_id, tracks.is_cohort, tracks.cardinality, tracks.parent_track_id, tracks.label)\n` +
        `  is distinct from (excluded.counterparty_party_id, excluded.is_cohort, excluded.cardinality, excluded.parent_track_id, excluded.label);`
    );
    out.push(
      `insert into l2_revisions (table_name, row_id, row_version, row, cause, cause_ref, produced_by_run_id)\n` +
        `select 'tracks', t.id::text, t.row_version, to_jsonb(t), 'resolver', ${q(causeRef)}, ${q(run)}\n` +
        `from tracks t where t.lineage_key = ${q(t.lineage_key)} and t.${CURRENT.replace(/ and /g, ' and t.')}\n` +
        `on conflict on constraint v5_l2_revisions_version_uq do nothing;`
    );
  }
  out.push('');

  // derived rebuild: wipe this deal's phase rows, then insert the plan's.
  out.push(
    `delete from track_phases where track_id in\n` +
      `  (select id from tracks where deal_id = ${q(plan.dealId)} and ${CURRENT});`
  );
  const trackByKey = new Map(plan.tracks.map((t) => [t.key, t]));
  plan.trackPhases.forEach((p, i) => {
    const t = trackByKey.get(p.track_key);
    const pid = deterministicUuid(`track_phase:${t.lineage_key}|${p.phase}|${i}`);
    out.push(
      `insert into track_phases (id, track_id, phase, round, start_action_id, end_action_id, start_lo, start_hi, end_lo, end_hi, certainty, produced_by_run_id)\n` +
        `select ${q(pid)}, t.id, ${q(p.phase)}, ${qn(p.round)}, ${q(p.start_action_id)}, ${q(p.end_action_id)}, ${q(p.start_lo)}, ${q(p.start_hi)}, ${q(p.end_lo)}, ${q(p.end_hi)}, ${q(p.certainty)}, ${q(run)}\n` +
        `from tracks t where t.lineage_key = ${q(t.lineage_key)} and t.${CURRENT.replace(/ and /g, ' and t.')};`
    );
  });
  out.push('');
  out.push(`delete from deal_phases where deal_id = ${q(plan.dealId)};`);
  plan.dealPhases.forEach((p, i) => {
    const pid = deterministicUuid(`deal_phase:${plan.dealId}|${p.phase}|${i}`);
    out.push(
      `insert into deal_phases (id, deal_id, phase, start_action_id, end_action_id, start_lo, start_hi, end_lo, end_hi, certainty, produced_by_run_id)\n` +
        `values (${q(pid)}, ${q(plan.dealId)}, ${q(p.phase)}, ${q(p.start_action_id)}, ${q(p.end_action_id)}, ${q(p.start_lo)}, ${q(p.start_hi)}, ${q(p.end_lo)}, ${q(p.end_hi)}, ${q(p.certainty)}, ${q(run)});`
    );
  });
  out.push('');

  // part_of links (II.4 cohort split) — lineage-guarded like mapping links.
  for (const l of plan.links) {
    out.push(
      `insert into action_links (from_action_id, link_type, target_kind, to_track_id, confidence, lineage_key, produced_by_run_id)\n` +
        `select ${q(l.from_action_id)}, 'part_of', 'track', t.id, ${qn(l.confidence)}, ${q(l.lineage_key)}, ${q(run)}\n` +
        `from tracks t\n` +
        `where t.lineage_key = ${q(l.to_track_lineage_key)} and t.${CURRENT.replace(/ and /g, ' and t.')}\n` +
        `  and not exists (select 1 from action_links x where x.lineage_key = ${q(l.lineage_key)} and x.superseded_by_id is null and x.superseded_at is null);`
    );
    out.push(
      `insert into l2_revisions (table_name, row_id, row_version, row, cause, cause_ref, produced_by_run_id)\n` +
        `select 'action_links', al.id::text, al.row_version, to_jsonb(al), 'resolver', ${q(causeRef)}, ${q(run)}\n` +
        `from action_links al where al.lineage_key = ${q(l.lineage_key)} and al.superseded_by_id is null and al.superseded_at is null\n` +
        `on conflict on constraint v5_l2_revisions_version_uq do nothing;`
    );
  }
  out.push('');
  out.push('commit;');
  out.push('');
  return out.join('\n');
}

module.exports = {
  TRACKS_RESOLVER_VERSION,
  TRACK_PHASES,
  DEAL_PHASES,
  INACTIVE_PHASES,
  loadPhaseTransitions,
  transitionFor,
  boundsOf,
  worstCertainty,
  sortActions,
  planTracks,
  emitTracksPlanSql,
  trackParticipantsOf,
  processLabelOf,
  buildOfficerAliasSet,
  isOfficerAlias,
  AGENT_TYPOLOGIES,
  AGENT_ACTOR_TYPES,
};
