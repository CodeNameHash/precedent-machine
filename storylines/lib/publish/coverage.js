// WP-V5-014 (step 12) — coverage_index construction + the per-concept
// coverage matrix.
//
// REBUILD-ROADMAP II.7: "coverage_index — tsvector/GIN index over open_world +
// guard-failed span text. Coverage per query kind: PHRASEBOOK/FILTER = capped
// tsquery count of the concept's text_signature against this index …
// Coverage lookups are index hits, never scans."
//
// II.1 (binding): text_signature is used ONLY for coverage counting, NEVER for
// matching. That rule is enforced structurally here: matchesSignature() is
// called with the text signature and its result is only ever ADDED TO A COUNT
// — it never selects, filters or orders a served row. The matched counts come
// from the concept's compiled_predicate (the typed substrate), computed by the
// caller and passed in.

'use strict';

const COVERAGE_VERSION = 'publish-coverage-v1.0.0';

// The two admitted reasons (migration 202607241006 v5_coverage_index_reason_chk).
const REASONS = ['open_world', 'guard_failed'];

/**
 * The coverage_index rows for a set of actions: every open-world action and
 * every guard-failed action, with the span text the tsvector is generated
 * from. One row per action (the table's release-scoped unique key), so an
 * action that is BOTH open-world and guard-failed is filed under open_world —
 * the more fundamental fact (we do not know what it is) — and its guard state
 * is still visible on the action row itself.
 */
function buildCoverageIndex(actions) {
  const rows = [];
  for (const a of actions) {
    let reason = null;
    if (a.action_type === 'open_world') reason = 'open_world';
    else if (a.guard_passed === false) reason = 'guard_failed';
    if (!reason) continue;
    const text = String(a.verbatim_span || '').trim();
    if (!text) continue; // a row with no text cannot answer a tsquery
    rows.push({
      deal_id: a.deal_id,
      action_id: String(a.id),
      reason,
      span_text: text,
    });
  }
  rows.sort((a, b) => a.deal_id.localeCompare(b.deal_id) || a.action_id.localeCompare(b.action_id));
  return rows;
}

/** English-ish token fold matching to_tsvector('english') closely enough for
 *  a COUNT (the authoritative count is the database's; this is the publisher's
 *  precomputed mirror, and the two are cross-checked at publish). */
function tokens(text) {
  return String(text)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1);
}

/**
 * plainto_tsquery semantics for one signature term: all of the term's tokens
 * must be present (AND); a signature matches if ANY of its terms match (OR) —
 * exactly the `or=(…plfts…)` clause lib/query-exec/coverage.js composes.
 */
function matchesSignature(text, textSignature) {
  const have = new Set(tokens(text));
  for (const term of textSignature || []) {
    const need = tokens(term);
    if (!need.length) continue;
    if (need.every((t) => have.has(t))) return true;
  }
  return false;
}

/**
 * The per-concept × per-deal coverage matrix, precomputed so a phrasebook or
 * filter page reads its coverage footer out of deal_summaries in the same
 * round trip as the page itself ("speed is a feature", II.7).
 *
 * @param {Array<{key, text_signature, status, version}>} concepts
 * @param {Array<object>} coverageRows buildCoverageIndex output
 * @param {Map<string, {matched: Map<string, number>, date_fuzzy: Map<string, number>}>} matchedByConcept
 *   concept key -> per-deal matched / date-fuzzy counts from the concept's
 *   COMPILED PREDICATE (typed matching; never the text signature)
 * @param {string[]} dealIds
 */
function buildCoverageMatrix(concepts, coverageRows, matchedByConcept, dealIds) {
  const byDeal = new Map(dealIds.map((d) => [d, []]));
  for (const r of coverageRows) if (byDeal.has(r.deal_id)) byDeal.get(r.deal_id).push(r);

  const matrix = [];
  for (const c of [...concepts].sort((a, b) => a.key.localeCompare(b.key))) {
    const m = matchedByConcept.get(c.key) || { matched: new Map(), date_fuzzy: new Map() };
    for (const dealId of [...dealIds].sort()) {
      let openWorld = 0;
      let guardFailed = 0;
      for (const r of byDeal.get(dealId) || []) {
        if (!matchesSignature(r.span_text, c.text_signature)) continue;
        if (r.reason === 'open_world') openWorld += 1;
        else guardFailed += 1;
      }
      matrix.push({
        concept_key: c.key,
        concept_version: c.version ?? null,
        concept_status: c.status,
        deal_id: dealId,
        matched: m.matched.get(dealId) || 0,
        open_world: openWorld,
        guard_failed: guardFailed,
        date_fuzzy: m.date_fuzzy.get(dealId) || 0,
        signature_terms: (c.text_signature || []).length,
      });
    }
  }
  return matrix;
}

/** Totals over a coverage matrix, for the publish report. */
function summarizeMatrix(matrix) {
  const t = { cells: matrix.length, matched: 0, open_world: 0, guard_failed: 0, date_fuzzy: 0 };
  const byConcept = new Map();
  for (const c of matrix) {
    t.matched += c.matched;
    t.open_world += c.open_world;
    t.guard_failed += c.guard_failed;
    t.date_fuzzy += c.date_fuzzy;
    const e = byConcept.get(c.concept_key) || { matched: 0, open_world: 0, guard_failed: 0, date_fuzzy: 0, deals: 0 };
    e.matched += c.matched;
    e.open_world += c.open_world;
    e.guard_failed += c.guard_failed;
    e.date_fuzzy += c.date_fuzzy;
    if (c.matched > 0) e.deals += 1;
    byConcept.set(c.concept_key, e);
  }
  return { totals: t, by_concept: Object.fromEntries([...byConcept.entries()].sort()) };
}

module.exports = {
  COVERAGE_VERSION,
  REASONS,
  buildCoverageIndex,
  tokens,
  matchesSignature,
  buildCoverageMatrix,
  summarizeMatrix,
};
