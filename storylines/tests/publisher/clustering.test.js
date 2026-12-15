// WP-V5-014 — clustering determinism and the II.7 clustering method.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { normalizeSpan, shingles, maskNumerics, nameVariants } = require('../../lib/publish/normalize');
const { signature, estimateJaccard, cluster, medoid, mapClusterIds } = require('../../lib/publish/minhash');
const { buildPhraseIndex, attrHash, attrSlice, qualityScore, KEY_ATTRS } = require('../../lib/publish/cluster');
const { A1, A2, A3, makeLedger } = require('./fixtures');

const NAMES_1 = ['Alpha Corp.', 'Beta Holdings'];
const NAMES_2 = ['Gamma Inc.', 'Delta LLC'];

test('normalization replaces parties, dates and numerics with TYPED placeholders', () => {
  const n = normalizeSpan(A1, NAMES_1);
  assert.ok(n.includes('<party>'), 'party name masked');
  assert.ok(n.includes('<date>'), 'date masked');
  assert.ok(n.includes('<money>'), 'money masked');
  assert.ok(!/alpha/.test(n), 'no party name survives');
  assert.ok(!/42/.test(n), 'no bare numeral survives');
  // Typed, not blanked: a money placeholder is not a date placeholder.
  assert.notEqual(normalizeSpan('$42.00', []), normalizeSpan('March 3, 2020', []));
});

test('normalization is a pure function — same inputs, same output, every time', () => {
  const runs = new Set();
  for (let i = 0; i < 25; i += 1) runs.add(normalizeSpan(A1, NAMES_1));
  assert.equal(runs.size, 1);
});

test('two narrations that differ only in party/date/number normalize identically', () => {
  assert.equal(normalizeSpan(A1, NAMES_1), normalizeSpan(A2, NAMES_2));
});

test('a genuinely different narration does NOT normalize to the same text', () => {
  assert.notEqual(normalizeSpan(A1, NAMES_1), normalizeSpan(A3, NAMES_1));
});

test('nameVariants strips corporate suffixes but never over-generalizes short words', () => {
  assert.deepEqual(nameVariants('Dyax Corp.').includes('Dyax'), true);
  assert.equal(nameVariants('The').length, 0, 'short common words are never masked');
  assert.equal(nameVariants('BCPE Pequod Buyer, Inc.').includes('BCPE Pequod Buyer'), true);
});

test('maskNumerics keeps a scaled money amount as one token', () => {
  assert.equal(maskNumerics('$2.0 billion'), '<money>');
});

test('shingles are word 3-grams (II.7)', () => {
  assert.deepEqual(shingles('a b c d'), ['a b c', 'b c d']);
  assert.deepEqual(shingles('a b'), ['a b'], 'short spans still yield one shingle');
  assert.deepEqual(shingles(''), []);
});

test('MinHash signatures are deterministic and estimate Jaccard sanely', () => {
  const s1 = signature(shingles(normalizeSpan(A1, NAMES_1)));
  const s1b = signature(shingles(normalizeSpan(A1, NAMES_1)));
  assert.deepEqual([...s1], [...s1b]);
  const s2 = signature(shingles(normalizeSpan(A2, NAMES_2)));
  assert.equal(estimateJaccard(s1, s2), 1, 'identical normalized text ⇒ identical signature');
  const s3 = signature(shingles(normalizeSpan(A3, NAMES_1)));
  assert.ok(estimateJaccard(s1, s3) < 0.5, 'unrelated narration is below the merge bar');
});

test('components are independent of input order', () => {
  const items = [
    { key: 'k1', shingles: shingles(normalizeSpan(A1, NAMES_1)) },
    { key: 'k2', shingles: shingles(normalizeSpan(A2, NAMES_2)) },
    { key: 'k3', shingles: shingles(normalizeSpan(A3, NAMES_1)) },
  ];
  const a = cluster(items);
  const b = cluster([...items].reverse());
  assert.deepEqual(a.components, b.components);
  assert.equal(a.components.length, 2, 'A1/A2 merge; A3 stands alone');
});

test('medoid — and therefore the cluster id — is a pure function of membership', () => {
  const items = [
    { key: 'k1', shingles: shingles(normalizeSpan(A1, NAMES_1)) },
    { key: 'k2', shingles: shingles(normalizeSpan(A2, NAMES_2)) },
  ];
  const r = cluster(items);
  const comp = r.components.find((c) => c.length === 2);
  assert.equal(medoid(comp, r.signatures), medoid([...comp].reverse(), r.signatures));
});

test('attr_hash is keyed on the FIXED semantic slice, not on bookkeeping attrs', () => {
  const base = { action_type: 'ioi_submitted', channel: 'letter', attrs: { context: 'topping' } };
  const noise = { ...base, attrs: { context: 'topping', _r4_attrs_note: 'whatever', on_behalf_of: 'x' } };
  assert.equal(attrHash(base), attrHash(noise), 'bookkeeping attrs do not shatter a group');
  const different = { ...base, attrs: { context: 'initial' } };
  assert.notEqual(attrHash(base), attrHash(different), 'a semantic attr does split a group');
  assert.ok(KEY_ATTRS.includes('context'));
  assert.equal(attrSlice(base)['attrs.context'], 'topping');
});

test('attr_hash is invariant to key insertion order', () => {
  const a = { action_type: 'x', channel: 'call', valence: 'positive', attrs: { context: 'a', scope: 'b' } };
  const b = { action_type: 'x', valence: 'positive', channel: 'call', attrs: { scope: 'b', context: 'a' } };
  assert.equal(attrHash(a), attrHash(b));
});

test('quality_score is deterministic, bounded, and never lets a guard failure outrank a pass', () => {
  const pass = { verbatim_span: 'x'.repeat(180), guard_passed: true, date_kind: 'stated', confidence: 0.9 };
  const fail = { ...pass, guard_passed: false };
  const q = qualityScore(pass, 2);
  assert.equal(q, qualityScore(pass, 2));
  assert.ok(q >= 0 && q <= 1);
  assert.ok(qualityScore(fail, 2) < q);
});

test('buildPhraseIndex is bit-identical across two runs over unchanged input', () => {
  const l = makeLedger();
  const r1 = buildPhraseIndex(l.actions, { namesByAction: l.namesByAction, participantsByAction: l.participantsByAction });
  const r2 = buildPhraseIndex(l.actions, { namesByAction: l.namesByAction, participantsByAction: l.participantsByAction });
  assert.deepEqual(r1.rows, r2.rows);
  assert.deepEqual(r1.stats, r2.stats);
  assert.deepEqual(r1.clusterMap, r2.clusterMap);
});

test('buildPhraseIndex output is independent of the order actions arrive in', () => {
  const l = makeLedger();
  const forward = buildPhraseIndex(l.actions, { namesByAction: l.namesByAction, participantsByAction: l.participantsByAction });
  const backward = buildPhraseIndex([...l.actions].reverse(), {
    namesByAction: l.namesByAction,
    participantsByAction: l.participantsByAction,
  });
  assert.deepEqual(forward.rows, backward.rows);
});

test('every indexed action gets exactly one phrase_index row, none dropped', () => {
  const l = makeLedger();
  const r = buildPhraseIndex(l.actions, { namesByAction: l.namesByAction, participantsByAction: l.participantsByAction });
  assert.equal(r.rows.length, l.actions.length);
  assert.deepEqual(
    r.rows.map((x) => x.action_id).sort(),
    l.actions.map((a) => a.id).sort()
  );
});

test('near-duplicate narrations of the same type land in ONE cluster', () => {
  const l = makeLedger();
  const r = buildPhraseIndex(l.actions, { namesByAction: l.namesByAction, participantsByAction: l.participantsByAction });
  const byAction = new Map(r.rows.map((x) => [x.action_id, x]));
  assert.equal(byAction.get('a1').phrase_cluster_id, byAction.get('a2').phrase_cluster_id);
  assert.notEqual(byAction.get('a1').phrase_cluster_id, byAction.get('a3').phrase_cluster_id);
});

test('cluster ids survive a recluster via maximum-overlap mapping (II.7 stability contract)', () => {
  const newClusters = new Map([
    ['newA', ['s1', 's2', 's3']],
    ['newB', ['s9']],
  ]);
  const prior = new Map([
    ['oldA', ['s1', 's2']],
    ['oldZ', ['s7']],
  ]);
  const { assigned, map } = mapClusterIds(newClusters, prior);
  assert.equal(assigned.get('newA'), 'oldA', 'the overlapping cluster keeps its saved id');
  assert.equal(assigned.get('newB'), 'newB', 'a genuinely new cluster keeps its own id');
  assert.equal(map.length, 1);
  assert.ok(map[0].overlap_share > 0 && map[0].overlap_share <= 1);
});

test('with no prior clusters the mapping is the identity and writes no map rows', () => {
  const { assigned, map } = mapClusterIds(new Map([['c1', ['s1']]]), new Map());
  assert.equal(assigned.get('c1'), 'c1');
  assert.equal(map.length, 0);
});

test('a prior cluster is claimed at most once', () => {
  const newClusters = new Map([
    ['n1', ['s1', 's2']],
    ['n2', ['s1']],
  ]);
  const prior = new Map([['old', ['s1', 's2']]]);
  const { assigned } = mapClusterIds(newClusters, prior);
  const ids = [assigned.get('n1'), assigned.get('n2')];
  assert.equal(new Set(ids).size, 2, 'two clusters never collapse onto one id');
});

test('an unchanged recluster emits NO cluster_id_map rows (idempotency regression)', () => {
  const l = makeLedger();
  const first = buildPhraseIndex(l.actions, {
    namesByAction: l.namesByAction,
    participantsByAction: l.participantsByAction,
  });
  // Feed the first run's clusters back in as prior, exactly as a republish does.
  const second = buildPhraseIndex(l.actions, {
    namesByAction: l.namesByAction,
    participantsByAction: l.participantsByAction,
    priorClusters: first.clusters,
  });
  assert.deepEqual(second.clusterMap, [], 'an identity remap is not a change');
  assert.deepEqual(second.rows, first.rows, 'ids survive the republish unchanged');
});

test('an identity remap is suppressed but a genuine remap is recorded', () => {
  const identity = mapClusterIds(new Map([['c1', ['s1']]]), new Map([['c1', ['s1']]]));
  assert.deepEqual(identity.map, []);
  assert.equal(identity.assigned.get('c1'), 'c1');
  const renamed = mapClusterIds(new Map([['c2', ['s1']]]), new Map([['c1', ['s1']]]));
  assert.equal(renamed.map.length, 1);
  assert.equal(renamed.assigned.get('c2'), 'c1');
});
