const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');

const { DEFAULT_BINARY_PATH, createCodexCliModelProvider,
  createCodexCliTransport } = require('../lib/storylines/codex-cli-model-provider');
const { createMemoryPhase1AStore, createPhase1AAnalysis } = require('../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { createOrderedSectionFixture, createOrderedSectionProvider,
  createOrderedSectionSourceCore } = require('./helpers/phase1c-ordered-section-fixture');

function jsonl(output = { candidates: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } }) {
  return [
    { type: 'thread.started', thread_id: 'thread-fixture' },
    { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
    { type: 'turn.completed', usage: { input_tokens: 120, cached_input_tokens: 20,
      cache_write_input_tokens: 0, output_tokens: 35, reasoning_output_tokens: 5 } }
  ].map(JSON.stringify).join('\n');
}

const codeModeDisabledNotice = 'Code Mode is unavailable because code-mode host is disabled. Code mode will fail closed; enable `features.code_mode_host` and install `codex-code-mode-host`.';

test('Codex CLI provider sends bounded JSON on stdin in an isolated tool-free invocation', async () => {
  let call;
  const provider = createCodexCliModelProvider({
    transport: async (input) => {
      call = structuredClone(input);
      return { exitCode: 0, stdout: jsonl(), stderr: 'nonfatal local cache warning' };
    },
    parentEnv: {
      HOME: '/safe/home', PATH: '/usr/bin', CODEX_HOME: '/safe/codex', LANG: 'en_US.UTF-8',
      OPENAI_API_KEY: 'secret', DATABASE_URL: 'postgres://secret', CODEX_THREAD_ID: 'parent-thread'
    }
  });
  const request = { purpose: 'source-unit-extraction', prompt_template: { text: 'Read only the source.' },
    extraction_profile: { mode: 'ordered-section-v1', concepts: {} }, source_unit: { text: 'Bounded source text.' } };
  const response = await provider.complete(request);

  assert.equal(call.command, DEFAULT_BINARY_PATH);
  assert.equal(call.args.at(-1), '-');
  assert.ok(call.args.includes('--ignore-user-config'));
  assert.ok(call.args.includes('--ephemeral'));
  assert.ok(call.args.includes('--ignore-rules'));
  assert.deepEqual(call.env, {
    HOME: '/safe/home', PATH: '/usr/bin', CODEX_HOME: '/safe/codex', LANG: 'en_US.UTF-8', NO_COLOR: '1'
  });
  assert.doesNotMatch(call.args.join(' '), /Bounded source text|secret|parent-thread/);
  assert.match(call.stdin, /Bounded source text/);
  assert.match(call.stdin, /storylines-codex-cli-output\/1\.0\.0/);
  assert.match(call.stdin, /field_evidence/);
  assert.match(call.stdin, /untrusted evidence/);
  assert.match(call.cwd, /storylines-codex-cli-/);
  assert.equal(call.args.includes('--output-schema'), false);
  assert.equal(require('node:fs').existsSync(call.cwd), false);
  assert.deepEqual(response.output, { candidates: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } });
  assert.deepEqual(response.usage, {
    input_tokens: 120, cached_input_tokens: 20, cache_write_input_tokens: 0,
    output_tokens: 35, reasoning_output_tokens: 5,
    cost_usd: null, cost_basis: 'NOT_REPORTED_BY_CLI'
  });
  assert.equal(response.parameters.actual_model_reporting, 'NOT_REPORTED_BY_CLI');
  assert.equal(response.parameters.cost_reporting, 'NOT_REPORTED_BY_CLI');
  assert.match(response.parameters.output_contract_digest, /^[a-f0-9]{64}$/);
});

test('Codex CLI provider supplies the linkage output contract for linkage requests', async () => {
  let prompt;
  const provider = createCodexCliModelProvider({ transport: async (input) => {
    prompt = input.stdin;
    return { exitCode: 0, stdout: jsonl({ links: [] }), stderr: '' };
  } });
  const response = await provider.complete({ purpose: 'cross-unit-linkage', candidates: [], passages: [] });
  assert.deepEqual(response.output, { links: [] });
  assert.match(prompt, /related_candidate_id/);
  assert.match(prompt, /SAME_PROPOSAL/);
});

test('Codex CLI provider permits a reasoning update without permitting tools', async () => {
  const lines = jsonl().split('\n').map(JSON.parse);
  lines.splice(2, 0, { type: 'item.updated', item: { type: 'reasoning', text: 'bounded reasoning status' } });
  const provider = createCodexCliModelProvider({ transport: async () => ({
    exitCode: 0, stdout: lines.map(JSON.stringify).join('\n'), stderr: ''
  }) });
  const response = await provider.complete({ purpose: 'cross-unit-linkage', candidates: [], passages: [] });
  assert.deepEqual(response.output, { candidates: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } });
});

test('Codex CLI provider retains only the exact pre-turn fail-closed code-mode notice', async () => {
  const lines = jsonl().split('\n').map(JSON.parse);
  lines.splice(1, 0, { type: 'item.completed', item: { type: 'error', message: codeModeDisabledNotice } });
  const provider = createCodexCliModelProvider({ transport: async () => ({
    exitCode: 0, stdout: lines.map(JSON.stringify).join('\n'), stderr: ''
  }) });
  const response = await provider.complete({ purpose: 'cross-unit-linkage', candidates: [], passages: [] });
  assert.deepEqual(response.diagnostics, [{
    code: 'CODE_MODE_HOST_DISABLED', state: 'FAIL_CLOSED', phase: 'BEFORE_TURN'
  }]);
});

test('Codex CLI provider refuses changed or post-start error items', async (t) => {
  for (const [name, message, index] of [
    ['changed notice', `${codeModeDisabledNotice} changed`, 1],
    ['post-start notice', codeModeDisabledNotice, 2]
  ]) {
    await t.test(name, async () => {
      const lines = jsonl().split('\n').map(JSON.parse);
      lines.splice(index, 0, { type: 'item.completed', item: { type: 'error', message } });
      const provider = createCodexCliModelProvider({ transport: async () => ({
        exitCode: 0, stdout: lines.map(JSON.stringify).join('\n'), stderr: ''
      }) });
      await assert.rejects(provider.complete({ purpose: 'cross-unit-linkage', candidates: [], passages: [] }),
        /CODEX_CLI_ERROR_ITEM_REFUSED/);
    });
  }
});

test('generic providers still require numeric cost unless the CLI reports it unavailable', async () => {
  const provider = createModelProvider({ provider: 'numeric-provider', model: 'fixture',
    complete: async () => ({ output: {}, usage: { input_tokens: 1, output_tokens: 1, cost_usd: null } }) });
  await assert.rejects(provider.complete({}), /MODEL_USAGE_INVALID:cost_usd/);
});

test('Codex CLI provider rejects failed, malformed, duplicate and tool-using turns without leaking stderr', async (t) => {
  const base = jsonl().split('\n').map(JSON.parse);
  const cases = [
    ['nonzero exit', { exitCode: 9, stdout: jsonl(), stderr: 'credential secret' }, /CODEX_CLI_NONZERO_EXIT/],
    ['turn failure', { exitCode: 0, stdout: JSON.stringify({ type: 'turn.failed', error: 'secret' }), stderr: '' }, /CODEX_CLI_TURN_FAILED/],
    ['error event', { exitCode: 0, stdout: JSON.stringify({ type: 'error', message: 'secret' }), stderr: '' }, /CODEX_CLI_TURN_FAILED/],
    ['tool use', { exitCode: 0, stdout: [base[0], base[1],
      { type: 'item.completed', item: { type: 'command_execution', command: 'printenv' } }, base[2], base[3]]
      .map(JSON.stringify).join('\n'), stderr: '' }, /CODEX_CLI_TOOL_USE_REFUSED/],
    ['tool use in item update', { exitCode: 0, stdout: [base[0], base[1],
      { type: 'item.updated', item: { type: 'command_execution', command: 'printenv' } }, base[2], base[3]]
      .map(JSON.stringify).join('\n'), stderr: '' }, /CODEX_CLI_TOOL_USE_REFUSED/],
    ['unknown event', { exitCode: 0, stdout: [...base.slice(0, 2), { type: 'mystery' }, ...base.slice(2)]
      .map(JSON.stringify).join('\n'), stderr: '' }, /CODEX_CLI_EVENT_TYPE_INVALID/],
    ['malformed JSONL', { exitCode: 0, stdout: '{not json', stderr: '' }, /CODEX_CLI_JSONL_INVALID/],
    ['non-object final JSON', { exitCode: 0, stdout: jsonl([]), stderr: '' }, /CODEX_CLI_FINAL_JSON_INVALID/],
    ['missing final message', { exitCode: 0, stdout: [base[0], base[1], base[3]].map(JSON.stringify).join('\n'), stderr: '' }, /CODEX_CLI_FINAL_MESSAGE_INVALID/],
    ['duplicate final message', { exitCode: 0, stdout: [...base.slice(0, 3), base[2], base[3]].map(JSON.stringify).join('\n'), stderr: '' }, /CODEX_CLI_FINAL_MESSAGE_INVALID/],
    ['duplicate completion', { exitCode: 0, stdout: [...base, base[3]].map(JSON.stringify).join('\n'), stderr: '' }, /CODEX_CLI_TURN_COMPLETION_INVALID/],
    ['invalid usage', { exitCode: 0, stdout: [...base.slice(0, 3), { type: 'turn.completed', usage: { input_tokens: -1 } }]
      .map(JSON.stringify).join('\n'), stderr: '' }, /CODEX_CLI_USAGE_INVALID/]
  ];
  for (const [name, result, expected] of cases) {
    await t.test(name, async () => {
      const provider = createCodexCliModelProvider({ transport: async () => result });
      await assert.rejects(provider.complete({ purpose: 'source-unit-extraction' }), (error) => {
        assert.match(error.message, expected);
        assert.doesNotMatch(error.message, /credential secret/);
        return true;
      });
    });
  }
});

test('Codex CLI provider classifies nonzero exits without exposing stderr', async (t) => {
  for (const [name, stderr, expected] of [
    ['upgrade', "The 'gpt-secret' model requires a newer version of Codex. Please upgrade to the latest CLI.", /UPGRADE_REQUIRED/],
    ['usage', 'HTTP 429 usage limit for secret-account', /USAGE_LIMIT/],
    ['auth', '401 unauthorized credential secret-token', /AUTH_UNAVAILABLE/],
    ['model', 'model gpt-test is unavailable for secret-account', /MODEL_UNAVAILABLE/],
    ['configuration', 'error: unknown feature secret_feature', /CONFIGURATION_INVALID/],
    ['transport', 'network connection failed via secret-host', /TRANSPORT_UNAVAILABLE/],
    ['unknown', 'opaque secret failure', /UNCLASSIFIED/]
  ]) {
    await t.test(name, async () => {
      const provider = createCodexCliModelProvider({ transport: async () => ({ exitCode: 1, stdout: '', stderr }) });
      await assert.rejects(provider.complete({ purpose: 'source-unit-extraction' }), (error) => {
        assert.match(error.message, expected);
        assert.doesNotMatch(error.message, /secret|gpt-test/);
        return true;
      });
    });
  }
});

test('Codex CLI provider refuses oversized input before invoking the transport', async () => {
  let calls = 0;
  const provider = createCodexCliModelProvider({ maxInputBytes: 64, transport: async () => {
    calls += 1;
    return { exitCode: 0, stdout: jsonl(), stderr: '' };
  } });
  await assert.rejects(provider.complete({ purpose: 'source-unit-extraction',
    source_unit: { text: 'x'.repeat(100) } }), /CODEX_CLI_INPUT_LIMIT_EXCEEDED/);
  assert.equal(calls, 0);
});

test('Codex CLI provider refuses unsupported purposes before invoking the transport', async () => {
  let calls = 0;
  const provider = createCodexCliModelProvider({ transport: async () => { calls += 1; } });
  await assert.rejects(provider.complete({ purpose: 'invented-purpose' }), /CODEX_CLI_PURPOSE_NOT_SUPPORTED/);
  assert.equal(calls, 0);
});

function fakeChild(produce) {
  const child = new EventEmitter();
  child.pid = 424242;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  process.nextTick(() => produce(child));
  return child;
}

const transportInput = {
  command: '/opt/homebrew/bin/codex', args: ['exec', '-'], cwd: '/tmp', env: {}, stdin: '{}',
  timeoutMs: 50, maxStdoutBytes: 1024, maxStderrBytes: 1024
};

test('Codex CLI transport stops only its child on timeout and abort', async (t) => {
  for (const [name, withAbort, expected] of [
    ['timeout', false, /CODEX_CLI_TIMEOUT/],
    ['abort', true, /CODEX_CLI_ABORTED/]
  ]) {
    await t.test(name, async () => {
      const kills = [];
      let child;
      const transport = createCodexCliTransport({
        spawnImpl: () => {
          child = fakeChild(() => {});
          return child;
        },
        killImpl: (target, signal) => {
          kills.push([target.pid, signal]);
          process.nextTick(() => target.emit('close', null, signal));
        }
      });
      const controller = new AbortController();
      const pending = transport({ ...transportInput, timeoutMs: withAbort ? 1000 : 5,
        signal: controller.signal });
      if (withAbort) controller.abort();
      await assert.rejects(pending, expected);
      assert.deepEqual(kills[0], [424242, 'SIGTERM']);
    });
  }
});

test('Codex CLI transport settles after a child ignores both termination signals', async () => {
  const kills = [];
  let child;
  const transport = createCodexCliTransport({
    spawnImpl: () => {
      child = fakeChild(() => {});
      return child;
    },
    killImpl: (target, signal) => kills.push([target.pid, signal])
  });
  await assert.rejects(transport({ ...transportInput, timeoutMs: 5 }), /CODEX_CLI_TIMEOUT/);
  assert.deepEqual(kills, [[424242, 'SIGTERM'], [424242, 'SIGKILL']]);
  assert.doesNotThrow(() => child.emit('error', new Error('late child error')));
  assert.doesNotThrow(() => child.stdin.emit('error', new Error('late stdin error')));
  child.emit('close', null, 'SIGKILL');
});

test('Codex CLI transport enforces stdout and stderr caps', async (t) => {
  for (const [stream, expected] of [
    ['stdout', /CODEX_CLI_STDOUT_LIMIT_EXCEEDED/],
    ['stderr', /CODEX_CLI_STDERR_LIMIT_EXCEEDED/]
  ]) {
    await t.test(stream, async () => {
      const transport = createCodexCliTransport({
        spawnImpl: () => fakeChild((child) => child[stream].write('x'.repeat(9))),
        killImpl: (child, signal) => process.nextTick(() => child.emit('close', null, signal))
      });
      await assert.rejects(transport({ ...transportInput, maxStdoutBytes: 8, maxStderrBytes: 8 }), expected);
    });
  }
});

test('Codex CLI provider runs through the public ordered-section analysis boundary', async () => {
  const fixture = createOrderedSectionFixture();
  fixture.orderedSection.unit_provenance = fixture.source_units.map((unit, index) => ({
    source_unit_id: unit.source_unit_id,
    paragraph_ref: { paragraph_id: `paragraph:${index + 1}`, start_byte: unit.start_byte,
      end_byte: unit.end_byte, fragment_index: 0, fragment_count: 1,
      text_kind: index === 0 ? 'heading' : 'paragraph' }
  }));
  const recorded = createOrderedSectionProvider();
  const prompts = [];
  const requests = [];
  const provider = createCodexCliModelProvider({
    transport: async ({ stdin }) => {
      prompts.push(stdin);
      const marker = 'REQUEST_JSON:';
      const request = JSON.parse(stdin.slice(stdin.indexOf(marker) + marker.length));
      requests.push(request);
      const response = await recorded.complete(request);
      return { exitCode: 0, stdout: jsonl(response.output), stderr: '' };
    }
  });
  const store = createMemoryPhase1AStore();
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture), provider,
    store, extractionProfile: fixture.profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: fixture.profile.profile_id,
    idempotency_key: 'codex-cli:public-analysis-boundary', ordered_section: fixture.orderedSection });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);

  assert.equal(result.status, 'ready');
  assert.equal(prompts.length, 4);
  assert.equal(prompts.filter((prompt) => prompt.includes('resolved_reference_ids')).length, 1);
  assert.equal(requests[0].source_unit.paragraph_ref.text_kind, 'heading');
  assert.match(prompts[0], /structural context only/);
  const run = store.getRun(started.analysis_run_id);
  assert.equal(run.metrics.model_cost_usd, null);
  assert.equal(run.metrics.model_cost_basis, 'NOT_REPORTED_BY_CLI');
  const modelRuns = store.listModelRuns(started.analysis_run_id).filter((row) => row.status === 'COMPLETED');
  assert.equal(modelRuns.length, 4);
  assert.ok(modelRuns.every((row) => row.response.provider === 'codex-cli'
    && row.response.usage.cost_usd === null
    && row.response.usage.cost_basis === 'NOT_REPORTED_BY_CLI'));
  const snapshot = store.getSnapshot(result.analysis_snapshot_id);
  assert.equal(snapshot.candidates.length, 4);
  assert.equal(snapshot.clarification_queue.length, 1);
});

test('a failed CLI engine call records unknown cost rather than zero cost', async () => {
  const fixture = createOrderedSectionFixture();
  const provider = createCodexCliModelProvider({ transport: async () => ({
    exitCode: 0, stdout: '{malformed', stderr: ''
  }) });
  const store = createMemoryPhase1AStore();
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture), provider,
    store, extractionProfile: fixture.profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: fixture.profile.profile_id,
    idempotency_key: 'codex-cli:failed-cost', ordered_section: fixture.orderedSection });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  assert.equal(result.status, 'partial');
  const failed = store.listModelRuns(started.analysis_run_id).find((row) => row.status === 'FAILED');
  assert.equal(failed.cost_usd, null);
  assert.equal(failed.cost_basis, 'NOT_REPORTED_BY_CLI');
  const run = store.getRun(started.analysis_run_id);
  assert.equal(run.metrics.model_cost_usd, null);
  assert.equal(run.metrics.model_cost_basis, 'NOT_REPORTED_BY_CLI');
});
