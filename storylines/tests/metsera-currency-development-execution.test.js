'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { verifyPacket, runCase } = require('../scripts/experiments/run-metsera-currency-development.cjs');
test('frozen currency packet is intact and one transport failure is never retried', async t => {
  assert.deepEqual(verifyPacket().cases, ['pfizer', 'party2']);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'metsera-currency-executor-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let calls = 0;
  const transport = async options => {
    calls++;
    assert(options.args.some(arg => arg.includes('request_max_retries=0,stream_max_retries=0')));
    throw Error('OFFLINE_TEST_TRANSPORT_FAILURE');
  };
  const result = await runCase('pfizer', { directory, transport });
  assert.equal(calls, 1);
  assert.equal(result.provider_calls, 1);
  assert(result.failure);
  assert(fs.existsSync(path.join(directory, 'pfizer', 'transport-failure.json')));
  assert(fs.existsSync(path.join(directory, 'pfizer', 'failure.json')));
  await assert.rejects(runCase('pfizer', { directory, transport }), /EEXIST/);
  assert.equal(calls, 1);
  await assert.rejects(runCase('other', { directory, transport }));
  assert.equal(calls, 1);
});
