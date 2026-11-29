// WP-V5-017 (step 15) — typed-number renderer unit tests (IV.5 rule 1: bare
// numbers rejected; the render function is the fidelity primitive itself,
// not a mock of it).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const { TypedNumber, formatTypedNumber, validateTypedNumber, explainNullReason } = require('../../components/chrome/fidelity/TypedNumber');

test('validateTypedNumber: rejects a bare number', () => {
  assert.throws(() => validateTypedNumber(42), /bare value/);
});

test('validateTypedNumber: rejects a preformatted string', () => {
  assert.throws(() => validateTypedNumber('$1,234.00'), /bare value/);
});

test('validateTypedNumber: rejects an envelope missing basis_ref', () => {
  assert.throws(() => validateTypedNumber({ value: 1, unit: 'count' }), /basis_ref/);
});

test('validateTypedNumber: accepts a well-formed envelope', () => {
  assert.doesNotThrow(() => validateTypedNumber({ value: 3, unit: 'count', basis_ref: { table: 'actions', id: '1' } }));
});

test('formatTypedNumber: count uses thousands separators', () => {
  const out = formatTypedNumber({ value: 12345, unit: 'count', basis_ref: { table: 't', id: '1' } });
  assert.equal(out, '12,345');
});

test('formatTypedNumber: days pluralizes correctly', () => {
  assert.equal(formatTypedNumber({ value: 1, unit: 'days', basis_ref: { table: 't', id: null } }), '1 day');
  assert.equal(formatTypedNumber({ value: 45, unit: 'days', basis_ref: { table: 't', id: null } }), '45 days');
});

test('formatTypedNumber: usd formats as currency', () => {
  const out = formatTypedNumber({ value: 1500000000, unit: 'usd', basis_ref: { table: 't', id: '1' } });
  assert.equal(out, '$1,500,000,000.00');
});

test('formatTypedNumber: rate formats as a percentage', () => {
  assert.equal(formatTypedNumber({ value: 0.256, unit: 'rate', basis_ref: { table: 't', id: '1' } }), '25.6%');
});

test('formatTypedNumber: null value renders an em-dash, never blank or zero — the reason lives in the "why?" affordance, not this string', () => {
  const out = formatTypedNumber({ value: null, unit: 'usd', basis_ref: { table: 't', id: null }, reason: 'not_published' });
  assert.equal(out, '—');
  assert.doesNotMatch(out, /^0/);
});

test('formatTypedNumber: unknown unit falls back to value + unit, never invents a format', () => {
  const out = formatTypedNumber({ value: 7, unit: 'headcount', basis_ref: { table: 't', id: '1' } });
  assert.equal(out, '7 headcount');
});

test('formatTypedNumber: usd_per_share formats as a per-share dollar figure', () => {
  const out = formatTypedNumber({ value: 63.15, unit: 'usd_per_share', basis_ref: { table: 't', id: '1' } });
  assert.equal(out, '$63.15 / share');
});

test('formatTypedNumber: pct formats to one decimal with a percent sign (already percentage-scaled)', () => {
  const out = formatTypedNumber({ value: 12.41, unit: 'pct', basis_ref: { table: 't', id: '1' } });
  assert.equal(out, '12.4%');
});

test('formatTypedNumber: days rounds to a sensible integer, never showing stored fractional precision', () => {
  assert.equal(formatTypedNumber({ value: 197.5, unit: 'days', basis_ref: { table: 't', id: null } }), '198 days');
});

test('formatTypedNumber: unitless counts render as a plain number, never "<n> unitless"', () => {
  assert.equal(formatTypedNumber({ value: 3, unit: 'unitless', basis_ref: { table: 't', id: '1' } }), '3');
});

test('TypedNumber component: renders the formatted value and keeps the raw envelope inspectable', () => {
  const html = renderToStaticMarkup(
    React.createElement(TypedNumber, { number: { value: 42, unit: 'count', basis_ref: { table: 'actions', id: 'a1' } } })
  );
  assert.match(html, /<details/);
  assert.match(html, />42</);
  assert.match(html, /basis_ref.*table.*actions.*id.*a1/);
});

test('TypedNumber component: throws (does not silently render) on a bare number prop', () => {
  assert.throws(() => renderToStaticMarkup(React.createElement(TypedNumber, { number: 99 })), /bare value/);
});

test('TypedNumber component: a null value renders a plain em-dash plus a "why?" affordance, never the raw reason code inline', () => {
  const html = renderToStaticMarkup(
    React.createElement(TypedNumber, {
      number: { value: null, unit: 'usd', basis_ref: { table: 't', id: null }, reason: 'measure_substrate_mismatch_pending_signoff' },
    })
  );
  assert.match(html, />—</);
  assert.doesNotMatch(html, />—\s*\(measure_substrate_mismatch_pending_signoff\)</);
  assert.match(html, /why\?/);
  assert.match(html, /pending a data-definition sign-off/);
  // the raw reason still travels for inspection, just inside the disclosure
  assert.match(html, /measure_substrate_mismatch_pending_signoff/);
});

test('TypedNumber component: an unknown null reason falls back to the raw code in the disclosure, never invented prose', () => {
  const html = renderToStaticMarkup(
    React.createElement(TypedNumber, { number: { value: null, unit: 'usd', basis_ref: { table: 't', id: null }, reason: 'some_new_code' } })
  );
  assert.match(html, /Reason on record: some new code/);
});

test('TypedNumber component: a dispute note (e.g. suppression.note) renders inside the "why?" disclosure when provided', () => {
  const html = renderToStaticMarkup(
    React.createElement(TypedNumber, {
      number: { value: null, unit: 'pct', basis_ref: { table: 't', id: null }, reason: 'measure_substrate_mismatch_pending_signoff' },
      note: 'Ben has not yet ruled on which measure substrate applies.',
    })
  );
  assert.match(html, /Ben has not yet ruled/);
});

test('explainNullReason: known code maps to a fixed sentence; unknown code returns null (never invented)', () => {
  assert.match(explainNullReason('not_published'), /current release/);
  assert.equal(explainNullReason('totally_unknown_code'), null);
});
