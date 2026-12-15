'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { prepare } = require('../scripts/experiments/prepare-narrative-support-review.cjs');
const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
const { createFileCodexCliResponseJournal } = require('../lib/storylines/codex-cli-response-journal');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');

function setup(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'narrative-support-provider-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return { request: prepare().request, journal: createFileCodexCliResponseJournal({ directory }) };
}
function jsonl(output) {
  return [{ type: 'thread.started', thread_id: 'synthetic-support-test' }, { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
    { type: 'turn.completed', usage: { input_tokens: 50, cached_input_tokens: 0,
      cache_write_input_tokens: 0, output_tokens: 20, reasoning_output_tokens: 0 } }].map(JSON.stringify).join('\n');
}
function provider(options) {
  return createCodexCliModelProvider({ ...options, nativeFinalReader: options.nativeFinalReader
    || (async (_path, _limit, result) => ({ state: 'PRESENT',
      text: result.stdout.split('\n').map(JSON.parse).find(row => row.item?.type === 'agent_message').item.text })) });
}

test('support provider sends a bounded tool-free request and replays durable received bytes without calls', async t => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const { request, journal } = setup(t);
  const output = { assertion_checks: [], fact_coverage: [] };
  let invocation, calls = 0;
  const p = provider({ journal, transport: async input => {
    calls++; invocation = input; return { exitCode: 0, stdout: jsonl(output), stderr: '' };
  } });
  const response = await p.complete(request);
  assert.equal(calls, 1);
  assert.equal(response.request_digest, request.request_digest);
  assert.equal(response.parameters.output_contract_version, request.contract_version);
  assert.deepEqual(response.output, output);
  assert.equal(invocation.stdin, [
    'Act as a bounded Storylines narrative support reviewer. Do not use tools.', request.prompt_template,
    'Return exactly one JSON object matching OUTPUT_CONTRACT, without Markdown or extra text.',
    `OUTPUT_CONTRACT_VERSION:${request.contract_version}`,
    `OUTPUT_CONTRACT:${JSON.stringify(request.output_contract)}`,
    `REQUEST_JSON:${JSON.stringify(request)}`].join('\n'));
  assert(invocation.args.includes('--ignore-user-config'));
  assert(invocation.args.includes('tools.web_search=false'));
  assert(invocation.args.includes('--output-last-message'));
  assert(invocation.args.includes('default_permissions="storylines_extraction"'));
  assert(invocation.args.includes('model_provider="storylines_single_attempt"'));
  const configuration = 'model_providers.storylines_single_attempt={name="OpenAI single attempt",wire_api="responses",requires_openai_auth=true,request_max_retries=0,stream_max_retries=0,supports_websockets=false}';
  assert(invocation.args.includes(configuration));
  assert.deepEqual(response.parameters.provider_configuration,
    p.describeRequestIdentity(request).provider_invocation.provider_configuration);
  assert.equal(response.parameters.provider_configuration.configuration, configuration);
  assert.equal(response.parameters.provider_configuration.version, 'storylines-narrative-support-single-attempt/1.0.0');
  const replay = provider({ journal, transport: async () => { throw new Error('must not call'); } });
  assert.deepEqual(await replay.complete(request), response);
  assert.equal(replay.liveCallCount, 0);
  assert.equal(replay.replayCallCount, 1);
  assert.deepEqual(await replay.revalidateSavedResponse(request, response.codex_cli_response_reference), response);
  assert.equal(replay.liveCallCount, 0);
});

test('refuses unknown purposes, altered prepared input, absent journal and input overflow before transport', async t => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const { request, journal } = setup(t);
  let calls = 0;
  const transport = async () => { calls++; throw new Error('must not call'); };
  await assert.rejects(provider({ transport }).complete(request), /DURABLE_JOURNAL_REQUIRED/);
  const p = provider({ journal, transport });
  await assert.rejects(p.complete({ ...request, purpose: 'unknown-review' }), /PURPOSE_NOT_SUPPORTED/);
  for (const mutate of [r => { r.prompt_template += ' change'; },
    r => { r.assertions[0].text += ' unsupported'; },
    r => { r.output_contract.extra = 'not allowed'; }]) {
    const changed = structuredClone(request); mutate(changed);
    const body = { ...changed }; delete body.request_digest;
    changed.request_digest = modelRequestDigest(body);
    await assert.rejects(p.complete(changed), /NARRATIVE_SUPPORT_REVIEW_/);
  }
  await assert.rejects(provider({ journal, transport, maxInputBytes: 100 }).complete(request), /NARRATIVE_SUPPORT_INPUT_LIMIT_EXCEEDED/);
  assert.equal(calls, 0);
});

test('transport failure is recorded once without retry and missing native final is refused', async t => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const { request, journal } = setup(t);
  let calls = 0;
  const p = provider({ journal, transport: async () => { calls++; throw new Error('fixture transport failure'); } });
  await assert.rejects(p.complete(request), /fixture transport failure/);
  assert.equal(calls, 1);
  const other = setup(t);
  const missing = provider({ journal: other.journal,
    transport: async () => ({ exitCode: 0, stdout: jsonl({}), stderr: '' }),
    nativeFinalReader: async () => ({ state: 'MISSING', text: null }) });
  await assert.rejects(missing.complete(request), /NATIVE_FINAL/);
  assert.equal(missing.liveCallCount, 1);
});

test('both frozen field-support requests retain their exact historical provider identities without calls', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/kcs-qts-field-support-development-20261018')) return;
  const directory = path.resolve('.extract-runs/kcs-qts-field-support-development-20261018');
  const frozen = JSON.parse(fs.readFileSync(path.join(directory, 'frozen.json')));
  const sha=bytes=>require('node:crypto').createHash('sha256').update(bytes).digest('hex');
  for(const [file,digest]of Object.entries(frozen.files))assert.equal(sha(fs.readFileSync(path.join(directory,file))),digest);
  const {checkedHistoricalInvocationBase,describeCodexCliRequest}=require('../lib/storylines/codex-cli-model-provider');
  for (const row of frozen.cases) {
    assert.equal(sha(fs.readFileSync(row.execution.command)),row.execution.command_sha256);
    const {output_contract_version,output_contract_digest,...base}=row.execution.provider_invocation;
    assert.equal(base.binary_file_identity.resolved_path,fs.realpathSync(row.execution.command));
    const providerInvocationBase=checkedHistoricalInvocationBase(base,{model:frozen.settings.model,
      reasoningEffort:frozen.settings.reasoning_effort,binaryPath:row.execution.command});
    const request = JSON.parse(fs.readFileSync(path.join(directory, `${row.id}.request.json`)));
    const identity=describeCodexCliRequest(request,{providerInvocationBase,maxInputBytes:frozen.settings.max_input_bytes});
    assert.deepEqual({request_digest:identity.requestIdentity,provider_invocation:identity.providerInvocation}, {
      request_digest: row.execution.request_digest, provider_invocation: row.execution.provider_invocation });
    assert.equal(sha(identity.prompt),row.execution.request_digest);
  }
});

test('caller mutation during transport cannot change the returned review request binding', async t => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const { request: frozen, journal } = setup(t), request = structuredClone(frozen);
  let started;
  const entered = new Promise(resolve => { started = resolve; });
  let finish;
  const p = provider({ journal, transport: async () => {
    started(); return new Promise(resolve => { finish = resolve; });
  } });
  const pending = p.complete(request);
  await entered;
  request.request_digest = 'model-request:' + '0'.repeat(64);
  request.purpose = 'unknown-review';
  finish({ exitCode: 0, stdout: jsonl({ assertion_checks: [], fact_coverage: [] }), stderr: '' });
  assert.equal((await pending).request_digest, frozen.request_digest);
});
