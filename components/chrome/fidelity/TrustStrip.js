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
const { formatReleaseLabel } = require('../../../lib/storylines/release-stamp');

/** Deterministic label transform, not invented prose (IV.5 rule 2b). */
function humanizeReason(code) {
  if (!code) return 'reason not recorded';
  return String(code).replace(/_/g, ' ');
}

// Gate-review follow-up (commit 856a752, guard-key rename): coverage used to
// carry one "guard failed" count with two different meanings folded into it.
// It is now two typed counts:
//   signature_guard_failed_hits — guard-failed spans in the OPEN-WORLD POOL
//     (what the typed answer did NOT reach)
//   served_rows_guard_flagged   — rows IN THIS ANSWER whose guard failed
//     (flag-never-drop: served, flagged, never silently dropped)
// query-exec keeps `guard_failed_hits` only as a DEPRECATED alias of the
// first (see lib/query-exec/typed.js's `deprecated_aliases`); this strip
// reads the two real keys directly and never the alias.
const CORE_ROWS = [
  { key: 'matched', label: 'matched' },
  { key: 'open_world_hits', label: 'open-world' },
  { key: 'signature_guard_failed_hits', label: 'guard-failed (open-world pool)' },
  { key: 'served_rows_guard_flagged', label: 'guard-flagged (served rows)' },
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
 * Gate-review M2 fix: the release + as-of stamp — "% narrative covered" is
 * meaningless if the reader can't tell whether it was pinned to a published
 * release or read live off L2 (where a post-publish resolver run would drift
 * silently). Renders from either an explicit `release` prop (the real,
 * dynamically-resolved stamp — phrasebook/library pages pass this) or a
 * `coverage.release` fallback embedded by the caller's own view-model
 * builder (the deal page's path — it bypasses query-exec entirely and reads
 * L2 directly, so components/storylines/deal/lib.js embeds a STATIC,
 * honestly-labeled disclosure rather than a fabricated pin).
 */
/**
 * Design-polish pass (Ben, 2026-07-25): a clean release strip, not a debug
 * line — ordinal, short id, and published date as one quiet sentence (the
 * words still come straight from formatReleaseLabel, IV.5 rule 2b: no
 * invented prose), styled as a strip rather than a paragraph.
 */
function releaseRow(release) {
  return React.createElement(
    'p',
    { className: 'mtx-trust-release', 'data-testid': 'trust-release-stamp', 'data-as-of': release.as_of },
    formatReleaseLabel(release)
  );
}

/**
 * Gate-review follow-up (commit 856a752): query-exec's low-recall banner
 * rides on effectively every result now. Rendered here the same way the
 * phrasebook page renders its own top-level banner.message, so any TrustStrip
 * consumer gets it for free.
 */
function bannerRow(banner) {
  return React.createElement(
    'p',
    { className: 'mtx-trust-banner', 'data-testid': 'trust-banner', 'data-banner-code': banner.code || null },
    banner.message || JSON.stringify(banner)
  );
}

/**
 * TrustStrip skeleton. `coverage` is required and typed — when the caller
 * has no coverage block yet (e.g. this stub shell with no query executed),
 * render the named-reason empty state instead of fabricating zeros. `release`
 * and `banner` are optional and render even when `coverage` is absent (a
 * page may know its release stamp before it has run a query).
 */
function TrustStrip({ coverage = null, release = null, banner = null, emptyReason = null, className = null }) {
  const cls = ['mtx-trust-strip', className].filter(Boolean).join(' ');
  const effectiveRelease = release || (coverage && coverage.release) || null;
  const effectiveBanner = banner || (coverage && coverage.banner) || null;
  const header = [
    effectiveRelease ? releaseRow(effectiveRelease) : null,
    effectiveBanner ? bannerRow(effectiveBanner) : null,
  ];

  if (!coverage) {
    // Design-polish pass (Ben, 2026-07-25): "TrustStrip: no coverage data —
    // no coverage block on this page — release stamp only" was literal
    // debug text on every page that only has a release stamp to show. When
    // there's a release or banner to disclose, that strip speaks for
    // itself — no narration needed. The named-reason empty state (IV.5:
    // "'no data' states name their reason") is reserved for when there is
    // truly nothing to disclose at all.
    const hasSomethingToShow = Boolean(effectiveRelease || effectiveBanner);
    return React.createElement(
      'div',
      { className: cls, 'data-state': 'no-coverage' },
      ...header,
      hasSomethingToShow
        ? null
        : React.createElement(
            'p',
            { className: 'mtx-trust-empty' },
            `no coverage data — ${emptyReason || 'not computed for this view yet'}`
          )
    );
  }

  const rows = CORE_ROWS.filter((r) => coverage[r.key]).map((r) => coverageRow(r.label, coverage[r.key]));
  const exclusions = Array.isArray(coverage.exclusions) ? coverage.exclusions : [];

  return React.createElement(
    'div',
    { className: cls, 'data-state': 'has-coverage' },
    ...header,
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
