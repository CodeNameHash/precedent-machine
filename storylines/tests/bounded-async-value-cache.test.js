'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createBoundedAsyncValueCache } = require('../lib/server/bounded-async-value-cache');

function cache(options = {}) {
  return createBoundedAsyncValueCache({ maxEntries: 2, maxBytes: 8,
    sizeOf: value => value.length, ...options });
}

test('concurrent identical misses share one load and successful values are retained', async () => {
  const selected = cache(); let calls = 0;
  const load = async () => { calls++; return 'four'; };
  assert.deepEqual(await Promise.all([selected.getOrLoad('a', load),
    selected.getOrLoad('a', load)]), ['four', 'four']);
  assert.equal(await selected.getOrLoad('a', load), 'four');
  assert.equal(calls, 1);
});

test('pending entries are entry-bounded and a stale rejection cannot delete a replacement', async () => {
  const selected = cache();
  let rejectOld;
  const old = selected.getOrLoad('a', () => new Promise((_resolve, reject) => { rejectOld = reject; }));
  await selected.getOrLoad('b', async () => 'b');
  await selected.getOrLoad('c', async () => 'c');
  let replacements = 0;
  assert.equal(await selected.getOrLoad('a', async () => { replacements++; return 'new'; }), 'new');
  rejectOld(new Error('old failure'));
  await assert.rejects(old, /old failure/);
  assert.equal(await selected.getOrLoad('a', async () => { replacements++; return 'wrong'; }), 'new');
  assert.equal(replacements, 1);
});

test('entry and byte eviction, oversize values and failures never retain unsafe results', async () => {
  const selected = cache(); const calls = new Map();
  const load = (key, value, fail = false) => async () => {
    calls.set(key, (calls.get(key) || 0) + 1);
    if (fail) throw new Error('load failed');
    return value;
  };
  await selected.getOrLoad('a', load('a', 'aaaa'));
  await selected.getOrLoad('b', load('b', 'bbbb'));
  await selected.getOrLoad('c', load('c', 'cccc'));
  await selected.getOrLoad('a', load('a', 'aaaa'));
  assert.equal(calls.get('a'), 2);
  await selected.getOrLoad('large', load('large', '123456789'));
  await selected.getOrLoad('large', load('large', '123456789'));
  assert.equal(calls.get('large'), 2);
  await assert.rejects(selected.getOrLoad('failed', load('failed', '', true)), /load failed/);
  assert.equal(await selected.getOrLoad('failed', load('failed', 'ok')), 'ok');
  assert.equal(calls.get('failed'), 2);
});

test('combined retained values obey the byte limit and hits refresh eviction order', async () => {
  const byteBound = cache({ maxEntries: 3 }); let aLoads = 0; let bLoads = 0;
  await byteBound.getOrLoad('a', async () => { aLoads++; return 'aaaaaa'; });
  await byteBound.getOrLoad('b', async () => { bLoads++; return 'bbbb'; });
  assert.equal(await byteBound.getOrLoad('b', async () => { bLoads++; return 'wrong'; }), 'bbbb');
  assert.equal(await byteBound.getOrLoad('a', async () => { aLoads++; return 'aaaaaa'; }), 'aaaaaa');
  assert.equal(aLoads, 2);
  assert.equal(bLoads, 1);

  const entryBound = cache(); const calls = new Map();
  const load = key => async () => { calls.set(key, (calls.get(key) || 0) + 1); return key; };
  await entryBound.getOrLoad('a', load('a'));
  await entryBound.getOrLoad('b', load('b'));
  await entryBound.getOrLoad('a', load('a'));
  await entryBound.getOrLoad('c', load('c'));
  await entryBound.getOrLoad('b', load('b'));
  assert.equal(calls.get('a'), 1);
  assert.equal(calls.get('b'), 2);
});

test('an evicted pending success cannot consume the byte allowance of newer entries', async () => {
  const selected = cache(); let resolveOld;
  const old = selected.getOrLoad('old', () => new Promise(resolve => { resolveOld = resolve; }));
  let bLoads = 0; let cLoads = 0;
  await selected.getOrLoad('b', async () => { bLoads++; return 'bbbb'; });
  await selected.getOrLoad('c', async () => { cLoads++; return 'cccc'; });
  resolveOld('12345678');
  assert.equal(await old, '12345678');
  assert.equal(await selected.getOrLoad('b', async () => { bLoads++; return 'wrong'; }), 'bbbb');
  assert.equal(await selected.getOrLoad('c', async () => { cLoads++; return 'wrong'; }), 'cccc');
  assert.equal(bLoads, 1);
  assert.equal(cLoads, 1);
});
