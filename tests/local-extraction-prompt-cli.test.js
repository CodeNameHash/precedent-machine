'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const cli = path.resolve(__dirname, '../scripts/run-local-storyline-analysis.js');
function harness(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'extraction-prompt-cli-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const profile = path.join(directory, 'profile.json');
  fs.writeFileSync(profile, JSON.stringify({ mode: 'ordered-section-v1' }));
  const calls = { run: [], status: [], provider: 0, journal: 0, logs: [] };
  const actualRequire = createRequire(cli);
  const localRequire = name => {
    if (name === '../lib/storylines/local-analysis-runner') return {
      runLocalStorylineAnalysis: async input => { calls.run.push(input); return { status: 'ready' }; },
      readLocalStorylineStatus: input => { calls.status.push(input); return { runs: [] }; }
    };
    if (name === '../lib/storylines/codex-cli-model-provider') return {
      createCodexCliModelProvider: () => { calls.provider += 1; return {}; }
    };
    if (name === '../lib/storylines/codex-cli-response-journal') return {
      createFileCodexCliResponseJournal: () => { calls.journal += 1; return {}; }
    };
    return actualRequire(name);
  };
  const context = { require: localRequire, module: { exports: {} }, AbortController,
    process: { once() {}, removeListener() {} },
    console: { log: value => calls.logs.push(value) } };
  vm.runInNewContext(fs.readFileSync(cli, 'utf8'), context, { filename: cli });
  return { ...context.module.exports, calls, directory, profile };
}

test('CLI forwards explicit prompt version to execution and omits the legacy property', async t => {
  const h = harness(t);
  for (const version of [undefined, '1.2.0', '1.3.0']) {
    await h.main(['--directory', h.directory, '--profile', h.profile, '--max-model-calls', '1',
      ...(version ? ['--extraction-prompt-version', version] : [])]);
    const input = h.calls.run.at(-1);
    assert.equal(input.extractionPromptVersion, version);
    assert.equal(Object.hasOwn(input, 'extractionPromptVersion'), version !== undefined);
    assert.equal(input.maxModelCalls, 1);
  }
  assert.equal(h.calls.run.length, 3);
});

test('CLI forwards optional status version without creating a provider or journal', async t => {
  const h = harness(t);
  for (const version of [undefined, '1.2.0', '1.3.0']) {
    await h.main(['--directory', h.directory, '--status',
      ...(version ? ['--extraction-prompt-version', version] : [])]);
    const input = h.calls.status.at(-1);
    assert.equal(input.extractionPromptVersion, version);
    assert.equal(Object.hasOwn(input, 'extractionPromptVersion'), version !== undefined);
  }
  assert.equal(h.calls.provider, 0);
  assert.equal(h.calls.journal, 0);
  assert.equal(h.calls.run.length, 0);
});

test('CLI rejects unsupported or incomplete versions before execution and status', async t => {
  const h = harness(t);
  for (const version of ['1.0.0', '1.2', '2.0.0', ' 1.2.0']) {
    for (const mode of [['--status'], ['--profile', h.profile]]) {
      await assert.rejects(h.main(['--directory', h.directory, ...mode,
        '--extraction-prompt-version', version]), /supports only 1\.2\.0/);
    }
  }
  assert.throws(() => h.argumentsFrom(['--extraction-prompt-version']), /Missing value/);
  assert.equal(h.calls.run.length + h.calls.status.length + h.calls.provider + h.calls.journal, 0);
});

test('CLI rejects prompt selection with source preparation before any work', async t => {
  const h = harness(t);
  const before = fs.readdirSync(h.directory);
  for (const mode of [['--prepare-metsera'], ['--prepare-structural-ranges-from', h.directory]]) {
    await assert.rejects(h.main(['--directory', h.directory, ...mode,
      '--extraction-prompt-version', '1.2.0']), /cannot be combined with source preparation/);
  }
  assert.deepEqual(fs.readdirSync(h.directory), before);
  assert.equal(h.calls.run.length + h.calls.status.length + h.calls.provider + h.calls.journal, 0);
});
