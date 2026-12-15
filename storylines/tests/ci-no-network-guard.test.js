const test = require('node:test');
const assert = require('node:assert/strict');

test('CI no-network guard preloads only under CI', () => {
  const state = globalThis[Symbol.for('deal-storylines.ciNoNetworkGuard')];
  if (process.env.CI === 'true') {
    assert.ok(state);
    assert.equal(state.active, true);
    return;
  }

  assert.equal(state, undefined);
});

test('CI no-network guard blocks fetch under CI', async (t) => {
  if (process.env.CI !== 'true') {
    t.skip('CI-only guard assertion');
    return;
  }

  await assert.rejects(
    () => fetch('https://example.com'),
    /CI no-network guard blocked fetch/
  );
});
