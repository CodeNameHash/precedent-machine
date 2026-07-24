// WP-V5-015 (step 13) — the low-recall banner, driven by the eval ledger.
//
// REBUILD-ROADMAP III.0 (binding): "Query kinds whose underlying action types
// have unmeasured or below-bar recall (per the eval ledger — notably SEQUENCE
// over pause/resume until WP-V5-021 proves resumption recall) render a
// 'coverage: low — extraction recall for X not yet certified' banner. The
// banner is data-driven from the eval ledger, not hardcoded."
//
// The ledger is INJECTED (a map or an async loader). No key list lives here —
// hardcoding one would be exactly the failure the spec names.

'use strict';

const CERTIFIED = 'measured';

/**
 * @param {object|function|null} ledger  map key -> {recall_class, note} or an
 *   async loader (keys) => map
 * @param {string[]} keys registry keys the answer depends on
 * @returns {Promise<object|null>}
 */
async function lowRecallBanner(ledger, keys) {
  const subjects = [...new Set(keys.filter(Boolean))];
  if (!ledger || !subjects.length) return null;
  const map = typeof ledger === 'function' ? await ledger(subjects) : ledger;
  if (!map) return null;
  const uncertified = subjects
    .map((k) => ({ key: k, entry: map[k] }))
    .filter(({ entry }) => entry && entry.recall_class !== CERTIFIED);
  if (!uncertified.length) return null;
  return {
    code: 'coverage_low',
    // Deterministic template over typed fields (IV.5 rule 2b) — never prose.
    template: 'coverage: low — extraction recall for {subjects} not yet certified',
    subjects: uncertified.map(({ key, entry }) => ({
      key,
      recall_class: entry.recall_class ?? null,
      note: entry.note ?? null,
    })),
    source: 'eval_ledger',
  };
}

module.exports = { CERTIFIED, lowRecallBanner };
