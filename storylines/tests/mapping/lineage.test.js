// WP-V5-011 — lineage-key determinism (II.2). No DB.
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const {
  actionLineageKey,
  participantSetHash,
  childLineageKey,
  linkLineageKey,
  deterministicUuid,
  sanitizeQuote,
} = require('../../lib/mapping/lineage');

const SPAN = { filing_version_id: 'fv-1', char_start: 100, char_end: 240 };
const P1 = { party_id: 'aaa', role: 'actor' };
const P2 = { party_id: 'bbb', role: 'counterparty' };
const P3 = { party_id: 'ccc', role: 'present' };

test('same input -> same key (pure, replayable)', () => {
  const k1 = actionLineageKey(SPAN, [P1, P2, P3], 0);
  const k2 = actionLineageKey({ ...SPAN }, [{ ...P1 }, { ...P2 }, { ...P3 }], 0);
  assert.equal(k1, k2);
  assert.match(k1, /^[0-9a-f]{64}$/);
});

test('participant order is irrelevant', () => {
  const a = actionLineageKey(SPAN, [P1, P2, P3], 0);
  const b = actionLineageKey(SPAN, [P3, P1, P2], 0);
  const c = actionLineageKey(SPAN, [P2, P3, P1], 0);
  assert.equal(a, b);
  assert.equal(a, c);
  assert.equal(participantSetHash([P1, P2]), participantSetHash([P2, P1]));
});

test('every component of the II.2 quintuple is load-bearing', () => {
  const base = actionLineageKey(SPAN, [P1, P2], 0);
  assert.notEqual(actionLineageKey({ ...SPAN, filing_version_id: 'fv-2' }, [P1, P2], 0), base);
  assert.notEqual(actionLineageKey({ ...SPAN, char_start: 101 }, [P1, P2], 0), base);
  assert.notEqual(actionLineageKey({ ...SPAN, char_end: 241 }, [P1, P2], 0), base);
  assert.notEqual(actionLineageKey(SPAN, [P1], 0), base);
  assert.notEqual(actionLineageKey(SPAN, [P1, { ...P2, role: 'subject' }], 0), base);
  assert.notEqual(actionLineageKey(SPAN, [P1, P2], 1), base); // emission ordinal
});

test('child and link keys are deterministic and namespaced', () => {
  const a = actionLineageKey(SPAN, [P1], 0);
  assert.equal(childLineageKey(a, 'position', 'm1|price_per_share|p1'), childLineageKey(a, 'position', 'm1|price_per_share|p1'));
  assert.notEqual(childLineageKey(a, 'position', 'x'), childLineageKey(a, 'posture', 'x'));
  assert.equal(linkLineageKey(a, 'retells', 'b'), linkLineageKey(a, 'retells', 'b'));
  assert.notEqual(linkLineageKey(a, 'retells', 'b'), linkLineageKey(a, 'supersedes', 'b'));
});

test('deterministicUuid is stable, uuid-shaped, and input-sensitive', () => {
  const u1 = deterministicUuid('action:abc');
  const u2 = deterministicUuid('action:abc');
  const u3 = deterministicUuid('action:abd');
  assert.equal(u1, u2);
  assert.notEqual(u1, u3);
  assert.match(u1, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('sanitizeQuote strips control/zero-width chars, folds whitespace, preserves content', () => {
  const zw = String.fromCharCode(0x200b);
  const bell = String.fromCharCode(7);
  assert.equal(sanitizeQuote(`  the parties${zw} terminated\n   negotiations${bell} `), 'the parties terminated negotiations');
  // curly quotes and punctuation are verbatim-preserved
  assert.equal(sanitizeQuote('“best and final” offer'), '“best and final” offer');
  assert.equal(sanitizeQuote(null), null);
});
