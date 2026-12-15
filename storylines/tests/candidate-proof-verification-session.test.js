'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { withCandidateProofVerificationSession: scope, verifyInCandidateProofSession: check } = require('../lib/storylines/candidate-proof-verification-session');
const input = () => ({ run: { id: 'run' }, snapshot: { id: 'snapshot' }, modelRuns: [{ id: 'model' }],
  sourceUnits: [{ text: 'source' }], canonicalBytes: Buffer.from('source'), documents: [{ id: 'document' }], sourceGaps: [] });
test('identical full inputs reuse success only within one operation and return isolated results', async () => {
  let calls = 0;
  const verify = () => { calls++; return { holds: ['retained'] }; };
  await scope(async () => {
    const first = check(input(), verify); first.holds.length = 0;
    const second = check(input(), verify); assert.deepEqual(second, { holds: ['retained'] });
    second.holds.push('changed');
    await scope(() => assert.deepEqual(check(input(), verify), { holds: ['retained'] }));
    assert.equal(calls, 2);
  });
  await scope(() => check(input(), verify));
  check(input(), verify);
  assert.equal(calls, 4);
});
test('each full input family and missing versus undefined changes the verification input', async () => {
  let calls = 0;
  const verify = () => { calls++; return {}; };
  for (const key of Object.keys(input())) await scope(() => {
    const original = input(); check(original, verify);
    const changed = input();
    if (key === 'canonicalBytes') changed[key][0] = 88;
    else if (Array.isArray(changed[key])) changed[key].push({ changed: true });
    else changed[key].changed = true;
    const before = calls; check(changed, verify); assert.equal(calls, before + 1);
  });
  await scope(() => {
    check(input(), verify); const changed = input(); changed.run.absent = undefined;
    const before = calls; check(changed, verify); assert.equal(calls, before + 1);
  });
});
test('typed encoding is stable for equal value copies without erasing data types', async () => {
  await scope(() => {
    let calls = 0; const verify = () => { calls++; return {}; };
    const shared = { count: 1, fraction: 1.5 };
    check({ first: shared, second: shared }, verify);
    check({ first: { count: 1, fraction: 1.5 }, second: { count: 1, fraction: 1.5 } }, verify);
    assert.equal(calls, 1);
    for (const value of [0, -0, '0', false, null, undefined, Buffer.from('0'), ['0'], { value: '0' }]) {
      const before = calls; check({ value }, verify); assert.equal(calls, before + 1);
      check({ value }, verify); assert.equal(calls, before + 1);
    }
  });
});
test('unsafe values and accessors never reuse a valid cached verification', async () => {
  const mutations = [
    x => { x.run.toJSON = () => ({ id: 'run' }); },
    x => { x.run = Object.assign(Object.create({ custom: true }), x.run); },
    x => { x.run.value = NaN; },
    x => { x.run.value = Infinity; },
    x => { x.run[Symbol('hidden')] = true; },
    x => { Object.defineProperty(x.run, 'hidden', { value: true }); },
    x => { x.sourceGaps = Array(1); },
    x => { x.canonicalBytes = new Uint8Array(x.canonicalBytes); },
    x => { x.run = new Proxy(x.run, {}); },
    x => { x.run.cycle = x; }
  ];
  for (const mutate of mutations) await scope(() => {
    let calls = 0; const verify = () => { calls++; return {}; };
    check(input(), verify); const changed = input(); mutate(changed);
    check(changed, verify); check(changed, verify); assert.equal(calls, 3);
  });
  await scope(() => {
    let reads = 0, calls = 0;
    const changed = input(); Object.defineProperty(changed.run, 'getter', { enumerable: true, get() { reads++; return 1; } });
    const verify = () => { calls++; return {}; };
    check(changed, verify); check(changed, verify);
    assert.equal(reads, 0); assert.equal(calls, 2);
  });
  await scope(() => {
    let traps = 0, calls = 0;
    const proxy = new Proxy({}, {
      get() { traps++; throw Error('trap'); },
      getOwnPropertyDescriptor() { traps++; throw Error('trap'); },
      getPrototypeOf() { traps++; throw Error('trap'); },
      ownKeys() { traps++; throw Error('trap'); }
    });
    const verify = () => { calls++; return {}; };
    check(proxy, verify); check(proxy, verify);
    assert.equal(traps, 0); assert.equal(calls, 2);
  });
});
test('failures, changing input and different verifier functions cannot seed a success hit', async () => {
  await scope(() => {
    let calls = 0; const fail = () => { calls++; throw Error('held'); };
    assert.throws(() => check(input(), fail), /held/); assert.throws(() => check(input(), fail), /held/);
    assert.equal(calls, 2);
    const mutate = value => { calls++; value.run.change = calls; return {}; };
    const changed = input(); check(changed, mutate); check(changed, mutate); assert.equal(calls, 4);
    const first = () => ({ value: 1 }), second = () => ({ value: 2 });
    assert.equal(check(input(), first).value, 1); assert.equal(check(input(), second).value, 2);
  });
});
test('concurrent operations and detached work after completion cannot reuse another operation', async () => {
  let calls = 0; const verify = () => { calls++; return {}; };
  await Promise.all([0, 1].map(() => scope(async () => {
    check(input(), verify); await Promise.resolve(); check(input(), verify);
  })));
  assert.equal(calls, 2);
  let release, detached;
  const gate = new Promise(resolve => { release = resolve; });
  await scope(() => {
    check(input(), verify);
    detached = (async () => { await gate; check(input(), verify); })();
  });
  release(); await detached; assert.equal(calls, 4);
});
test('nested concurrent operations have independent checks while the parent remains active', async () => {
  let calls = 0; const verify = () => { calls++; return {}; };
  await scope(async () => {
    check(input(), verify);
    await Promise.all([0, 1].map(() => scope(async () => {
      check(input(), verify); await Promise.resolve(); check(input(), verify);
    })));
    check(input(), verify);
    assert.equal(calls, 3);
  });
});
