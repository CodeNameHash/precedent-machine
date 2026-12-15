// WP-V5-018c-front-door/019 — saved queries + shareable links: IR URL
// round-trip (encode -> decode -> validate === identical object).

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { encodeIrForUrl, decodeIrFromUrl, buildShareUrl } = require('../../../lib/storylines/ir-url');

const SIMPLE_IR = {
  kind: 'FILTER_LIST',
  level: 'deal',
  select: { union: [{ source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'exclusivity_declined' }] }] },
};

const CONCEPT_REF_IR = { kind: 'PHRASEBOOK', level: 'deal', concept_ref: 'exclusivity_declined' };

test('encode -> decode round-trips to a deeply-equal IR object', () => {
  const encoded = encodeIrForUrl(SIMPLE_IR);
  assert.equal(typeof encoded, 'string');
  // base64url: no +, /, or = characters, safe to place raw in a query string
  assert.doesNotMatch(encoded, /[+/=]/);
  const decoded = decodeIrFromUrl(encoded);
  assert.equal(decoded.ok, true);
  assert.deepEqual(decoded.ir, SIMPLE_IR);
});

test('round-trips a concept_ref IR the same way', () => {
  const decoded = decodeIrFromUrl(encodeIrForUrl(CONCEPT_REF_IR));
  assert.equal(decoded.ok, true);
  assert.deepEqual(decoded.ir, CONCEPT_REF_IR);
});

test('refuses to encode an IR that fails validation', () => {
  assert.throws(() => encodeIrForUrl({ kind: 'NOT_A_KIND' }), /IR_INVALID|refusing to encode/);
});

test('decode of garbage input is a typed failure, never a throw', () => {
  assert.deepEqual(decodeIrFromUrl(''), { ok: false, reason: 'empty' });
  assert.equal(decodeIrFromUrl('!!!not-base64!!!').ok, false);
  assert.equal(decodeIrFromUrl(Buffer.from('not json').toString('base64url')).ok, false);
  assert.equal(decodeIrFromUrl(Buffer.from(JSON.stringify({ kind: 'BOGUS' })).toString('base64url')).ok, false);
});

test('buildShareUrl embeds both q (IR) and nl (display text), and q alone round-trips', () => {
  const url = buildShareUrl({ ir: SIMPLE_IR, nl: 'turning down exclusivity' });
  const parsed = new URL(url, 'http://localhost');
  assert.equal(parsed.pathname, '/storylines');
  assert.equal(parsed.searchParams.get('nl'), 'turning down exclusivity');
  const decoded = decodeIrFromUrl(parsed.searchParams.get('q'));
  assert.equal(decoded.ok, true);
  assert.deepEqual(decoded.ir, SIMPLE_IR);
});
