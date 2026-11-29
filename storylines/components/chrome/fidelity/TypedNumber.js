// WP-V5-017 (step 15) — IV.5 rule 1 fidelity primitive: "Numbers travel
// typed, format at the edge." This is the ONE client-side formatter every
// later packet reuses; nothing else may call toFixed/toLocaleString on a
// serving value. Written as plain React.createElement (no JSX) so
// tests/ui/*.test.js can `require()` and render it directly under
// `node --test` with no build step.
//
// Input shape matches lib/query-exec/typed.js's typedNumber()/typedCount()/
// typedDays() envelope: {value, unit, basis_ref, reason?, _basis?}. A bare
// number or string is a payload-builder bug — reject loudly rather than
// silently coercing it, so misuse fails fast in dev instead of shipping an
// unlabeled, uninspectable number.
//
// Design-polish pass (Ben, 2026-07-25): the original renderer only knew
// 'count'/'days'/'usd'/'rate' and fell back to "<value> <unit>" for anything
// else — which is exactly how live envelopes carrying 'usd_per_share' and
// 'pct' ended up on screen as "63.15 usd_per_share" / "12.41 pct". This pass
// adds the missing unit cases and gives null values a "why?" disclosure
// instead of inlining the raw reason code — the reason code and full basis
// stay in the SAME inspect affordance IV.5 rule 3 requires, just no longer
// spelled out in the one-line summary a partner reads at a glance.

'use strict';

const React = require('react');

/** Throws unless `input` is a well-formed typed-number envelope. */
function validateTypedNumber(input) {
  if (typeof input === 'number' || typeof input === 'string') {
    throw new TypeError(
      'TypedNumber: received a bare value — pass {value, unit, basis_ref}, never a preformatted number or string (IV.5 rule 1)'
    );
  }
  if (input === null || typeof input !== 'object') {
    throw new TypeError('TypedNumber: expected a typed-number envelope object, got ' + typeof input);
  }
  if (!('value' in input) || !('unit' in input) || !('basis_ref' in input)) {
    throw new TypeError('TypedNumber: envelope must have value, unit, and basis_ref keys');
  }
  if (input.value !== null && typeof input.value !== 'number') {
    throw new TypeError('TypedNumber: envelope.value must be a number or null');
  }
  if (typeof input.unit !== 'string' || !input.unit) {
    throw new TypeError('TypedNumber: envelope.unit must be a non-empty string');
  }
  if (!input.basis_ref || typeof input.basis_ref !== 'object') {
    throw new TypeError('TypedNumber: envelope.basis_ref must be an object');
  }
}

const INTEGER_FMT = new Intl.NumberFormat('en-US');
const USD_FMT = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const USD_PER_SHARE_FMT = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });

/**
 * Format a validated typed-number envelope for display. The ONLY place a
 * unit-specific format decision is made (III.0 / IV.5 rule 1: "One
 * client-side formatter renders for display").
 */
function formatTypedNumber(num) {
  validateTypedNumber(num);
  if (num.value === null) {
    // Absence is data, never silence: named in the reveal affordance, not
    // inlined into the summary line (see explainNullReason / TypedNumber).
    return '—';
  }
  switch (num.unit) {
    case 'count':
    case 'unitless':
      return INTEGER_FMT.format(num.value);
    case 'days': {
      // Sensible rounding: a day count is never fractional to a reader
      // ("197.5 days" is stored precision, not a display value).
      const rounded = Math.round(num.value);
      return `${INTEGER_FMT.format(rounded)} ${Math.abs(rounded) === 1 ? 'day' : 'days'}`;
    }
    case 'usd':
      return USD_FMT.format(num.value);
    case 'usd_per_share':
      return `${USD_PER_SHARE_FMT.format(num.value)} / share`;
    case 'pct':
    case 'pct_of_equity':
      // Already percentage-scaled at the source (e.g. 12.41 means 12.41%),
      // unlike 'rate' below which is a 0-1 fraction.
      return `${num.value.toFixed(1)}%`;
    case 'rate':
      return `${(num.value * 100).toFixed(1)}%`;
    default:
      // Unknown/registry unit token: show the raw value with its unit, never
      // invent a format for a unit this module doesn't know.
      return `${INTEGER_FMT.format(num.value)} ${num.unit}`;
  }
}

// Deterministic transforms of known null_reason / reason codes into a short
// human sentence (IV.5 rule 2b: no invented prose beyond this fixed map). A
// reason code not in this map is NOT explained here — the "why?" affordance
// falls back to the raw code (never fabricated text), same posture as
// humanizeReason() elsewhere in this codebase.
const NULL_REASON_EXPLANATIONS = {
  unavailable: 'Not available for this record.',
  not_published: 'Not published in the current release.',
  no_published_value: 'No value has been published for this figure.',
  no_signed_package_identified: 'No signed consideration package has been identified for this deal.',
  no_signed_package_projected: 'No signed consideration package could be projected.',
  headline_not_derivable: 'The headline figure could not be derived from the stored components.',
  component_amount_not_stated: "This component's amount was not stated in the source filing.",
  not_a_cohort_or_unresolved: 'Cohort size is not recorded, or the cohort is unresolved.',
  endpoint_date_unresolved: 'A date needed to compute this figure is unresolved.',
  unvalued_stock_component: 'A stock component in this package has not been valued.',
  mixed_value_basis: 'Components use mixed valuation bases and cannot be summed.',
  aggregate_only: 'Only available as an aggregate figure, not a per-deal one.',
  empty_denominator: 'The denominator for this rate is zero.',
  measure_substrate_mismatch_pending_signoff:
    'This measure is under dispute and pending a data-definition sign-off before it can be published.',
  cohort_not_published: 'This cohort has not been published.',
  deal_summary_not_published: 'No deal summary has been published for this deal.',
  stat_not_in_registry: 'This statistic is not in the published registry.',
  stat_not_active: 'This statistic is registered but not currently active.',
};

/** Human sentence for a null reason code, or null if the code is unknown
 *  (the caller then falls back to the raw code — never invented text). */
function explainNullReason(reason) {
  if (!reason) return null;
  return NULL_REASON_EXPLANATIONS[reason] || null;
}

/**
 * The typed-number renderer. Non-null values use a native <details> so the
 * stored-precision value + basis_ref stay inspectable via click with zero
 * client JS. Null values get a distinct, smaller "why?" disclosure — same
 * mechanism, but the visible summary is just "—" (never a raw reason code
 * or a suppression note dumped inline).
 */
function TypedNumber({ number, className = null, note = null }) {
  validateTypedNumber(number);

  if (number.value === null) {
    const reason = number.reason || 'unavailable';
    const explanation = explainNullReason(reason);
    const basisJson = JSON.stringify({ value: null, unit: number.unit, basis_ref: number.basis_ref, reason });
    return React.createElement(
      'span',
      {
        className: ['mtx-typed-number', 'is-null', className].filter(Boolean).join(' '),
        'data-unit': number.unit,
        'data-null-reason': reason,
      },
      React.createElement('span', { className: 'mtx-typed-number-value mtx-typed-number-dash' }, '—'),
      React.createElement(
        'details',
        { className: 'mtx-typed-null-why' },
        React.createElement('summary', null, 'why?'),
        React.createElement(
          'p',
          { className: 'mtx-typed-null-explanation' },
          explanation || `Reason on record: ${String(reason).replace(/_/g, ' ')}.`
        ),
        note ? React.createElement('p', { className: 'mtx-typed-null-note' }, note) : null,
        React.createElement('code', { className: 'mtx-typed-number-basis' }, basisJson)
      )
    );
  }

  const label = formatTypedNumber(number);
  const basisJson = JSON.stringify({ value: number.value, unit: number.unit, basis_ref: number.basis_ref });
  return React.createElement(
    'details',
    { className: ['mtx-typed-number', className].filter(Boolean).join(' '), 'data-unit': number.unit },
    React.createElement('summary', { className: 'mtx-typed-number-value' }, label),
    React.createElement('code', { className: 'mtx-typed-number-basis' }, basisJson)
  );
}

module.exports = { TypedNumber, formatTypedNumber, validateTypedNumber, explainNullReason, NULL_REASON_EXPLANATIONS };
