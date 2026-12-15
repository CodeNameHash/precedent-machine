'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createCodexCliModelProvider }
  = require('../lib/storylines/codex-cli-model-provider');
const { createFileCodexCliResponseJournal }
  = require('../lib/storylines/codex-cli-response-journal');

function directory(t, prefix) {
  const value = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  fs.chmodSync(value, 0o700);
  t.after(() => fs.rmSync(value, { recursive: true, force: true }));
  return value;
}

function jsonl(output) {
  return [{ type: 'thread.started', thread_id: 'thread-journal-order' },
    { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
    { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0,
      cache_write_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 } }]
    .map(JSON.stringify).join('\n');
}

function provider(journal, transport) {
  return createCodexCliModelProvider({ journal, binaryPath: process.execPath,
    model: 'fixture', reasoningEffort: 'medium', transport,
    nativeFinalReader: async (_file, _maximum, result) => {
      const message = result.stdout.split('\n').filter(Boolean).map(JSON.parse)
        .find(row => row.type === 'item.completed' && row.item?.type === 'agent_message');
      return { state: 'PRESENT', text: message.item.text };
    } });
}

test('file journal durably records PENDING before the injected transport starts', async t => {
  const root = directory(t, 'provider-journal-order-');
  const journalDirectory = path.join(root, 'journal');
  const journal = createFileCodexCliResponseJournal({ directory: journalDirectory });
  let transports = 0;
  const current = provider(journal, async () => {
    transports += 1;
    const names = fs.readdirSync(journalDirectory);
    assert.equal(names.length, 1);
    const pending = JSON.parse(fs.readFileSync(path.join(journalDirectory, names[0]), 'utf8'));
    assert.equal(pending.state, 'PENDING');
    assert.equal(pending.response, null);
    assert.equal(pending.transport_failure, null);
    assert.deepEqual(pending.validations, []);
    return { exitCode: 0, exitSignal: null, stderr: '', stdout: jsonl({ links: [] }) };
  });
  const response = await current.complete({ purpose: 'cross-unit-linkage', candidates: [], passages: [] });
  assert.deepEqual(response.output, { links: [] });
  assert.equal(transports, 1);
  assert.equal(current.liveCallCount, 1);
  const [record] = fs.readdirSync(journalDirectory).map(name =>
    JSON.parse(fs.readFileSync(path.join(journalDirectory, name), 'utf8')));
  assert.equal(record.state, 'RECEIVED');
});

test('file journal creation failure prevents the injected transport', async t => {
  const root = directory(t, 'provider-journal-failure-');
  const journalDirectory = path.join(root, 'journal');
  const journal = createFileCodexCliResponseJournal({ directory: journalDirectory });
  fs.rmSync(journalDirectory, { recursive: true });
  fs.writeFileSync(journalDirectory, 'replacement', { mode: 0o600 });
  let transports = 0;
  const current = provider(journal, async () => { transports += 1;
    throw new Error('TRANSPORT_MUST_NOT_START'); });
  await assert.rejects(current.complete({ purpose: 'cross-unit-linkage', candidates: [], passages: [] }),
    /CODEX_CLI_JOURNAL_IO_FAILURE/);
  assert.equal(transports, 0);
  assert.equal(current.liveCallCount, 0);
});
