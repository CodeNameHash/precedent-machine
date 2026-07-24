// WP-V5-017 (step 15) — typed-number renderer unit tests (IV.5 rule 1: bare
// numbers rejected; the render function is the fidelity primitive itself,
// not a mock of it).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const { TypedNumber, formatTypedNumber, validateTypedNumber } = require('../../components/chrome/fidelity/TypedNumber');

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

test('formatTypedNumber: null value names its typed reason, never renders blank or zero', () => {
  const out = formatTypedNumber({ value: null, unit: 'usd', basis_ref: { table: 't', id: null }, reason: 'not_published' });
  assert.equal(out, '— (not_published)');
  assert.doesNotMatch(out, /^0/);
});

test('formatTypedNumber: unknown unit falls back to value + unit, never invents a format', () => {
  const out = formatTypedNumber({ value: 7, unit: 'headcount', basis_ref: { table: 't', id: '1' } });
  assert.equal(out, '7 headcount');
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
