'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { resolveMaxConcurrent, DEFAULT_MAX_CONCURRENT } = require('../lib/llm-cli-client');

test('default stays 2 when LLM_CLI_MAX_CONCURRENT is unset or blank', () => {
  assert.equal(DEFAULT_MAX_CONCURRENT, 2);
  assert.equal(resolveMaxConcurrent(undefined), 2);
  assert.equal(resolveMaxConcurrent(''), 2);
  assert.equal(resolveMaxConcurrent('  '), 2);
});

test('accepts integers from 1 to 16', () => {
  assert.equal(resolveMaxConcurrent('1'), 1);
  assert.equal(resolveMaxConcurrent(' 6 '), 6);
  assert.equal(resolveMaxConcurrent('16'), 16);
});

test('rejects values that are not integers from 1 to 16', () => {
  for (const bad of ['0', '17', '-1', '2.5', 'four', 'NaN']) {
    assert.throws(() => resolveMaxConcurrent(bad), /LLM_CLI_MAX_CONCURRENT must be an integer from 1 to 16/);
  }
});

test('the module reads LLM_CLI_MAX_CONCURRENT at load', () => {
  const modulePath = path.resolve(__dirname, '../lib/llm-cli-client.js');
  const script = `process.stdout.write(String(require(${JSON.stringify(modulePath)}).MAX_CONCURRENT))`;
  const run = (value) => spawnSync(process.execPath, ['-e', script], {
    env: { ...process.env, LLM_CLI_MAX_CONCURRENT: value },
    encoding: 'utf8',
  });
  assert.equal(run('5').stdout, '5');
  assert.equal(run('').stdout, '2');
  const bad = run('99');
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /LLM_CLI_MAX_CONCURRENT/);
});
