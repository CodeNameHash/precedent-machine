// WP-V5-017 (step 15) — TrustStrip skeleton (IV.5 / Part IV: "% narrative
// covered by actions, % quotes verified, open review counts. 'No data'
// states name their reason"). This packet builds the primitive every later
// packet reuses; the full per-deal audit wired to /api/trust/report is
// WP-V5-018c (step 18).
//
// Input: the `coverage` block produced by lib/query-exec/typed.js's
// coverageBlock() — matched/open_world_hits/guard_failed_hits/date_fuzzy/
// per_deal_caps_applied (all typed numbers) + exclusions[] (typed reason +
// count). Nothing here is hardcoded to a fixed exclusion-reason enum —
// exclusions are rendered generically, exactly like the low-recall banner's
// "data-driven from the ledger, not hardcoded" posture (banner.js).

'use strict';

const React = require('react');
const { TypedNumber } = require('./TypedNumber');

/** Deterministic label transform, not invented prose (IV.5 rule 2b). */
function humanizeReason(code) {
  if (!code) return 'reason not recorded';
  return String(code).replace(/_/g, ' ');
}

const CORE_ROWS = [
  { key: 'matched', label: 'matched' },
  { key: 'open_world_hits', label: 'open-world' },
  { key: 'guard_failed_hits', label: 'guard-failed' },
  { key: 'date_fuzzy', label: 'date-fuzzy' },
  { key: 'per_deal_caps_applied', label: 'per-deal caps applied' },
];

function coverageRow(label, number) {
  return React.createElement(
    'div',
    { className: 'mtx-trust-row', key: label },
    React.createElement('span', { className: 'mtx-trust-row-label' }, label),
    React.createElement(TypedNumber, { number })
  );
}

function exclusionRow(exclusion, idx) {
  const dealCount = Array.isArray(exclusion.deal_ids) ? exclusion.deal_ids.length : null;
  return React.createElement(
    'div',
    { className: 'mtx-trust-exclusion', key: `${exclusion.reason}-${idx}` },
    React.createElement('span', { className: 'mtx-trust-exclusion-reason' }, humanizeReason(exclusion.reason)),
    exclusion.stage
      ? React.createElement('span', { className: 'mtx-trust-exclusion-stage' }, `(${exclusion.stage})`)
      : null,
    React.createElement(TypedNumber, { number: exclusion.count }),
    dealCount !== null
      ? React.createElement('span', { className: 'mtx-trust-exclusion-deals' }, `${dealCount} deal${dealCount === 1 ? '' : 's'}`)
      : null
  );
}

/**
 * TrustStrip skeleton. `coverage` is required and typed — when the caller
 * has no coverage block yet (e.g. this stub shell with no query executed),
 * render the named-reason empty state instead of fabricating zeros.
 */
function TrustStrip({ coverage = null, emptyReason = null, className = null }) {
  const cls = ['mtx-trust-strip', className].filter(Boolean).join(' ');

  if (!coverage) {
    return React.createElement(
      'div',
      { className: cls, 'data-state': 'no-coverage' },
      React.createElement(
        'p',
        { className: 'mtx-trust-empty' },
        `TrustStrip: no coverage data — ${emptyReason || 'not computed for this view yet'}`
      )
    );
  }

  const rows = CORE_ROWS.filter((r) => coverage[r.key]).map((r) => coverageRow(r.label, coverage[r.key]));
  const exclusions = Array.isArray(coverage.exclusions) ? coverage.exclusions : [];

  return React.createElement(
    'div',
    { className: cls, 'data-state': 'has-coverage' },
    React.createElement('div', { className: 'mtx-trust-rows' }, rows),
    coverage.capped
      ? React.createElement(
          'p',
          { className: 'mtx-trust-capped' },
          `capped at ${coverage.cap && typeof coverage.cap.value === 'number' ? coverage.cap.value : '—'}`
        )
      : null,
    exclusions.length
      ? React.createElement(
          'div',
          { className: 'mtx-trust-exclusions' },
          React.createElement('p', { className: 'mtx-trust-exclusions-label' }, 'exclusions'),
          exclusions.map(exclusionRow)
        )
      : null
  );
}

module.exports = { TrustStrip, humanizeReason, CORE_ROWS };
