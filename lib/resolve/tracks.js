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

function trackParticipantsOf(action) {
  return (action.participants || []).filter(
    (p) => p.role !== 'present' && p.side && p.side !== 'target'
  );
}

function processLabelOf(action) {
  const v = attrOf(action, 'process');
  return v ? String(v) : null;
}

/**
 * PURE R7 planner for one deal.
 * @param {string} dealId
 * @param {Array} actions - planned-action rows (see header)
 * @param {object} table - loadPhaseTransitions() result
 * @param {object} [opts] {runMeta: {runId}}
 * @returns {tracks, trackPhases, dealPhases, links, counts, notes}
 */
function planTracks(dealId, actions, table, opts = {}) {
  const notes = [];
  const ordered = sortActions(actions);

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
    for (const p of trackParticipantsOf(action)) {
      const card = p.cardinality || 1;
      if (card > 1) {
        const rootKey = `cohort:${p.party_id}${suffix}`;
        let root = tracks.get(rootKey);
        if (!root) {
          root = mkTrack(rootKey, {
            counterparty_party_id: p.party_id, is_cohort: true, cardinality: card, process: proc,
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
            parent_key: rootKey, process: proc,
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
          counterparty_party_id: p.party_id, is_cohort: false, process: proc,
        }));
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
};
