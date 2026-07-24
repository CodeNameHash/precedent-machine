// WP-V5-018b + 018c (steps 17-18) — server-side data assembly for the deal
// page. Reads L2 tables directly through lib/server/rest-client.js (via the
// shared client from lib/server/data-layer.js's getServerClient()) rather
// than lib/query-exec's DEAL_VIEW kind: DEAL_VIEW reads deal_summaries,
// which is L3 (phrase_index/agg_stats/coverage_index/deal_summaries/
// releases) and the packet brief is explicit that L3 is still being
// populated by a parallel publisher agent and must not be depended on here.
// L2 (deals_local, actions, action_participants, tracks, track_phases,
// deal_phases, action_links, consideration_packages, deal_facts) is applied
// and live (ref ngbhshfsnghfwsoemshf) — this module reads only those tables.
//
// Every "shape a builder produces" decision (which package is the headline,
// how a phase bar's geometry is computed, how a citation is built) lives in
// components/storylines/deal/lib.js as pure, DB-free functions so the same
// logic backs both this server module and the fixture-driven render tests
// under tests/ui/deal-page/. This module's job is strictly: fetch rows,
// hand them to those pure builders.

'use strict';

const { getServerClient } = require('./data-layer');
const {
  buildBannerViewModel,
  buildTracksViewModel,
  buildActionInspectorViewModel,
  buildLocalCoverage,
} = require('../../components/storylines/deal/lib');

const ACTION_LIST_PAGE_SIZE = 25;

/** `id in (…)` filter fragment for a PostgREST GET, uuid-safe. */
function inList(values) {
  const uniq = [...new Set(values.filter(Boolean).map(String))];
  return uniq.length ? `(${uniq.join(',')})` : null;
}

async function selectByIds(client, table, column, ids, select) {
  const list = inList(ids);
  if (!list) return [];
  return client.selectAll(table, `${column}=in.${list}${select ? `&select=${select}` : ''}`);
}

/** Actions rows, keyed by id, for a set of action ids (never assumes all resolve). */
async function fetchActionsByIds(client, ids) {
  const rows = await selectByIds(client, 'actions', 'id', ids);
  return new Map(rows.map((a) => [a.id, a]));
}

async function fetchParticipantsByActionIds(client, ids) {
  const rows = await selectByIds(client, 'action_participants', 'action_id', ids);
  const byAction = new Map();
  for (const p of rows) {
    if (!byAction.has(p.action_id)) byAction.set(p.action_id, []);
    byAction.get(p.action_id).push(p);
  }
  return byAction;
}

/** action_links touching any of the given action ids, on either end. */
async function fetchLinksByActionIds(client, ids) {
  const list = inList(ids);
  if (!list) return new Map();
  const filter = `or=(from_action_id.in.${list},to_action_id.in.${list})`;
  const rows = await client.selectAll('action_links', filter);
  const byAction = new Map();
  for (const l of rows) {
    for (const key of [l.from_action_id, l.to_action_id]) {
      if (!key || !ids.includes(key)) continue;
      if (!byAction.has(key)) byAction.set(key, []);
      byAction.get(key).push(l);
    }
  }
  return byAction;
}

async function fetchActorsByIds(client, ids) {
  const rows = await selectByIds(client, 'actors', 'id', ids, 'id,canonical_name,actor_type,is_pseudonym');
  return new Map(rows.map((a) => [a.id, a]));
}

/** Build ActionInspector view models for a set of action ids, sharing one actor map fetch. */
async function buildInspectorVms(client, actionIds, actorsById) {
  if (!actionIds.length) return { vms: [], actorsById };
  const [actionsById, participantsByAction, linksByAction] = await Promise.all([
    fetchActionsByIds(client, actionIds),
    fetchParticipantsByActionIds(client, actionIds),
    fetchLinksByActionIds(client, actionIds),
  ]);
  const partyIds = [...participantsByAction.values()].flat().map((p) => p.party_id);
  const missingActorIds = partyIds.filter((id) => !actorsById.has(id));
  if (missingActorIds.length) {
    const more = await fetchActorsByIds(client, missingActorIds);
    for (const [id, a] of more) actorsById.set(id, a);
  }
  const vms = [];
  for (const id of actionIds) {
    const action = actionsById.get(id);
    if (!action) continue; // an unresolved id is reported by the caller, never rendered as if it existed
    vms.push(
      buildActionInspectorViewModel(action, {
        participants: participantsByAction.get(id) || [],
        actorsById,
        links: linksByAction.get(id) || [],
      })
    );
  }
  return { vms, actorsById, unresolvedIds: actionIds.filter((id) => !actionsById.has(id)) };
}

/**
 * Everything the deal page needs, in one server-side call. Returns
 * {found:false} for a deal_id with no deals_local row (page renders an
 * EmptyState, never invents a deal).
 */
async function loadDealPage(dealId, { client, page = 1 } = {}) {
  const c = client || getServerClient();

  const dealRows = await c.selectAll('deals_local', `deal_id=eq.${dealId}`);
  if (!dealRows.length) return { found: false, dealId };
  const deal = dealRows[0];

  const [packages, dealFacts, tracks, dealPhases] = await Promise.all([
    c.selectAll('consideration_packages', `deal_id=eq.${dealId}&superseded_at=is.null&superseded_by_id=is.null`),
    c.selectAll('deal_facts', `deal_id=eq.${dealId}`),
    c.selectAll('tracks', `deal_id=eq.${dealId}&superseded_at=is.null&superseded_by_id=is.null`),
    c.selectAll('deal_phases', `deal_id=eq.${dealId}&order=start_lo.asc.nullslast`),
  ]);

  const trackPhases = await selectByIds(c, 'track_phases', 'track_id', tracks.map((t) => t.id));

  const boundaryActionIds = [
    ...trackPhases.flatMap((p) => [p.start_action_id, p.end_action_id]),
    ...dealPhases.flatMap((p) => [p.start_action_id, p.end_action_id]),
  ].filter(Boolean);

  const actorsById = new Map();
  const trackActorIds = tracks.map((t) => t.counterparty_party_id).filter(Boolean);
  if (trackActorIds.length) {
    const actors = await fetchActorsByIds(c, trackActorIds);
    for (const [id, a] of actors) actorsById.set(id, a);
  }

  const {
    vms: boundaryInspectorVms,
    actorsById: actorsAfterBoundary,
    unresolvedIds: unresolvedBoundaryIds,
  } = await buildInspectorVms(c, boundaryActionIds, actorsById);

  // paginated action list — a second, independent read (chronological order,
  // one page at a time; "paginate long action lists" per the brief).
  const from = (Math.max(1, page) - 1) * ACTION_LIST_PAGE_SIZE;
  const to = from + ACTION_LIST_PAGE_SIZE - 1;
  const { rows: pageActionRows, total: actionsTotal } = await c.selectPage(
    'actions',
    `deal_id=eq.${dealId}&order=occurred_on.asc.nullslast`,
    { from, to }
  );
  const pageActionIds = pageActionRows.map((a) => a.id);
  const alreadyKnown = new Set(boundaryActionIds);
  const newIds = pageActionIds.filter((id) => !alreadyKnown.has(id));
  const { vms: newPageVms } = await buildInspectorVms(c, newIds, actorsAfterBoundary);

  const boundaryById = new Map(boundaryInspectorVms.map((v) => [v.id, v]));
  const newById = new Map(newPageVms.map((v) => [v.id, v]));
  const pageActionVms = pageActionIds.map((id) => boundaryById.get(id) || newById.get(id)).filter(Boolean);

  const allInspectorVms = [...boundaryInspectorVms, ...newPageVms];

  // "status": the most recent deal_phases row (open-ended if the deal is
  // still in it) — never guessed from anything else.
  const currentDealPhase = dealPhases.length ? dealPhases[dealPhases.length - 1] : null;
  const status = currentDealPhase
    ? { phase: currentDealPhase.phase, label: currentDealPhase.phase.replace(/_/g, ' '), sinceIsoLo: currentDealPhase.start_lo }
    : null;

  const bannerVm = buildBannerViewModel({ deal, packages, dealFacts, status });
  const tracksVm = buildTracksViewModel({ tracks, trackPhases, dealPhases, actorsById: actorsAfterBoundary });
  const coverage = buildLocalCoverage({ inspectorVms: allInspectorVms, tracksVm, unresolvedBoundaryIds });

  return {
    found: true,
    dealId,
    bannerVm,
    tracksVm,
    coverage,
    inspectorVms: allInspectorVms,
    actionList: { vms: pageActionVms, page, pageSize: ACTION_LIST_PAGE_SIZE, total: actionsTotal },
    counts: {
      packages: packages.length,
      tracks: tracks.length,
      trackPhases: trackPhases.length,
      dealPhases: dealPhases.length,
      boundaryActions: boundaryActionIds.length,
    },
  };
}

module.exports = {
  ACTION_LIST_PAGE_SIZE,
  inList,
  fetchActionsByIds,
  fetchParticipantsByActionIds,
  fetchLinksByActionIds,
  fetchActorsByIds,
  buildInspectorVms,
  loadDealPage,
};
