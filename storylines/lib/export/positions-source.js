// Thin interface over the positions ledger (DATA-MODEL-V2.md §9 addenda:
// "positions ledger replaces bid_terms + term_positions"). The ledger is being
// built by a concurrent data-side workstream; this module is the ONLY place
// the exporter touches it, so the UI/export layer keeps working either way:
//
//   - `positions` / `postures` tables populated  -> per-counterparty term
//     threads with proposed_by attribution + posture stance markers.
//   - not yet populated / tables absent          -> fallback projection from
//     price_terms + termination_fees (the pre-M3 terms surface).
//
// TODO(positions): when the positions ledger lands, drop the fallback branch
// and make `source: 'positions'` the only path (integrate term_key registry,
// bundles-as-bids, posture glyph data for the timeline strip).

const { getLocalClient } = require('../db');

/** Does a table exist and hold current rows for this deal? Never throws. */
async function tryLoadTable(c, table, dealId) {
  try {
    const { data, error } = await c.from(table).select('*').eq('deal_id', dealId).is('superseded_at', null);
    if (error) return null; // table missing or predicate unsupported -> not landed yet
    return data && data.length ? data : null;
  } catch (_) {
    return null;
  }
}

/**
 * Load the terms data for one deal.
 * @returns {Promise<{source: string, positions: Array|null, postures: Array|null}>}
 */
async function loadPositions(dealId) {
  const c = getLocalClient();
  const positions = await tryLoadTable(c, 'positions', dealId);
  if (positions) {
    const postures = (await tryLoadTable(c, 'postures', dealId)) || [];
    return { source: 'positions', positions, postures };
  }
  return { source: 'fallback', positions: null, postures: null };
}

/**
 * Project positions rows into per-counterparty term threads for the Terms tab.
 * Column contract (v2-positions RESUME.md interface notes): deal_id,
 * mention_id, occurrence_id?, counterparty_actor_id (= negotiation thread),
 * term_key (+ proposed_label escape valve), value_text (verbatim-guarded),
 * value_numeric/value_unit, proposed_by_actor_id, directed_at_actor_id,
 * channel, proposal_group_id (bundle = "bid"), stated_on/date_kind, is_final.
 */
function buildTermThreads({ positions, actorsById = {}, dealId }) {
  if (!positions || !positions.length) return null;
  const name = (id) => (id && actorsById[id] ? actorsById[id].canonical_name : null);
  const byThread = new Map();
  for (const p of positions) {
    const termKey = p.term_key || p.proposed_label || 'other';
    const cp = p.counterparty_actor_id || 'target-internal';
    const key = `${cp}|${termKey}`;
    if (!byThread.has(key)) {
      byThread.set(key, {
        counterparty: name(p.counterparty_actor_id) || 'Target-internal / market-wide',
        termKey,
        positions: [],
      });
    }
    const mentionId = p.mention_id || p.source_mention_id || null;
    byThread.get(key).positions.push({
      value: p.value_text,
      valueNumeric: p.value_numeric !== null && p.value_numeric !== undefined ? Number(p.value_numeric) : null,
      unit: p.value_unit || null,
      proposedBy: name(p.proposed_by_actor_id),
      directedAt: name(p.directed_at_actor_id),
      channel: p.channel || null,
      proposalGroupId: p.proposal_group_id || null,
      date: p.stated_on || null,
      dateKind: p.date_kind || null,
      isFinal: Boolean(p.is_final),
      mentionId,
      deepLink: mentionId
        ? `https://deal-storylines.vercel.app/deals/${dealId}/background?event=${mentionId}#mk-${mentionId}`
        : null,
    });
  }
  const threads = [...byThread.values()];
  for (const t of threads) t.positions.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
  threads.sort((a, b) => a.counterparty.localeCompare(b.counterparty) || a.termKey.localeCompare(b.termKey));
  return threads;
}

/** Posture stance markers for the timeline strip (distinct glyph). */
function buildPostureMarkers({ postures, actorsById = {} }) {
  if (!postures || !postures.length) return null;
  const name = (id) => (id && actorsById[id] ? actorsById[id].canonical_name : null);
  return postures
    .map((p) => ({
      date: p.stated_on || null,
      dateKind: p.date_kind || null,
      actor: name(p.actor_id),
      directedAt: name(p.directed_at_actor_id),
      stance: p.posture_type || p.proposed_label || null,
      description: p.description || null,
      channel: p.channel || null,
      mentionId: p.mention_id || null,
    }))
    .filter((m) => m.date && m.stance);
}

module.exports = { loadPositions, buildTermThreads, buildPostureMarkers };
