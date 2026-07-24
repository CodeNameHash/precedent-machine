// WP-V5-012 (step 8) — LIVE ledger loader (PostgREST only).
//
// Pulls the full actions ledger + participants + deals + existing links and
// shapes the rows into the planned-action form the pure planners consume
// (lib/resolve/tracks.js header). Raw Postgres (5432) is unreachable from the
// sandbox; every read is a paginated PostgREST select via SupabaseRest.
'use strict';

const { SupabaseRest } = require('../../lib/mapping/apply-rest');

const CURRENT = 'superseded_by_id=is.null&superseded_at=is.null';

const ACTION_SELECT = [
  'id', 'lineage_key', 'deal_id', 'track_id', 'action_type', 'occurred_on',
  'date_kind', 'date_lo', 'date_hi', 'date_method', 'date_anchor_action_id',
  'channel', 'valence', 'publicity', 'conditioned_on', 'cause', 'agreement_type',
  'document_stage', 'attrs', 'filing_version_id', 'char_start', 'char_end',
  'context_start', 'context_end', 'verbatim_span', 'confidence', 'guard_passed',
  'unverified_reason', 'extractor_version', 'source_mention_ids', 'row_version',
  'produced_by_run_id',
].join(',');

/**
 * Load the whole live ledger.
 * @returns {{rest, deals, actions, actionsByDeal, participantsByAction, links, totals}}
 */
async function loadLiveLedger(url, key, { expectTotalActions = null } = {}) {
  const rest = new SupabaseRest(url, key);

  const totalActionRows = await rest.count('actions', 'select=id');
  if (expectTotalActions !== null && totalActionRows !== expectTotalActions) {
    throw new Error(
      `actions row count ${totalActionRows} != expected ${expectTotalActions} — refusing to run over an unexpected ledger`
    );
  }

  const deals = await rest.selectAll('deals_local', 'select=*&order=deal_id');
  const actions = await rest.selectAll('actions', `${CURRENT}&select=${ACTION_SELECT}&order=id`);
  const participants = await rest.selectAll(
    'action_participants',
    'select=id,action_id,party_id,role,side,cardinality,cohort_note&order=id'
  );
  const links = await rest.selectAll('action_links', `${CURRENT}&select=*&order=id`);

  const participantsByAction = new Map();
  for (const p of participants) {
    if (!participantsByAction.has(p.action_id)) participantsByAction.set(p.action_id, []);
    participantsByAction.get(p.action_id).push({
      party_id: p.party_id,
      role: p.role,
      side: p.side,
      cardinality: p.cardinality || 1,
      cohort_note: p.cohort_note || null,
    });
  }

  const actionsByDeal = new Map();
  for (const a of actions) {
    a.participants = participantsByAction.get(a.id) || [];
    if (!actionsByDeal.has(a.deal_id)) actionsByDeal.set(a.deal_id, []);
    actionsByDeal.get(a.deal_id).push(a);
  }

  return {
    rest,
    deals,
    actions,
    actionsByDeal,
    participantsByAction,
    links,
    totals: {
      action_rows_all: totalActionRows,
      action_rows_current: actions.length,
      participants: participants.length,
      links: links.length,
      deals: deals.length,
    },
  };
}

module.exports = { loadLiveLedger, CURRENT, ACTION_SELECT };
