const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFileCodexCliResponseJournal } = require('../lib/storylines/codex-cli-response-journal');
const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');

function temporaryDirectory(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-explicit-retry-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function jsonl(output = { links: [] }) {
  return [
    { type: 'thread.started', thread_id: 'thread-fixture' },
    { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
    { type: 'turn.completed', usage: { input_tokens: 120, cached_input_tokens: 20,
      cache_write_input_tokens: 0, output_tokens: 35, reasoning_output_tokens: 5 } }
  ].map(JSON.stringify).join('\n');
}

function request() {
  return { purpose: 'cross-unit-linkage', candidates: [], passages: [] };
}

function nativeFinalReader(_path, _maximum, result) {
  return result.exitCode == null ? { state: 'MISSING', text: null }
    : { state: 'PRESENT', text: JSON.stringify({ links: [] }) };
}

function savedAttempt(directory, state = null) {
  const file = fs.readdirSync(directory).find(name => {
    if (!name.endsWith('.json')) return false;
    if (!state) return true;
    return JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8')).state === state;
  });
  return JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8'));
}

test('explicit retry permits one identical live call, then cold replay stays offline', async t => {
  const directory = temporaryDirectory(t);
  const firstJournal = createFileCodexCliResponseJournal({ directory });
  const calls = [];
  const timeout = Object.assign(new Error('CODEX_CLI_TIMEOUT'), {
    transportResult: { exitCode: null, exitSignal: 'SIGTERM', stdout: '', stderr: '' }
  });
  const first = createCodexCliModelProvider({ journal: firstJournal, model: 'retry-fixture',
    nativeFinalReader, transport: async input => { calls.push(input); throw timeout; } });
  await assert.rejects(first.complete(request()), /CODEX_CLI_TIMEOUT/);
  const failed = savedAttempt(directory);
  const failedBytes = new Map(fs.readdirSync(directory).map(name => [name,
    fs.readFileSync(path.join(directory, name))]));
  assert.equal(failed.state, 'TRANSPORT_FAILED');
  const reopened = createCodexCliModelProvider({ journal: createFileCodexCliResponseJournal({ directory }), model: 'retry-fixture',
    transport: async () => { throw new Error('must not execute'); } });
  await assert.rejects(reopened.complete(request()), /TRANSPORT_FAILURE_RETRY_REFUSED/);
  assert.equal(reopened.liveCallCount, 0);

  const retryCalls = [];
  const retryJournal = createFileCodexCliResponseJournal({ directory,
    retryFailedAttemptId: failed.attempt_id });
  const retry = createCodexCliModelProvider({ journal: retryJournal, model: 'retry-fixture',
    nativeFinalReader, transport: async input => { retryCalls.push(input); return { exitCode: 0, stdout: jsonl(), stderr: '' }; } });
  const response = await retry.complete(request());
  assert.deepEqual(response.output, { links: [] });
  assert.equal(retry.liveCallCount, 1);
  assert.equal(retryCalls.length, 1);
  assert.equal(retryCalls[0].stdin, calls[0].stdin);
  assert.equal(retryCalls[0].args.filter(value => value === 'retry-fixture').length,
    calls[0].args.filter(value => value === 'retry-fixture').length);
  assert.equal(retryCalls[0].args.at(-1), calls[0].args.at(-1));
  assert.equal(retryCalls[0].command, calls[0].command);
  const received = savedAttempt(directory, 'RECEIVED');
  assert.equal(received.state, 'RECEIVED');
  assert.equal(received.schema, 'storylines-codex-cli-response-journal/1.1.0');
  assert.equal(received.retry_of_attempt_id, failed.attempt_id);
  assert.deepEqual(received.provider_invocation, failed.provider_invocation);

  const replay = createCodexCliModelProvider({ journal: createFileCodexCliResponseJournal({ directory,
    retryFailedAttemptId: failed.attempt_id }),
    model: 'retry-fixture', nativeFinalReader, transport: async () => { throw new Error('must not execute'); } });
  const replayed = await replay.complete(request());
  assert.deepEqual(replayed.output, response.output);
  assert.equal(replay.liveCallCount, 0);
  assert.equal(replay.replayCallCount, 1);
  for (const [name, bytes] of failedBytes) assert.deepEqual(fs.readFileSync(path.join(directory, name)), bytes);

  const unrelated = createCodexCliModelProvider({ journal: createFileCodexCliResponseJournal({ directory,
    retryFailedAttemptId: failed.attempt_id }),
    model: 'retry-fixture', nativeFinalReader, transport: async () => ({ exitCode: 0, stdout: jsonl(), stderr: '' }) });
  await unrelated.complete({ purpose: 'cross-unit-linkage', candidates: [{ candidate_id: 'other' }], passages: [] });
  const records = fs.readdirSync(directory).map(name => JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8')));
  const legacy = records.find(record => record.request_digest !== failed.request_digest && record.state === 'RECEIVED');
  assert.equal(legacy.schema, 'storylines-codex-cli-response-journal/1.0.0');
  assert.equal(Object.hasOwn(legacy, 'retry_of_attempt_id'), false);
});
