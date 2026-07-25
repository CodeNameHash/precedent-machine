// WP-V5-018c-front-door/019 — pure, DB-free view-model helpers for the
// phrasebook page. Same split as components/storylines/deal/lib.js: every
// "how do we read this row" decision lives here so it backs both the server
// page and the fixture-driven render tests, never duplicated in JSX.

'use strict';

// Deterministic labels for known attrs dimensions the actions record carries
// (channel/valence/publicity/cause/agreement_type/document_stage). Anything
// else in `attrs` (jsonb, open-ended per the registry) is listed generically.
const KNOWN_RECORD_DIMENSIONS = ['channel', 'valence', 'publicity', 'cause', 'agreement_type', 'document_stage'];

/** Chips for the fixed record columns + the open `attrs` bag — never invented. */
function attrsChips(record) {
  if (!record || typeof record !== 'object') return [];
  const chips = [];
  for (const dim of KNOWN_RECORD_DIMENSIONS) {
    if (record[dim] !== null && record[dim] !== undefined && record[dim] !== '') {
      chips.push({ dimension: dim, value: String(record[dim]) });
    }
  }
  if (record.attrs && typeof record.attrs === 'object') {
    for (const [k, v] of Object.entries(record.attrs)) {
      if (v === null || v === undefined) continue;
      chips.push({ dimension: k, value: typeof v === 'object' ? JSON.stringify(v) : String(v) });
    }
  }
  return chips;
}

/**
 * The actor→recipient line. III.0 is explicit: "selectors range over
 * actions/positions/postures/phases, and `who` is carried by
 * action_participants, which is not a selector source" — and the PHRASEBOOK
 * executor's row shape (lib/query-exec/select.js#typeRecord) does not embed
 * action_participants, so a row never actually carries actor identity. This
 * is disclosed, not papered over with an invented "Party A / Party B" line.
 */
function actorRecipientLine(row) {
  const channel = row && row.record && row.record.channel;
  return {
    available: false,
    channel: channel || null,
    reason: 'action_participants_not_selected',
    note:
      'Actor/recipient identity is carried by action_participants, which the phrasebook selector does not join (III.0: participant identity is not a selector source). ' +
      (channel ? `Channel on record: ${channel}.` : 'No channel recorded on this row either.'),
  };
}

/** Group already-ordered PHRASEBOOK rows by their cluster id, preserving order. */
function groupByCluster(rows) {
  const order = [];
  const byCluster = new Map();
  for (const row of rows || []) {
    const key = row.cluster ? row.cluster.phrase_cluster_id : `unclustered:${row.id}`;
    if (!byCluster.has(key)) {
      byCluster.set(key, []);
      order.push(key);
    }
    byCluster.get(key).push(row);
  }
  return order.map((key) => ({ clusterId: key, rows: byCluster.get(key) }));
}

/** One-line human summary of a compilation block, for the disclosure panel. */
function compilationSummary(compilation) {
  if (!compilation) return null;
  const bits = [`matched via ${compilation.compiler_path}`, `confidence ${compilation.confidence}`];
  if (compilation.emit) bits.push(`emission: ${compilation.emit}`);
  if (compilation.unmatched_fragments && compilation.unmatched_fragments.length) {
    bits.push(`${compilation.unmatched_fragments.length} fragment(s) not accounted for`);
  }
  return bits.join(' · ');
}

module.exports = { KNOWN_RECORD_DIMENSIONS, attrsChips, actorRecipientLine, groupByCluster, compilationSummary };
