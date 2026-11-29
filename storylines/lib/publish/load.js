// WP-V5-014 (step 12) — the publisher's LIVE read set.
//
// PostgREST only (CLAUDE.md: raw Postgres is unreachable from this sandbox);
// every read is paginated through SupabaseRest. Credentials are EXPLICIT
// parameters — this module never reads process.env (the session environment
// carries stale Supabase credentials for a different project).

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { SupabaseRest } = require('../mapping/apply-rest');

const CURRENT = 'superseded_by_id=is.null&superseded_at=is.null';

let _familyOf = null;
/** action_type → family id, from the SIGNED taxonomy seed (never inferred). */
function familyOf(actionType) {
  if (!_familyOf) {
    const seed = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', '..', 'db', 'seeds', 'vocab', 'action_types.json'), 'utf8')
    );
    _familyOf = new Map((seed.action_types || []).map((t) => [t.key, t.family.id]));
    // The structural open-world sentinel is minted by migration, not by seed.
    _familyOf.set('open_world', null);
  }
  if (!_familyOf.has(actionType)) {
    throw new Error(`publish/load: action_type '${actionType}' is not in the signed taxonomy`);
  }
  return _familyOf.get(actionType);
}

/** family id → action types (drill evidence expansion). */
function typesByFamily() {
  familyOf('board_met');
  const m = new Map();
  for (const [type, fam] of _familyOf) {
    if (!fam) continue;
    if (!m.has(fam)) m.set(fam, []);
    m.get(fam).push(type);
  }
  for (const v of m.values()) v.sort();
  return m;
}

async function loadPublishLedger(url, key) {
  const rest = new SupabaseRest(url, key);

  const deals = await rest.selectAll('deals_local', 'select=*&order=deal_id');
  const actions = await rest.selectAll(
    'actions',
    `${CURRENT}&select=id,deal_id,track_id,action_type,occurred_on,date_kind,date_lo,date_hi,channel,valence,` +
      `publicity,cause,agreement_type,document_stage,attrs,filing_version_id,char_start,char_end,verbatim_span,` +
      `confidence,guard_passed,unverified_reason,extractor_version,row_version,produced_by_run_id&order=id`
  );
  const participants = await rest.selectAll('action_participants', 'select=action_id,party_id,role,side,cardinality&order=action_id');
  const actors = await rest.selectAll('actors', 'select=id,canonical_name,actor_type,deal_id&order=id');
  const positions = await rest.selectAll('positions', 'superseded_at=is.null&select=*&order=id');
  const tracks = await rest.selectAll('tracks', `${CURRENT}&select=*&order=id`);
  const trackPhases = await rest.selectAll('track_phases', 'select=*&order=id');
  const dealPhases = await rest.selectAll('deal_phases', 'select=*&order=id');
  const links = await rest.selectAll('action_links', `${CURRENT}&select=id,from_action_id,link_type,to_action_id&order=id`);
  const packages = await rest.selectAll('consideration_packages', 'select=*&order=id');
  const facts = await rest.selectAll('deal_facts', 'select=*&order=deal_id,dim');
  const comparability = await rest.selectAll('comparability', 'select=*&order=deal_id,stat_family');
  const concepts = await rest.selectAll('concepts', 'select=key,label,status,version,text_signature,compiled_predicate&order=key');
  // The as-of substrate. Selecting `row->>x` aliases keeps the whole 6k-row
  // revision ledger to a few small columns instead of full row jsonb.
  // action_participants and action_links carry NO deal_id of their own, so
  // their action reference is pulled too and resolved through the action —
  // otherwise more than half the ledger would be unattributed and every
  // watermark would silently sit below the true head.
  const revisions = await rest.selectAll(
    'l2_revisions',
    'select=id,table_name,row_id,row_version,produced_by_run_id,deal_id:row->>deal_id,' +
      'action_id:row->>action_id,from_action_id:row->>from_action_id&order=id'
  );

  for (const a of actions) a.family = familyOf(a.action_type);

  // Resolve every revision to a deal (II.8 watermarks): deals_local revisions
  // ARE the deal, most tables carry deal_id in the row, and the two join
  // tables resolve through their action.
  const dealOfAction = new Map(actions.map((a) => [String(a.id), a.deal_id]));
  for (const r of revisions) {
    if (r.deal_id) continue;
    if (r.table_name === 'deals_local') continue; // row_id is the deal id
    const actionRef = r.action_id || r.from_action_id;
    if (actionRef && dealOfAction.has(String(actionRef))) r.deal_id = dealOfAction.get(String(actionRef));
  }

  const actorName = new Map(actors.map((a) => [String(a.id), a.canonical_name]));
  const namesByAction = new Map();
  const participantsByAction = new Map();
  for (const p of participants) {
    const k = String(p.action_id);
    participantsByAction.set(k, (participantsByAction.get(k) || 0) + 1);
    const n = actorName.get(String(p.party_id));
    if (!n) continue;
    if (!namesByAction.has(k)) namesByAction.set(k, []);
    if (!namesByAction.get(k).includes(n)) namesByAction.get(k).push(n);
  }
  // Deal principals are masked in every span of their deal, not only in the
  // spans they are participants of: "Dyax" in a board-meeting narration is the
  // same party token as "Dyax" in an offer narration.
  const principalsByDeal = new Map();
  for (const d of deals) {
    const names = [d.pm_target, d.pm_acquirer].filter(Boolean);
    principalsByDeal.set(d.deal_id, names);
  }
  for (const a of actions) {
    const k = String(a.id);
    const list = namesByAction.get(k) || [];
    for (const n of principalsByDeal.get(a.deal_id) || []) if (!list.includes(n)) list.push(n);
    namesByAction.set(k, list);
  }

  const phasesByTrack = new Map();
  for (const p of trackPhases) {
    if (!phasesByTrack.has(p.track_id)) phasesByTrack.set(p.track_id, []);
    phasesByTrack.get(p.track_id).push(p);
  }

  const byDeal = new Map(
    deals.map((d) => [
      d.deal_id,
      { deal_id: d.deal_id, row: d, actions: [], positions: [], tracks: [], deal_phases: [], links: [], packages: [], facts: [], comparability: [] },
    ])
  );
  const push = (rows, field, dealOf) => {
    for (const r of rows) {
      const id = dealOf(r);
      if (byDeal.has(id)) byDeal.get(id)[field].push(r);
    }
  };
  push(actions, 'actions', (r) => r.deal_id);
  push(positions, 'positions', (r) => r.deal_id);
  push(tracks, 'tracks', (r) => r.deal_id);
  push(dealPhases, 'deal_phases', (r) => r.deal_id);
  push(packages, 'packages', (r) => r.deal_id);
  push(facts, 'facts', (r) => r.deal_id);
  push(comparability, 'comparability', (r) => r.deal_id);
  const actionDeal = new Map(actions.map((a) => [String(a.id), a.deal_id]));
  push(links, 'links', (r) => actionDeal.get(String(r.from_action_id)));

  return {
    rest,
    deals,
    actions,
    participants,
    actors,
    positions,
    tracks,
    trackPhases,
    dealPhases,
    links,
    packages,
    facts,
    comparability,
    concepts,
    revisions,
    namesByAction,
    participantsByAction,
    phasesByTrack,
    byDeal,
    totals: {
      deals: deals.length,
      actions: actions.length,
      participants: participants.length,
      positions: positions.length,
      tracks: tracks.length,
      track_phases: trackPhases.length,
      deal_phases: dealPhases.length,
      action_links: links.length,
      consideration_packages: packages.length,
      deal_facts: facts.length,
      comparability: comparability.length,
      concepts: concepts.length,
      l2_revisions: revisions.length,
    },
  };
}

module.exports = { CURRENT, familyOf, typesByFamily, loadPublishLedger };
