// WP-V5-013 / 013c (steps 9–10) — LIVE loader + input shaping for the
// economics / deal-facts / comparability run. PostgREST only (raw Postgres is
// unreachable from this sandbox); every read is paginated through SupabaseRest.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { SupabaseRest } = require('../../lib/mapping/apply-rest');

const CURRENT_ACTIONS = 'superseded_by_id=is.null&superseded_at=is.null';

/** action_type → family id, from the SIGNED taxonomy seed (never inferred). */
let _familyOf = null;
function familyOf(actionType) {
  if (!_familyOf) {
    const seed = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', '..', 'db', 'seeds', 'vocab', 'action_types.json'), 'utf8')
    );
    _familyOf = new Map((seed.action_types || []).map((t) => [t.key, t.family.id]));
  }
  const f = _familyOf.get(actionType);
  if (!f) throw new Error(`load-econ: action_type '${actionType}' is not in the signed taxonomy`);
  return f;
}

// II.9 / stat-registry: a date is RESOLVED when it is a point the filing
// states or contains. 'interval' and 'unresolved' boundaries are excluded
// from date-based stats, never guessed to their midpoint.
const RESOLVED_DATE_KINDS = new Set(['stated', 'contained']);
function dateResolved(action) {
  return Boolean(action.occurred_on) && RESOLVED_DATE_KINDS.has(action.date_kind);
}

async function loadEconLedger(url, key) {
  const rest = new SupabaseRest(url, key);

  const deals = await rest.selectAll('deals_local', 'select=*&order=deal_id');
  const positions = await rest.selectAll('positions', 'superseded_at=is.null&select=*&order=id');
  const actions = await rest.selectAll(
    'actions',
    `${CURRENT_ACTIONS}&select=id,deal_id,action_type,occurred_on,date_kind,agreement_type,document_stage,attrs,filing_version_id,guard_passed,produced_by_run_id&order=id`
  );
  const tracks = await rest.selectAll('tracks', `${CURRENT_ACTIONS}&select=*&order=id`);
  const trackPhases = await rest.selectAll('track_phases', 'select=*&order=id');

  for (const a of actions) a.family = familyOf(a.action_type);

  const byDeal = new Map(deals.map((d) => [d.deal_id, {
    deal_id: d.deal_id,
    pm: { sector: d.pm_sector || null },
    announcement_date: d.pm_announce_date || null,
    actions: [],
    positions: [],
    tracks: [],
  }]));
  for (const a of actions) if (byDeal.has(a.deal_id)) byDeal.get(a.deal_id).actions.push(a);
  for (const p of positions) if (byDeal.has(p.deal_id)) byDeal.get(p.deal_id).positions.push(p);
  for (const t of tracks) if (byDeal.has(t.deal_id)) byDeal.get(t.deal_id).tracks.push(t);

  const phasesByTrack = new Map();
  for (const p of trackPhases) {
    if (!phasesByTrack.has(p.track_id)) phasesByTrack.set(p.track_id, []);
    phasesByTrack.get(p.track_id).push(p);
  }

  return {
    rest,
    deals,
    positions,
    actions,
    tracks,
    trackPhases,
    phasesByTrack,
    byDeal,
    totals: {
      deals: deals.length,
      positions: positions.length,
      actions: actions.length,
      tracks: tracks.length,
      track_phases: trackPhases.length,
    },
  };
}

/**
 * The deal's SIGNING date: the execution of the merger agreement, when its
 * own date is resolved. Never the announcement date (they differ), never a
 * guess — null when the ledger does not carry a resolved execution.
 */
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

function daysBetween(a, b) {
  if (!a || !b) return null;
  const ms = Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`);
  if (!Number.isFinite(ms)) return null;
  return Math.round(ms / 86400000);
}

module.exports = {
  loadEconLedger,
  familyOf,
  dateResolved,
  RESOLVED_DATE_KINDS,
  signingDateOf,
  firstContactOf,
  daysBetween,
};
