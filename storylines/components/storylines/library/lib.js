// WP-V5-018c-front-door/019 — pure view-model helpers for the Library page.

'use strict';

const { buildShareUrl } = require('../../../lib/storylines/ir-url');

/** Drill link for a market-stat row: the published, executor-verified
 * drill_query IR, pre-loaded into the phrasebook via the shareable-link
 * mechanism (never re-typed, never re-derived). Absent drill_query (a stat
 * that failed drill verification at publish time) is disclosed, not hidden. */
function drillLinkFor(row) {
  const drillIr = row.result.rows[0] && row.result.rows[0].drill_query;
  if (!drillIr) return { available: false, reason: 'no_verified_drill_query' };
  try {
    return { available: true, url: buildShareUrl({ ir: drillIr }) };
  } catch (err) {
    return { available: false, reason: 'drill_query_failed_ir_validation' };
  }
}

module.exports = { drillLinkFor };
