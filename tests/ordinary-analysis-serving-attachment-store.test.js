'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createClient } = require('@supabase/supabase-js');

const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { deriveOrdinaryAnalysisResultReceiptId }
  = require('../lib/server/ordinary-analysis-result-package');
const { DERIVATION_VERSION_1_1, DERIVATION_DIGEST_1_1 }
  = require('../lib/server/ordinary-analysis-serving-artifact');
const { createOrdinaryAnalysisServingAttachment }
  = require('../lib/server/ordinary-analysis-serving-attachment');
const { INSTALL_RPC, READ_RPC, createSupabaseOrdinaryAnalysisServingAttachmentStore }
  = require('../lib/server/ordinary-analysis-serving-attachment-store');

function readyJob() {
  const binding = { host_id: 'test-host',
    source_bundle_id: `local-source-bundle:${'1'.repeat(64)}`,
    extraction_profile_identity: { profile_id: 'process', version: '2.0.0',
      contract_version: 'process/2.0.0', digest: '2'.repeat(64) },
    source_audit_profile_identity: { profile_id: 'audit', version: '2.1.0',
      contract_version: 'audit/2.1.0', digest: '3'.repeat(64) },
    runner_version: 'runner/1.0.0', provider_settings_digest: '4'.repeat(64),
    assessment_partition: 'DEVELOPMENT' };
  const queued = createOrdinaryAnalysisJob({ request: { selection_key: 'fixture',
    request_nonce: '11111111-1111-4111-8111-111111111111' },
  catalogue: { resolve: () => binding }, clock: () => '2026-09-06T10:00:00.000Z' });
  return { ...structuredClone(queued), status: 'READY', version: 3,
    updated_at: '2026-09-06T10:05:00.000Z', outcome: {
      analysis_run_id: `analysis-run:${'5'.repeat(64)}`,
      analysis_snapshot_id: `analysis-snapshot:${'6'.repeat(64)}`,
      candidate_source_audit_id: `candidate-source-audit:${'7'.repeat(64)}`,
      completed_source_units: 120, total_source_units: 120 } };
}

function attachment(job = readyJob()) {
  const files = [
    { relative_path: 'local-source-bundle.json', byte_length: 100, sha256: '8'.repeat(64) },
    { relative_path: 'analysis/phase1a-analysis.json', byte_length: 200,
      sha256: '9'.repeat(64) },
    { relative_path: 'analysis/candidate-source-audit.json', byte_length: 300,
      sha256: 'a'.repeat(64) }
  ];
  const authority = { schema: 'storylines-ordinary-analysis-serving-authority/1.0.0',
    ordinary_analysis_job_id: job.ordinary_analysis_job_id, job_version: job.version,
    request_binding: structuredClone(job.request.binding), ready_outcome: structuredClone(job.outcome),
    derivation_version: DERIVATION_VERSION_1_1, derivation_digest: DERIVATION_DIGEST_1_1,
    package_files: files };
  return createOrdinaryAnalysisServingAttachment({ job, authority,
    result_package_receipt_id: deriveOrdinaryAnalysisResultReceiptId({ job, files }),
    manifest_descriptor: {
      serving_manifest_id: `ordinary-analysis-serving-manifest:${'b'.repeat(64)}`,
      byte_length: 4096, sha256: 'c'.repeat(64) } });
}

function fixture(handler) {
  const calls = [];
  const client = { async rpc(name, args) {
    calls.push({ name, args: structuredClone(args) });
    return handler(name, args, calls.length);
  } };
  return { calls, store: createSupabaseOrdinaryAnalysisServingAttachmentStore({ client }) };
}

test('read returns only an exact attachment bound to the supplied READY job', async () => {
  const job = readyJob(); const saved = attachment(job);
  const f = fixture((name, args) => {
    assert.equal(name, READ_RPC);
    assert.deepEqual(args, { p_ordinary_analysis_job_id: job.ordinary_analysis_job_id,
      p_expected_version: 3 });
    return { data: saved, error: null };
  });
  const result = await f.store.read({ job });
  assert.deepEqual(result, saved);
  assert.notEqual(result, saved);
  assert.equal((await fixture(() => ({ data: null, error: null })).store.read({ job })), null);
});

test('hostile and non-ready inputs fail before an RPC without invoking accessors', async () => {
  const f = fixture(() => assert.fail('no rpc'));
  const job = readyJob();
  for (const input of [null, {}, { job, extra: true },
    { job: { ...job, status: 'PAUSED', outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE',
      completed_source_units: 120, total_source_units: 120 } } }]) {
    await assert.rejects(f.store.read(input), /INPUT_INVALID|JOB_INVALID/);
  }
  let invoked = false;
  const accessor = {};
  Object.defineProperty(accessor, 'job', { enumerable: true, get() { invoked = true; } });
  await assert.rejects(f.store.read(accessor), /INPUT_INVALID/);
  await assert.rejects(f.store.install({ job, attachment: { bad: true } }), /ATTACHMENT_INVALID/);
  assert.equal(invoked, false);
  assert.equal(f.calls.length, 0);
});

test('install validates and detaches before its sole write', async () => {
  const job = readyJob(); const saved = attachment(job); let release;
  const pending = new Promise(resolve => { release = resolve; });
  const f = fixture(async (name, args) => {
    assert.equal(name, INSTALL_RPC);
    assert.deepEqual(args, { p_attachment: saved });
    await pending;
    return { data: saved, error: null };
  });
  const input = { job: structuredClone(job), attachment: structuredClone(saved) };
  const running = f.store.install(input);
  input.job.version = 99;
  input.attachment.manifest_descriptor.sha256 = 'f'.repeat(64);
  release();
  assert.deepEqual(await running, saved);
  assert.equal(f.calls.length, 1);
});

test('exact repeated installs are idempotent and changed returned bindings fail closed', async () => {
  const job = readyJob(); const saved = attachment(job);
  const f = fixture(() => ({ data: saved, error: null }));
  assert.deepEqual(await f.store.install({ job, attachment: saved }), saved);
  assert.deepEqual(await f.store.install({ job, attachment: saved }), saved);
  assert.equal(f.calls.length, 2);
  for (const change of [
    value => { value.authority.job_version = 4; },
    value => { value.authority.request_binding.host_id = 'other'; },
    value => { value.authority.ready_outcome.analysis_run_id = `analysis-run:${'d'.repeat(64)}`; },
    value => { value.manifest_descriptor.sha256 = 'e'.repeat(64); }
  ]) {
    const changed = structuredClone(saved); change(changed);
    const x = fixture(() => ({ data: changed, error: null }));
    await assert.rejects(x.store.install({ job, attachment: saved }),
      /RESPONSE_INVALID|RESPONSE_MISMATCH/);
    assert.equal(x.calls.length, 1);
  }
});

test('a lost install reply reads back once and never writes twice', async () => {
  const job = readyJob(); const saved = attachment(job);
  for (const installResult of ['throw', { data: null, error: { code: 'lost' } }]) {
    const f = fixture((name, args, count) => {
      if (count === 1) {
        assert.equal(name, INSTALL_RPC);
        if (installResult === 'throw') throw new Error('transport secret');
        return installResult;
      }
      assert.equal(name, READ_RPC);
      return { data: saved, error: null };
    });
    assert.deepEqual(await f.store.install({ job, attachment: saved }), saved);
    assert.deepEqual(f.calls.map(call => call.name), [INSTALL_RPC, READ_RPC]);
  }
});

test('uncertain install without an exact readback and malformed responses fail safely', async () => {
  const job = readyJob(); const saved = attachment(job);
  for (const responses of [
    [undefined], [{ data: saved }], [{ data: null, error: null }],
    [{ data: null, error: { message: 'secret' } }, { data: null, error: null }],
    [{ data: null, error: { message: 'secret' } }, { data: { bad: true }, error: null }]
  ]) {
    const f = fixture((name, args, count) => responses[count - 1]);
    await assert.rejects(f.store.install({ job, attachment: saved }), error =>
      /^ORDINARY_ANALYSIS_SERVING_ATTACHMENT_STORE_/.test(error.message)
      && !error.message.includes('secret') && error.cause === undefined);
    assert.equal(f.calls.filter(call => call.name === INSTALL_RPC).length, 1);
  }
  const read = fixture(() => ({ data: null, error: { message: 'secret' } }));
  await assert.rejects(read.store.read({ job }), error => !error.message.includes('secret'));
});

test('installed Supabase client sends exact RPC bodies through fake network', async () => {
  const job = readyJob(); const saved = attachment(job); const requests = [];
  const client = createClient('https://example.supabase.co', 'service-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (url, options) => {
      requests.push({ url: String(url), body: JSON.parse(options.body) });
      const name = new URL(url).pathname.split('/').pop();
      return Response.json(name === INSTALL_RPC ? saved : saved);
    } }
  });
  const store = createSupabaseOrdinaryAnalysisServingAttachmentStore({ client });
  assert.deepEqual(await store.install({ job, attachment: saved }), saved);
  assert.deepEqual(await store.read({ job }), saved);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0].body, { p_attachment: saved });
  assert.deepEqual(requests[1].body,
    { p_ordinary_analysis_job_id: job.ordinary_analysis_job_id, p_expected_version: 3 });
});
