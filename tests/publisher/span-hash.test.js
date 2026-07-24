// WP-V5-014 — span_hash agreement with the WP-V5-015 executor.
//
// II.7: "Serving compares phrase_index.span_hash against the live span at
// render; a mismatch flags the deal for republish rather than serving a stale
// quote silently." That only works if the publisher and the executor hash the
// same way. They do — structurally, because the publisher imports the
// executor's function — and this suite proves the property rather than the
// import.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { spanHash, SPAN_HASH_ALGO, contentHash, canonicalJson, fnv1a32 } = require('../../lib/publish/hash');
const { defaultSpanHash, SPAN_HASH_ALGO: EXEC_ALGO } = require('../../lib/query-exec/kinds/phrasebook');
const { buildPhraseIndex } = require('../../lib/publish/cluster');
const { makeLedger, A1 } = require('./fixtures');

test('span_hash is sha256 hex of the exact stored span', () => {
  assert.equal(SPAN_HASH_ALGO, 'sha256');
  assert.equal(spanHash(A1), crypto.createHash('sha256').update(A1, 'utf8').digest('hex'));
  assert.equal(spanHash(A1).length, 64);
});

test('publisher and executor agree on the algorithm token', () => {
  assert.equal(SPAN_HASH_ALGO, EXEC_ALGO);
});

test('publisher and executor produce the same hash for every fixture span', () => {
  const l = makeLedger();
  for (const a of l.actions) {
    assert.equal(spanHash(a.verbatim_span), defaultSpanHash(a.verbatim_span));
  }
});

test('every phrase_index row carries the hash of its own live span', () => {
  const l = makeLedger();
  const r = buildPhraseIndex(l.actions, { namesByAction: l.namesByAction, participantsByAction: l.participantsByAction });
  const byId = new Map(l.actions.map((a) => [a.id, a]));
  for (const row of r.rows) {
    assert.equal(row.span_hash, defaultSpanHash(byId.get(row.action_id).verbatim_span));
  }
});

test('a single edited character changes the hash — the staleness check has teeth', () => {
  const l = makeLedger();
  const r = buildPhraseIndex(l.actions, { namesByAction: l.namesByAction, participantsByAction: l.participantsByAction });
  const row = r.rows[0];
  const live = l.actions.find((a) => a.id === row.action_id).verbatim_span;
  assert.notEqual(row.span_hash, defaultSpanHash(`${live} `));
});

test('null and empty spans hash to the same defined value in both modules', () => {
  assert.equal(spanHash(null), defaultSpanHash(null));
  assert.equal(spanHash(''), defaultSpanHash(''));
});

test('canonical JSON sorts keys at every depth, so content hashes are order-free', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: 2, c: 3 } }), '{"a":{"c":3,"d":2},"b":1}');
  assert.equal(contentHash({ b: 1, a: 2 }), contentHash({ a: 2, b: 1 }));
  assert.notEqual(contentHash({ a: 1 }), contentHash({ a: 2 }));
});

test('the seeded 32-bit hash is stable and unsigned', () => {
  assert.equal(fnv1a32('abc', 7), fnv1a32('abc', 7));
  assert.notEqual(fnv1a32('abc', 7), fnv1a32('abc', 8));
  assert.ok(fnv1a32('abc', 7) >= 0 && fnv1a32('abc', 7) <= 0xffffffff);
});
