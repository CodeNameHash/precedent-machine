'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable, Writable } = require('node:stream');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { ORDINARY_SOURCE_CAPTURE_CHILD_INPUT_SCHEMA,
  ORDINARY_SOURCE_CAPTURE_CHILD_OUTPUT_SCHEMA, MAX_SOURCE_CAPTURE_MESSAGE_BYTES }
  = require('../lib/server/ordinary-source-capture-runtime');
const { CHILD_ENV_KEYS, childEnvironment, main }
  = require('../scripts/run-ordinary-source-capture-child');

function streams(text) {
  let stdout = '';
  let stderr = '';
  return { stdin: Readable.from([text]),
    stdout: new Writable({ write(chunk, encoding, done) { stdout += chunk; done(); } }),
    stderr: new Writable({ write(chunk, encoding, done) { stderr += chunk; done(); } }),
    values: () => ({ stdout, stderr }) };
}
function input() {
  return { schema: ORDINARY_SOURCE_CAPTURE_CHILD_INPUT_SCHEMA,
    ordinary_source_intake_id: `ordinary-source-intake:${'a'.repeat(64)}`,
    request_digest: 'b'.repeat(64), host_id: 'preview-host', worker_id: 'capture-1',
    claim_token: '22222222-2222-4222-8222-222222222222', expected_version: 1,
    capture_deadline_at: '2026-09-06T10:02:00.000Z' };
}

test('entry accepts one bounded message and emits one bounded confirmed line', async () => {
  const selected = input();
  const io = streams(JSON.stringify(selected));
  let received;
  const code = await main({ argv: ['node', 'child'], ...io, env: {
    STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
    STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://example.supabase.co',
    STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'secret',
    VERCEL_ENV: 'preview', NODE_OPTIONS: '--inspect', CUSTOM_DNS: 'host'
  }, runtime: async value => {
    received = value;
    return { schema: ORDINARY_SOURCE_CAPTURE_CHILD_OUTPUT_SCHEMA,
      state: 'ADMISSION_CONFIRMED', ordinary_source_intake_id: selected.ordinary_source_intake_id,
      request_digest: selected.request_digest,
      ordinary_source_package_journal_id: contentId('ordinary-source-package-journal', {
        ordinary_source_intake_id: selected.ordinary_source_intake_id }),
      transaction_id: 'd'.repeat(64), admission_set_id: 'e'.repeat(64),
      document_ids: ['f'.repeat(64)], package_digest: '1'.repeat(64),
      confirmation: { basis: 'CORE_RETURN_AND_REGISTRY', admission_set_id: 'e'.repeat(64) } };
  } });
  assert.equal(code, 0);
  assert.deepEqual(Object.keys(received.env), CHILD_ENV_KEYS);
  assert.equal(Object.hasOwn(received.env, 'NODE_OPTIONS'), false);
  assert.equal(io.values().stderr, '');
  const parsed = JSON.parse(io.values().stdout);
  assert.equal(parsed.request_digest, selected.request_digest);
  assert.deepEqual(Object.keys(parsed), ['schema', 'state', 'ordinary_source_intake_id',
    'request_digest', 'ordinary_source_package_journal_id', 'transaction_id',
    'admission_set_id', 'document_ids', 'package_digest', 'confirmation']);
});

test('entry rejects arguments and oversized input without calling runtime', async () => {
  for (const [argv, text] of [
    [['node', 'child', '--url=secret'], '{}'],
    [['node', 'child'], 'x'.repeat(MAX_SOURCE_CAPTURE_MESSAGE_BYTES + 1)]
  ]) {
    const io = streams(text);
    let calls = 0;
    const code = await main({ argv, ...io, runtime: async () => { calls += 1; } });
    assert.equal(code, 1);
    assert.equal(calls, 0);
    assert.deepEqual(io.values(), { stdout: '', stderr: 'ORDINARY_SOURCE_CAPTURE_CHILD_FAILED\n' });
  }
});

test('entry redacts parse and runtime errors from both output streams', async () => {
  for (const [text, runtime] of [
    ['not json', async () => null],
    [JSON.stringify(input()), async () => { throw new Error('secret URL and service key'); }]
  ]) {
    const io = streams(text);
    const code = await main({ argv: ['node', 'child'], ...io, runtime });
    assert.equal(code, 1);
    assert.equal(io.values().stdout, '');
    assert.equal(io.values().stderr, 'ORDINARY_SOURCE_CAPTURE_CHILD_FAILED\n');
  }
});

test('entry validates input before runtime and output before serialisation', async () => {
  let runtimeCalls = 0;
  let hostileCalls = 0;
  const invalidInput = streams(JSON.stringify({ ...input(), host_id: 123 }));
  assert.equal(await main({ argv: ['node', 'child'], ...invalidInput,
    runtime: async () => { runtimeCalls += 1; } }), 1);
  assert.equal(runtimeCalls, 0);
  const invalidOutput = streams(JSON.stringify(input()));
  const output = { schema: ORDINARY_SOURCE_CAPTURE_CHILD_OUTPUT_SCHEMA,
    state: 'ADMISSION_CONFIRMED', ordinary_source_intake_id: input().ordinary_source_intake_id,
    request_digest: input().request_digest,
    ordinary_source_package_journal_id: contentId('ordinary-source-package-journal', {
      ordinary_source_intake_id: input().ordinary_source_intake_id }),
    transaction_id: 'd'.repeat(64), admission_set_id: 'e'.repeat(64),
    document_ids: ['f'.repeat(64)], package_digest: '1'.repeat(64),
    confirmation: { basis: 'CORE_RETURN_AND_REGISTRY', admission_set_id: 'e'.repeat(64) } };
  Object.defineProperty(output, 'toJSON', { enumerable: true,
    value() { hostileCalls += 1; return {}; } });
  assert.equal(await main({ argv: ['node', 'child'], ...invalidOutput,
    runtime: async () => output }), 1);
  assert.equal(hostileCalls, 0);
  assert.deepEqual(invalidOutput.values(), { stdout: '',
    stderr: 'ORDINARY_SOURCE_CAPTURE_CHILD_FAILED\n' });
});

test('child environment copies only the fixed Preview fields', () => {
  assert.deepEqual(childEnvironment({ STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
    STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'url',
    STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'key', VERCEL_ENV: 'preview',
    NODE_OPTIONS: 'bad', HTTPS_PROXY: 'bad' }), {
    STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
    STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'url',
    STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'key', VERCEL_ENV: 'preview'
  });
});
