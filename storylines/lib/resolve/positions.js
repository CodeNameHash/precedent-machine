// R4 — positions + postures (DATA-MODEL-V2 §9 unified positions model).
// Materializes the L2 positions/postures ledgers from the extractor's guarded
// L1 payloads (events.positions_payload / postures_payload). Pure — no DB,
// no LLM. Dates come from the resolved occurrence graph (R1/R2), so every
// row is stamped stated/contained/interval/unresolved, never guessed.
//
// Proposal bundling: positions narrated as one proposal reproduce a "bid".
// Deterministic grouping key = (occurrence ∨ mention, proposed_by): all
// positions a party stated on the same occasion form one bundle (the
// September 21 Proposal's price + fee + exclusivity ask is one group).
// persist.js mints the proposal_group_id uuid per group key.

const { TERM_KEYS, POSTURE_TYPES } = require('./taxonomy');

const TERM_KEY_SET = new Set(TERM_KEYS);
const POSTURE_TYPE_SET = new Set(POSTURE_TYPES);

function firstActorWithRole(m, role) {
  const a = (m.actors || []).find((x) => x.role === role);
  return a ? a.actor_id : null;
}

/** stated_on/date_kind from the mention's resolved occurrence. */
function datingOf(m, occurrenceOf) {
  const occ = occurrenceOf.get(m.id) || null;
  if (!occ) return { stated_on: null, date_kind: 'unresolved', occurrence_key: null };
  return {
    stated_on: occ.date_kind === 'stated' || occ.date_kind === 'contained' ? occ.date_start : null,
    date_kind: occ.date_kind,
    occurrence_key: occ.key,
  };
}

/**
 * Build positions + postures rows for one deal.
 * @param {{mentions: object[], occurrenceOf: Map}} input
 * @returns {{positions: object[], postures: object[], flags: object[]}}
 *   position: {mention_id, occurrence_key, counterparty_actor_id, term_key,
 *     proposed_label, value_text, value_numeric, value_unit,
 *     proposed_by_actor_id, directed_at_actor_id, channel, group_key,
 *     stated_on, date_kind, is_final}
 *   posture: {mention_id, occurrence_key, actor_id, directed_at_actor_id,
 *     posture_type, proposed_label, description, channel, stated_on, date_kind}
 */
function resolvePositions({ mentions, occurrenceOf }) {
  const positions = [];
  const postures = [];
  const flags = [];

  for (const m of mentions) {
    const dating = datingOf(m, occurrenceOf);

    for (const p of Array.isArray(m.positions_payload) ? m.positions_payload : []) {
      if (!p || !p.value_text || !p.term_key) {
        flags.push({ flag: 'position_payload_invalid', mention_id: m.id, note: 'missing term_key or value_text in L1 payload' });
        continue;
      }
      // Registry re-validation at resolve time: a payload key that has left
      // the registry since extraction demotes to the escape valve, flagged.
      let termKey = p.term_key;
      let proposedLabel = p.proposed_label || null;
      if (termKey !== 'other' && !TERM_KEY_SET.has(termKey)) {
        proposedLabel = proposedLabel || termKey;
        termKey = 'other';
        flags.push({ flag: 'position_unregistered_term_key', mention_id: m.id, note: `payload term_key '${p.term_key}' not in registry; demoted to other` });
      }
      // Counterparty thread: the extractor's read wins; else the bidder that
      // took or received the position; else the mention's bidder actor.
      const proposedBy = p.proposed_by_actor_id || null;
      const directedAt = p.directed_at_actor_id || null;
      const bidderIds = new Set((m.actors || []).filter((a) => a.role === 'bidder').map((a) => a.actor_id));
      const counterparty =
        p.counterparty_actor_id ||
        (proposedBy && bidderIds.has(proposedBy) ? proposedBy : null) ||
        (directedAt && bidderIds.has(directedAt) ? directedAt : null) ||
        firstActorWithRole(m, 'bidder');
      positions.push({
        mention_id: m.id,
        occurrence_key: dating.occurrence_key,
        counterparty_actor_id: counterparty,
        term_key: termKey,
        proposed_label: proposedLabel,
        value_text: p.value_text,
        value_numeric: p.value_numeric != null ? p.value_numeric : null,
        value_unit: p.value_unit || null,
        proposed_by_actor_id: proposedBy,
        directed_at_actor_id: directedAt,
        channel: m.channel || null,
        group_key: `${dating.occurrence_key || m.id}|${proposedBy || 'unattributed'}`,
        stated_on: dating.stated_on,
        date_kind: dating.date_kind,
        is_final: p.is_final === true,
      });
    }

    for (const p of Array.isArray(m.postures_payload) ? m.postures_payload : []) {
      if (!p || !p.description || !p.posture_type) {
        flags.push({ flag: 'posture_payload_invalid', mention_id: m.id, note: 'missing posture_type or description in L1 payload' });
        continue;
      }
      let postureType = p.posture_type;
      let proposedLabel = p.proposed_label || null;
      if (postureType !== 'other' && !POSTURE_TYPE_SET.has(postureType)) {
        proposedLabel = proposedLabel || postureType;
        postureType = 'other';
        flags.push({ flag: 'posture_unregistered_type', mention_id: m.id, note: `payload posture_type '${p.posture_type}' not in registry; demoted to other` });
      }
      postures.push({
        mention_id: m.id,
        occurrence_key: dating.occurrence_key,
        actor_id: p.actor_id || null,
        directed_at_actor_id: p.directed_at_actor_id || null,
        posture_type: postureType,
        proposed_label: proposedLabel,
        description: p.description,
        channel: m.channel || null,
        stated_on: dating.stated_on,
        date_kind: dating.date_kind,
      });
    }
  }

  return { positions, postures, flags };
}

module.exports = { resolvePositions };
