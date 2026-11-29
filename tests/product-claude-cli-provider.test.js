'use strict';

// Ben, 2026-09-14: "Can you flip the codex cli to Claude cli?" The Claude
// Code CLI on a subscription login is a hosted provider beside the Codex
// one: same run identity rules, per-call-kind model and effort, one JSON
// object per call, no tools, no settings, no session on disk.

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  CLAUDE_CLI_CALL_KIND_MODELS, CLAUDE_CLI_DEFAULT_MODEL_CONFIG, CLAUDE_CLI_MODEL_CONFIG, CLAUDE_CLI_PROVIDER_ID, CLAUDE_CLI_COMPACT_MODEL_CONFIG, CLAUDE_CLI_SONNET_MODEL_CONFIG, CODEX_MODEL_CONFIG, CODEX_PROVIDER_ID,
  configuredProductModelConfig, hostedModelConfigFor, isHostedProvider, resolveClaudeCliCallModel,
} = require('../lib/product/product-model-config');
const { createClaudeCliProductModel, SYSTEM_PROMPT, unfenced } = require('../lib/product/claude-cli-model');
const { createHostedProductModel } = require('../lib/product/hosted-product-model');
const { receivedProviderFailure } = require('../lib/product/model-adapter');
const {
  buildClaudeExecArgs, claudeChildEnv, claudeJsonResult, createClaudeCliProductClient, isUsageLimitError,
} = require('../lib/llm-cli-client');
const { wakeSandboxProductRun, SANDBOX_LAUNCHER } = require('../lib/product/sandbox-wake');
const { createProductRunHandler } = require('../lib/product/run-handler');

function completed(text = '{"ok":true}') {
  return {
    content: [{ type: 'text', text }],
    usage: { input_tokens: 2, output_tokens: 3, cache_read_input_tokens: 4, cache_creation_input_tokens: 6 },
    claude_completion: { status: 'COMPLETE', subtype: 'success', stop_reason: 'end_turn' },
    total_cost_usd: 0.01,
  };
}

test('the Claude CLI provider is a hosted provider with a frozen call-kind map', () => {
  assert.deepEqual(CLAUDE_CLI_CALL_KIND_MODELS, {
    ROUTING: { model: 'claude-opus-5', effort: 'low' },
    RESIDUAL: { model: 'claude-opus-5', effort: 'low' },
    EXTRACTION: { model: 'claude-opus-5', effort: 'high' },
  });
  // Work package E3: a new run takes the default config (Haiku routing and
  // residual, the DEFAULT request profile); V9 by PRODUCT_REQUEST_PROFILE.
  // Work package E6 (plan findings (195), (212); Ben: "Sonnet makes sense"): the default is the Sonnet config; OPUS names E3's.
  assert.equal(configuredProductModelConfig({ PRODUCT_MODEL_PROVIDER: CLAUDE_CLI_PROVIDER_ID }), CLAUDE_CLI_COMPACT_MODEL_CONFIG);
  assert.equal(configuredProductModelConfig({ PRODUCT_MODEL_PROVIDER: CLAUDE_CLI_PROVIDER_ID, PRODUCT_REQUEST_PROFILE: 'OPUS' }), CLAUDE_CLI_DEFAULT_MODEL_CONFIG);
  assert.equal(configuredProductModelConfig({ PRODUCT_MODEL_PROVIDER: CLAUDE_CLI_PROVIDER_ID, PRODUCT_REQUEST_PROFILE: 'V9' }), CLAUDE_CLI_MODEL_CONFIG);
  assert.equal(isHostedProvider(CLAUDE_CLI_PROVIDER_ID), true);
  assert.equal(isHostedProvider(CODEX_PROVIDER_ID), true);
  assert.equal(isHostedProvider('ANTHROPIC'), false);
  assert.equal(hostedModelConfigFor(CLAUDE_CLI_PROVIDER_ID, null, {}), CLAUDE_CLI_COMPACT_MODEL_CONFIG);
  assert.equal(hostedModelConfigFor(CLAUDE_CLI_PROVIDER_ID, { model_config: CLAUDE_CLI_DEFAULT_MODEL_CONFIG }, {}), CLAUDE_CLI_DEFAULT_MODEL_CONFIG, 'a run under V2 keeps V2');
  assert.equal(hostedModelConfigFor(CLAUDE_CLI_PROVIDER_ID, { model_config: CLAUDE_CLI_MODEL_CONFIG }, {}), CLAUDE_CLI_MODEL_CONFIG, 'a run created under V1 keeps it');
  assert.deepEqual(resolveClaudeCliCallModel(CLAUDE_CLI_DEFAULT_MODEL_CONFIG, 'ROUTING'), { model: 'claude-haiku-5-5', effort: 'low' });
  assert.deepEqual(resolveClaudeCliCallModel(CLAUDE_CLI_DEFAULT_MODEL_CONFIG, 'EXTRACTION'), { model: 'claude-opus-5', effort: 'high' });
  assert.equal(hostedModelConfigFor(CODEX_PROVIDER_ID), CODEX_MODEL_CONFIG);
  assert.throws(() => resolveClaudeCliCallModel(CLAUDE_CLI_MODEL_CONFIG, 'UNKNOWN'), /CALL_KIND/);
  assert.throws(() => resolveClaudeCliCallModel(CODEX_MODEL_CONFIG, 'ROUTING'), /CLAUDE_CLI_MODEL_CONFIG_UNSUPPORTED/);
  assert.equal(CLAUDE_CLI_MODEL_CONFIG.marginal_api_cost_microusd, 0);
});

test('the CLI is invoked without tools, settings or a saved session, on the subscription token only', () => {
  assert.deepEqual(buildClaudeExecArgs({ model: 'claude-opus-5', effort: 'high', systemPrompt: 'JSON only' }), [
    '-p', '--output-format', 'stream-json', '--verbose', '--model', 'claude-opus-5', '--effort', 'high',
    '--no-session-persistence', '--tools', '', '--setting-sources', '', '--strict-mcp-config',
    '--permission-mode', 'dontAsk', '--system-prompt', 'JSON only',
  ]);
  assert.throws(() => buildClaudeExecArgs({ model: 'claude-opus-5', effort: 'extreme' }), /effort/);
  assert.throws(() => buildClaudeExecArgs({ model: 'claude opus' }), /model/);
  const env = claudeChildEnv({ PATH: '/bin', HOME: '/home/x', ANTHROPIC_API_KEY: 'sk-secret', OPENAI_API_KEY: 'k', CLAUDE_CODE_OAUTH_TOKEN: 't'.repeat(40), SUPABASE_SERVICE_ROLE_KEY: 's' });
  assert.deepEqual(Object.keys(env).sort(), ['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', 'CLAUDE_CODE_OAUTH_TOKEN', 'DISABLE_AUTOUPDATER', 'HOME', 'PATH']);
  assert.throws(() => createClaudeCliProductClient({ model: 'claude-opus-5', effort: 'low', env: { PATH: '/bin' } }), /CLAUDE_CLI_LOGIN_REQUIRED/);
  const client = createClaudeCliProductClient({ model: 'claude-opus-5', effort: 'low', env: { PATH: '/bin', CLAUDE_CODE_OAUTH_TOKEN: 't'.repeat(40) } });
  assert.equal(client.backend, 'claude-cli-product');
});

test('the CLI result object is the one accepted shape', () => {
  const raw = JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '```json\n{"ok":true}\n```', usage: { input_tokens: 1, output_tokens: 1 } });
  assert.equal(claudeJsonResult(raw).subtype, 'success');
  assert.throws(() => claudeJsonResult('not json'), /CLAUDE_CLI_JSON/);
  assert.throws(() => claudeJsonResult('{"type":"assistant"}'), /CLAUDE_CLI_JSON/);
  // The stream: the answer is every assistant text block joined in order,
  // not the stream's own `result` (the last block alone).
  const stream = [
    { type: 'system', subtype: 'init' },
    { type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'x' }] } },
    { type: 'assistant', message: { content: [{ type: 'text', text: '{"facts":[{"a":1},' }] } },
    { type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'y' }] } },
    { type: 'assistant', message: { content: [{ type: 'text', text: '{"a":2}]}' }] } },
    { type: 'result', subtype: 'success', is_error: false, result: '{"a":2}]}', usage: { input_tokens: 1, output_tokens: 9 } },
  ].map((event) => JSON.stringify(event)).join('\n');
  const joined = claudeJsonResult(stream);
  assert.equal(joined.result, '{"facts":[{"a":1},{"a":2}]}');
  assert.equal(joined.text_blocks, 2);
  assert.equal(joined.usage.output_tokens, 9);
  assert.throws(() => claudeJsonResult('{"type":"system"}\n{"type":"assistant","message":{"content":[]}}'), /CLAUDE_CLI_JSON/);
  assert.equal(unfenced('```json\n{"ok":true}\n```'), '{"ok":true}');
  assert.equal(isUsageLimitError(new Error("claude -p error: You've hit your usage limit")), true);
  // Generation 7, 19:29 UTC: the session limit arrives as a stream-json result event with is_error.
  const { lastStdoutErrorMessage } = require('../lib/llm-cli-client');
  const limitStream = '{"type":"system","subtype":"init"}\n{"is_error":true,"type":"result","subtype":"success","api_error_status":429,"result":"You\'ve hit your session limit · resets 8:40pm (UTC)"}\n';
  assert.equal(lastStdoutErrorMessage(limitStream), "You've hit your session limit · resets 8:40pm (UTC)");
  assert.equal(isUsageLimitError(new Error(`claude exited 1: ${lastStdoutErrorMessage(limitStream)}`)), true);
});

test('the product model selects model and effort per call kind and records the CLI usage', async () => {
  const creations = [];
  const requests = [];
  const model = createClaudeCliProductModel({
    clientFactory(options) {
      creations.push(options);
      return { messages: { create: async (request) => { requests.push(request); return completed('```json\n{"families":[]}\n```'); } } };
    },
  });
  const routing = await model.complete({ call_kind: 'ROUTING', prompt_version: 'R1', request: { a: 1 } });
  const residual = await model.complete({ call_kind: 'RESIDUAL', prompt_version: 'R1', request: {} });
  const extraction = await model.complete({ call_kind: 'EXTRACTION', prompt_version: 'E1', request: {} });
  assert.deepEqual(creations.map(({ model: m, effort, timeoutMs, systemPrompt }) => [m, effort, timeoutMs, systemPrompt]), [
    ['claude-opus-5', 'low', undefined, SYSTEM_PROMPT],
    ['claude-opus-5', 'high', 30 * 60 * 1000, SYSTEM_PROMPT],
  ]);
  assert.equal(routing.provider_id, CLAUDE_CLI_PROVIDER_ID);
  assert.equal(routing.model_id, 'claude-opus-5;effort=low');
  assert.equal(residual.model_id, 'claude-opus-5;effort=low');
  assert.equal(extraction.model_id, 'claude-opus-5;effort=high');
  assert.deepEqual(routing.response, { families: [] });
  assert.equal(routing.input_tokens, 12);
  assert.equal(routing.output_tokens, 3);
  assert.equal(routing.cost_microusd, 0);
  assert.equal(routing.provider_completion_confirmed, true);
  assert.equal(JSON.parse(requests[0].messages[0].content).call_kind, 'ROUTING');
  assert.equal(requests[0].billing_basis, 'CLAUDE_SUBSCRIPTION_ZERO_MARGINAL_API_COST');
});

test('a non-JSON or incomplete answer fails with the received output attached', async () => {
  const model = createClaudeCliProductModel({ client: { messages: { create: async () => completed('I could not decide.') } } });
  await assert.rejects(model.complete({ call_kind: 'ROUTING', prompt_version: 'R1', request: {} }), (error) => {
    assert.match(error.message, /CLAUDE_PRODUCT_JSON/);
    const received = receivedProviderFailure(error);
    assert.equal(received.provider_completion_confirmed, true);
    assert.equal(received.input_tokens, 12);
    return true;
  });
  const incomplete = createClaudeCliProductModel({ client: { messages: { create: async () => ({ ...completed(), claude_completion: { status: 'COMPLETE', subtype: 'error_max_turns' } }) } } });
  await assert.rejects(incomplete.complete({ call_kind: 'ROUTING', prompt_version: 'R1', request: {} }), /CLAUDE_PRODUCT_COMPLETION/);
});

test('the hosted model factory follows the run record\'s provider', () => {
  assert.ok(createHostedProductModel({ model_config: CLAUDE_CLI_MODEL_CONFIG }));
  assert.ok(createHostedProductModel({ model_config: CODEX_MODEL_CONFIG }));
});

test('the sandbox wake carries the provider and, for Claude, the subscription token', async () => {
  let commandInput;
  const sandboxApi = { async get() {
    return {
      currentSession: () => ({ createdAt: new Date(), timeout: 5 * 60 * 60 * 1000 }),
      async extendTimeout() {},
      async runCommand(command) {
        commandInput = command;
        return { cmdId: 'c', async wait({ signal }) { return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })); } };
      },
    };
  } };
  const base = { runId: '46c45080-6935-49e5-96ae-b6cb0609a924', databaseUrl: 'https://sjumbznveyyiizhwvixj.supabase.co', serviceRoleKey: 'service-role-secret-value', sandboxApi };
  await assert.rejects(wakeSandboxProductRun({ ...base, providerId: CLAUDE_CLI_PROVIDER_ID }), /PRODUCT_SANDBOX_CLAUDE_TOKEN_REQUIRED/);
  await assert.rejects(wakeSandboxProductRun({ ...base, providerId: 'ANTHROPIC' }), /PRODUCT_SANDBOX_PROVIDER_MISMATCH/);
  const result = await wakeSandboxProductRun({ ...base, providerId: CLAUDE_CLI_PROVIDER_ID, claudeOauthToken: 'oauth-'.repeat(8) });
  assert.equal(commandInput.cmd, SANDBOX_LAUNCHER);
  assert.deepEqual(commandInput.env, {
    SUPABASE_URL: 'https://sjumbznveyyiizhwvixj.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret-value',
    PRODUCT_MODEL_PROVIDER: CLAUDE_CLI_PROVIDER_ID,
    PRODUCT_SANDBOX_NAME: 'pm-codex-preview-worker',
    CLAUDE_CODE_OAUTH_TOKEN: 'oauth-'.repeat(8),
  });
  assert.doesNotMatch(JSON.stringify(result), /oauth-/);
});

test('the run route wakes the sandbox for a Claude CLI run with the deployment\'s token', async () => {
  const runId = '46c45080-6935-49e5-96ae-b6cb0609a924';
  let wakeInput;
  const store = {
    assertAccess: async () => {},
    getRun: async () => ({ run_id: runId, model_config: CLAUDE_CLI_MODEL_CONFIG }),
    getAgreementAnalysis: async () => ({ status: 'RUNNING' }),
  };
  const handler = createProductRunHandler({
    getClient: () => ({}), storeFactory: () => store, actorResolver: async () => 'ben',
    modelConfigResolver: () => CLAUDE_CLI_MODEL_CONFIG,
    modelFactory: () => assert.fail('no in-process model for a hosted run'),
    databaseUrlResolver: () => 'https://sjumbznveyyiizhwvixj.supabase.co',
    serviceRoleKeyResolver: () => 'service-role-secret-value',
    claudeOauthTokenResolver: () => 'oauth-'.repeat(8),
    wakeRun: async (input) => { wakeInput = input; return { command_id: 'command-1' }; },
  });
  const response = { statusCode: null, body: null, setHeader() {}, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await handler({ method: 'POST', query: { id: runId }, headers: { 'x-pm-csrf': 'same-origin' }, body: {} }, response);
  assert.equal(response.statusCode, 202);
  assert.deepEqual(wakeInput, {
    runId, databaseUrl: 'https://sjumbznveyyiizhwvixj.supabase.co', serviceRoleKey: 'service-role-secret-value',
    providerId: CLAUDE_CLI_PROVIDER_ID, claudeOauthToken: 'oauth-'.repeat(8),
    sandboxName: 'pm-codex-preview-worker',
  });
  assert.equal(response.body.execution_mode, 'HOSTED');
});

// Metsera generation 6, 3.09: the answer outran the CLI's output cap and
// the continuation was a second object ("resume_note": "Continuing ...").
// Several text blocks that do not join into one object fail as
// CLAUDE_OUTPUT_TRUNCATED, so the attempt history says why.
test('several text blocks that do not join into one JSON object fail as truncated output', async () => {
  const response = completed('{"proposals":[{"a":1}{"resume_note":"Continuing","proposals":[]}');
  response.claude_completion.text_blocks = 2;
  const model = createClaudeCliProductModel({ client: { messages: { create: async () => response } } });
  await assert.rejects(model.complete({ call_kind: 'EXTRACTION', prompt_version: 'E1', request: {} }), /CLAUDE_OUTPUT_TRUNCATED: 2 text blocks/);
});

// Work package 9 (plan finding (62)): generation 8's 9.03 timed out after
// 30 minutes, then twice passed the output cap, with nothing in the attempt
// history to say how much had arrived. The failure now says what the CLI
// had streamed; a second answer object fails the call at once as the cap.
test('a CLI failure names the output received before it, and the summary reads a partial stream', async () => {
  const { summariseReceivedClaudeOutput, describeReceivedClaudeOutput, outputCapReason } = require('../lib/llm-cli-client');
  const partial = [
    JSON.stringify({ type: 'system', subtype: 'init' }),
    JSON.stringify({ type: 'assistant', message: { usage: { output_tokens: 40 }, content: [{ type: 'text', text: '{"proposals":[' }] } }),
    JSON.stringify({ type: 'assistant', message: { usage: { output_tokens: 90 }, content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: '{"a":1}' }] } }),
    '{"type":"assistant","message":{"content":[{"type":"text","te',
  ].join('\n');
  assert.deepEqual(summariseReceivedClaudeOutput(partial), { stream_events: 3, assistant_text_blocks: 2, text_characters: 21, result_event: false, output_tokens: null, last_reported_output_tokens: 90, answer_objects: 1 });
  assert.equal(describeReceivedClaudeOutput(partial), 'received before the failure: 3 stream events, 2 text blocks, 21 characters of text, 90 output tokens reported, no result event');
  assert.equal(outputCapReason(partial), null, 'a continuation block is not a second answer');
  assert.deepEqual(summariseReceivedClaudeOutput(''), { stream_events: 0, assistant_text_blocks: 0, text_characters: 0, result_event: false, output_tokens: null, last_reported_output_tokens: null, answer_objects: 0 });
  // Generation 8, 9.03: the answer passed the cap and the model began a second object.
  const resumed = `${partial.split('\n').slice(0, 3).join('\n')}\n${JSON.stringify({ type: 'assistant', message: { usage: { output_tokens: 115712 }, content: [{ type: 'text', text: '{"resume_note":"Continuing","proposals":[' }] } })}`;
  assert.match(outputCapReason(resumed), /^CLAUDE_OUTPUT_TRUNCATED: a second answer object began after 62 characters of text \(the CLI's output cap; 3 text blocks, 115,712 output tokens reported so far\)$/);
  // A fake claude that streams two events and then hangs: the timeout names what arrived.
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-fake-claude-'));
  fs.writeFileSync(path.join(dir, 'claude'), '#!/bin/sh\ncat >/dev/null &\necho \'{"type":"system","subtype":"init"}\'\necho \'{"type":"assistant","message":{"content":[{"type":"text","text":"{\\"proposals\\":["}]}}\'\nsleep 30\n', { mode: 0o755 });
  const client = createClaudeCliProductClient({ model: 'claude-opus-5', effort: 'low', timeoutMs: 400, env: { PATH: `${dir}:/bin:/usr/bin`, CLAUDE_CODE_OAUTH_TOKEN: 't'.repeat(40) } });
  await assert.rejects(client.messages.create({ messages: [{ role: 'user', content: '{}' }] }), (error) => {
    assert.match(error.message, /claude timed out after 400ms \(received before the failure: 2 stream events, 1 text blocks, 14 characters of text, no result event\)/);
    return true;
  });
  // A fake claude that begins a second answer object and would run on: the call fails at once as the cap, well inside its timeout.
  const capDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-fake-claude-cap-'));
  fs.writeFileSync(path.join(capDir, 'claude'), '#!/bin/sh\ncat >/dev/null &\necho \'{"type":"assistant","message":{"usage":{"output_tokens":100},"content":[{"type":"text","text":"{\\"proposals\\":[{\\"a\\":1}"}]}}\'\necho \'{"type":"assistant","message":{"usage":{"output_tokens":200},"content":[{"type":"text","text":"{\\"resume_note\\":\\"Continuing\\",\\"proposals\\":["}]}}\'\nsleep 30\n', { mode: 0o755 });
  const capClient = createClaudeCliProductClient({ model: 'claude-opus-5', effort: 'low', timeoutMs: 20000, env: { PATH: `${capDir}:/bin:/usr/bin`, CLAUDE_CODE_OAUTH_TOKEN: 't'.repeat(40) } });
  const started = Date.now();
  await assert.rejects(capClient.messages.create({ messages: [{ role: 'user', content: '{}' }] }), (error) => {
    assert.match(error.message, /^CLAUDE_OUTPUT_TRUNCATED: a second answer object began after 62 characters of text \(the CLI's output cap; 2 text blocks, 200 output tokens reported so far\)$/);
    return true;
  });
  assert.ok(Date.now() - started < 10000, 'the cap fails the call long before the timeout');
});

test('the product model names the section and its size in a failure reason', async () => {
  const response = completed('{"proposals":[');
  response.claude_completion.text_blocks = 2;
  const model = createClaudeCliProductModel({ clientFactory: () => ({ messages: { create: async () => response } }) });
  const request = { source_closure: { section_reference: '9.03', full_section: { start_byte: 1000, end_byte: 62042 }, operative: [], extraction_part: { part: 2, of: 5 } } };
  await assert.rejects(model.complete({ call_kind: 'EXTRACTION', prompt_version: 'E1', request }), /CLAUDE_OUTPUT_TRUNCATED: 2 text blocks \(3 output tokens\) do not join into one JSON object \[section 9\.03: 61,042 bytes, 0 operative spans, part 2 of 5\]/);
  const { attachReceivedClaudeOutput: attach } = require('../lib/llm-cli-client');
  const failing = createClaudeCliProductModel({ clientFactory: () => ({ messages: { create: async () => { throw attach(new Error('claude timed out after 1800000ms'), '{"type":"system"}'); } } }) });
  await assert.rejects(failing.complete({ call_kind: 'EXTRACTION', prompt_version: 'E1', request }), /claude timed out after 1800000ms \[section 9\.03: 61,042 bytes, 0 operative spans, part 2 of 5\]/);
});

test('compact CLI extraction references repeated text only when economical; inline keeps old bytes', async () => {
  const text = 'Payment following vesting. '.repeat(70);
  const ask = async (config, kind, wording) => {
    let sent;
    const model = createClaudeCliProductModel({modelConfig: config, client: {messages: {async create(wire) {
      sent = JSON.parse(wire.messages[0].content);
      return completed();
    }}}});
    const closure = {operative: [{span_id:'s1', exact_text:wording}], chapeau: [],
      full_section: {span_id:'s2', exact_text:wording}};
    await model.complete({call_kind:kind, prompt_version:'test', request:{source_closure:closure}});
    assert.equal(closure.full_section.exact_text, wording);
    return sent;
  };
  const inline = configuredProductModelConfig({PRODUCT_MODEL_PROVIDER:CLAUDE_CLI_PROVIDER_ID, PRODUCT_REQUEST_PROFILE:'INLINE'});
  assert.equal(inline, CLAUDE_CLI_SONNET_MODEL_CONFIG);
  assert.equal((await ask(inline, 'EXTRACTION', text)).source_closure.full_section.exact_text, text);
  const compact = await ask(CLAUDE_CLI_COMPACT_MODEL_CONFIG, 'EXTRACTION', text);
  assert.deepEqual(compact.source_closure.full_section, {span_id:'s2', same_text_as:'operative[0]'});
  assert.equal(compact.source_closure.operative[0].exact_text, text);
  assert.ok(compact.span_text_instruction);
  assert.equal((await ask(CLAUDE_CLI_COMPACT_MODEL_CONFIG, 'EXTRACTION', 'short')).span_text_instruction, undefined);
  assert.equal((await ask(CLAUDE_CLI_COMPACT_MODEL_CONFIG, 'ROUTING', text)).span_text_instruction, undefined);
});

test('a resumed compact CLI request reuses its real wire record and misses changed evidence', async () => {
  const {resumingModel, callIdentity} = require('../lib/product/attempt-resume');
  const calls = [];
  const provider = createClaudeCliProductModel({modelConfig:CLAUDE_CLI_COMPACT_MODEL_CONFIG, client:{messages:{
    create: async wire => { calls.push(wire); return completed(); },
  }}});
  const text = 'Earlier of payment and the second payroll date. '.repeat(30);
  const input = {call_kind:'EXTRACTION',prompt_version:'E',request:{source_closure:{
    operative:[{span_id:'s1',exact_text:text}],full_section:{span_id:'s2',exact_text:text},
  }}};
  await provider.complete(input);
  const stored = {model_call_id:'previous',request:calls[0],response:completed(),provider_id:'cli',model_id:'v4'};
  const identity = callIdentity({callKind:'EXTRACTION',promptVersion:'E',request:stored.request});
  const resume = resumingModel(provider,{calls:new Map([[identity,stored]])});
  assert.equal((await resume.complete(input)).resumed_from_model_call_id,'previous');
  assert.equal(calls.length,1);
  const changed = structuredClone(input);
  changed.request.source_closure.operative[0].exact_text += ' Different exception.';
  assert.equal((await resume.complete(changed)).resumed_from_model_call_id,undefined);
  assert.equal(calls.length,2);
});

test('compact encoding leaves absent or externally referenced inputs to their existing reader', () => {
  const {withExactSpanReferences}=require('../lib/product/span-text-references');
  assert.equal(withExactSpanReferences(undefined),undefined);
  const original={source_closure:{operative:[{same_text_as:'external-reference'}]}};
  assert.equal(withExactSpanReferences(original),original);
});
