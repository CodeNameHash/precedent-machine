'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const driver = require('../scripts/experiments/run-capacity-repaired-development-run.cjs');
const normal = require('../scripts/experiments/run-normal-development-run.cjs');
test('copied saved store retains private directory and file permissions', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'capacity-repair-copy-'));
  const source = path.join(directory, 'source'), target = path.join(directory, 'target');
  fs.mkdirSync(path.join(source, 'nested'), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(source, 'nested', 'record.json'), '{}', { mode: 0o600 });
  driver.copyPrivate(source, target);
  assert.equal(fs.statSync(target).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(target, 'nested')).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(target, 'nested', 'record.json')).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(path.join(target, 'nested', 'record.json'), 'utf8'), '{}');
});
test('seeded repair batch is explicit, exact, exclusive and does not weaken normal clean start', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'capacity-repair-controls-'));
  fs.mkdirSync(path.join(directory, 'work/analysis'), { recursive: true });
  fs.writeFileSync(path.join(directory, 'work/analysis', 'saved.json'), '{}');
  const frozen = { seeded_saved_state: normal.savedState(directory) };
  assert.throws(() => normal.openBatch(directory, 1, 'hash'), /CLEAN_INITIAL_STORE_REQUIRED/);
  const batch = driver.openSeededBatch(directory, 1, 'hash', undefined, frozen);
  assert(fs.existsSync(path.join(batch, 'reservation.json')));
  assert.throws(() => driver.openSeededBatch(directory, 1, 'hash', undefined, frozen), /ALREADY_RESERVED/);
  fs.writeFileSync(path.join(directory, 'work/analysis', 'saved.json'), '{"changed":true}');
  assert.throws(() => driver.openSeededBatch(directory, 1, 'hash', undefined, frozen), /INITIAL_STATE_CHANGED/);
});
test('selected correction never permits original source or historical prefix transport', () => {
  const next = { purpose: 'source-unit-extraction', sequence_index: 73, request_digest: 'exact' };
  driver.assertContinuationRequest(next, 73, next);
  for (const sequence_index of [0, 63, 64, 72]) assert.throws(() => driver.assertContinuationRequest({
    ...next, sequence_index }, 73, next), /PREFIX_DISPATCH_REFUSED/);
  assert.throws(() => driver.assertContinuationRequest({ ...next, request_digest: 'changed' }, 73, next),
    /FIRST_REQUEST_CHANGED/);
  driver.assertContinuationRequest({ purpose: 'section-reconciliation' }, 73, next);
  const frozen = { schema: 'capacity-repaired-development-run/1', maximum_calls_per_batch: 4, retries: 0,
    response_parser: 'storylines-codex-cli-jsonl/1.2.0',
    prompt: '1.4.0', profile_version: '2.11.0', boundary: 64, continuation_boundary: 73,
    prefix_treatment: 'REPLAY_DERIVED', source_audit: 'SEPARATE_VERIFIED_STAGE_REQUIRED',
    publication: false, human_acceptance: false };
  driver.assertControls(frozen);
  for (const patch of [{ maximum_calls_per_batch: 5 }, { retries: 1 }, { continuation_boundary: 64 },
    { response_parser: 'storylines-codex-cli-jsonl/1.1.0' },
    { schema: 'capacity-development-run/1' }]) assert.throws(() => driver.assertControls({ ...frozen, ...patch }));
});
