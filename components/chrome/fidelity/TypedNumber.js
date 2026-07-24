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

/**
 * Format a validated typed-number envelope for display. The ONLY place a
 * unit-specific format decision is made (III.0 / IV.5 rule 1: "One
 * client-side formatter renders for display").
 */
function formatTypedNumber(num) {
  validateTypedNumber(num);
  if (num.value === null) {
    // Absence is data, never silence: name the typed reason, don't render
    // a blank or a fabricated zero.
    return `— (${num.reason || 'unavailable'})`;
  }
  switch (num.unit) {
    case 'count':
      return INTEGER_FMT.format(num.value);
    case 'days':
      return `${INTEGER_FMT.format(num.value)} ${num.value === 1 ? 'day' : 'days'}`;
    case 'usd':
      return USD_FMT.format(num.value);
    case 'rate':
      return `${(num.value * 100).toFixed(1)}%`;
    default:
      // Unknown/registry unit token: show the raw value with its unit, never
      // invent a format for a unit this module doesn't know.
      return `${INTEGER_FMT.format(num.value)} ${num.unit}`;
  }
}

/**
 * The typed-number renderer. Uses a native <details> disclosure so the
 * stored-precision value + basis_ref stay inspectable via click with zero
 * client JS (progressive enhancement — "speed is a feature").
 */
function TypedNumber({ number, className = null }) {
  validateTypedNumber(number);
  const label = formatTypedNumber(number);
  const basisJson = JSON.stringify({ value: number.value, unit: number.unit, basis_ref: number.basis_ref });
  return React.createElement(
    'details',
    { className: ['mtx-typed-number', className].filter(Boolean).join(' '), 'data-unit': number.unit },
    React.createElement('summary', { className: 'mtx-typed-number-value' }, label),
    React.createElement('code', { className: 'mtx-typed-number-basis' }, basisJson)
  );
}

module.exports = { TypedNumber, formatTypedNumber, validateTypedNumber };
