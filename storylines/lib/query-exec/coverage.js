// WP-V5-015 (step 13) — the coverage contract.
//
// REBUILD-ROADMAP II.7 (binding): "coverage_index — tsvector/GIN index over
// open_world + guard-failed span text. Coverage per query kind:
// PHRASEBOOK/FILTER = capped tsquery count of the concept's `text_signature`
// against this index (displayed '500+' beyond cap); SEQUENCE = date_fuzzy
// count from POSSIBLE-mode evaluation; AGGREGATE = precomputed `excluded`
// field. Coverage lookups are index hits, never scans."
//
// II.1 (binding): text_signature is used ONLY for coverage counting, NEVER for
// matching. It enters this module and goes nowhere else.

'use strict';

const { selectPage } = require('./client');
const { releaseFilter } = require('./asof');
const { encodeInList } = require('./rest');

const DEFAULT_CAP = 500;

/** Build the PostgREST full-text OR clause for a text signature. */
function signatureFilter(textSignature) {
  const terms = (textSignature || []).map((t) => String(t).trim()).filter(Boolean);
  if (!terms.length) return null;
  // plfts = plainto_tsquery: phrase terms are ANDed inside a term, terms are
  // ORed across the signature. GIN-indexed; never a scan.
  const parts = terms.map((t) => `span_tsv.plfts(english).${encodeURIComponent(t)}`);
  return `or=(${parts.join(',')})`;
}

/**
 * Capped open-world / guard-failed counts for a concept's text signature.
 *
 * @param {object} client
 * @param {object} release resolved release context
 * @param {string[]} textSignature concepts.text_signature (coverage only)
 * @param {{dealIds?: string[]|null, cap?: number}} [opts]
 * @returns {Promise<{open_world: number, guard_failed: number, capped: boolean,
 *   cap: number, signature: string[], counted: boolean}>}
 */
async function countOpenWorld(client, release, textSignature, opts = {}) {
  const cap = opts.cap || DEFAULT_CAP;
  const sig = (textSignature || []).filter(Boolean);
  const empty = {
    open_world: 0,
    guard_failed: 0,
    capped: false,
    cap,
    signature: sig,
    counted: false,
  };
  const filter = signatureFilter(sig);
  if (!filter) return empty;

  const params = [`select=reason`, filter];
  const rf = releaseFilter(release);
  if (rf) params.push(rf);
  if (opts.dealIds && opts.dealIds.length) params.push(`deal_id=${encodeInList(opts.dealIds)}`);

  const { rows, total, capped } = await selectPage(client, 'coverage_index', params.join('&'), { cap });
  let openWorld = 0;
  let guardFailed = 0;
  for (const r of rows) {
    if (r.reason === 'open_world') openWorld += 1;
    else if (r.reason === 'guard_failed') guardFailed += 1;
  }
  return {
    open_world: openWorld,
    guard_failed: guardFailed,
    total,
    capped,
    cap,
    signature: sig,
    counted: true,
  };
}

/**
 * Guard-failed / open-world counts among the ANSWERED rows themselves (the
 * flag-never-drop posture: a guard-failed row is disclosed, not silently
 * dropped). Pure in-memory tally over already-fetched rows — no extra trip.
 */
function tallyRowFlags(rows) {
  let guardFailed = 0;
  let openWorld = 0;
  for (const r of rows) {
    const cite = r.citation || {};
    if (cite.guard_passed === false) guardFailed += 1;
    if (r.action_type === 'open_world') openWorld += 1;
  }
  return { guard_failed_rows: guardFailed, open_world_rows: openWorld };
}

module.exports = { DEFAULT_CAP, signatureFilter, countOpenWorld, tallyRowFlags };
