'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readOrdinaryBackgroundRecordScope } = require('../lib/server/ordinary-background-scope-reader');

test('Background reader uses the pinned fast path without opening the full package', async () => {
  const expected = { state: 'READY', result: { original: true } };
  const found = await readOrdinaryBackgroundRecordScope({ jobId: 'job',
    serving: { async readBackgroundRecordScope(input) {
      assert.deepEqual(input, { job_id: 'job' }); return expected;
    } }, result: async () => { throw Error('FULL_PACKAGE_MUST_NOT_OPEN'); } });
  assert.equal(found, expected);
});

test('only absence of a serving attachment permits full Background proof fallback', async () => {
  let fullReads = 0;
  const result = async () => ({ async readBackgroundRecordScope(input) {
    assert.deepEqual(input, { job_id: 'job' }); fullReads++; return { state: 'READY' };
  } });
  for (const serving of [{}, { readBackgroundRecordScope: async () => ({ state: 'HISTORICAL_NO_ATTACHMENT' }) }]) {
    assert.equal((await readOrdinaryBackgroundRecordScope({ serving, result, jobId: 'job' })).state, 'READY');
  }
  assert.equal(fullReads, 2);
  for (const state of ['NOT_FOUND', 'PENDING', 'INVALID']) {
    assert.deepEqual(await readOrdinaryBackgroundRecordScope({ jobId: 'job', result,
      serving: { readBackgroundRecordScope: async () => ({ state }) } }), { state });
  }
  await assert.rejects(readOrdinaryBackgroundRecordScope({ jobId: 'job', result,
    serving: { readBackgroundRecordScope: async () => { throw Error('CORRUPT'); } } }), /CORRUPT/);
  assert.equal(fullReads, 2);
});
