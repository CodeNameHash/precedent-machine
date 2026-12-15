'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createClient } = require('@supabase/supabase-js');
const { createSupabaseOrdinaryAnalysisJobStore }
  = require('../lib/server/ordinary-analysis-job-store');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createCompletedAuditRetryReconciliationProof }
  = require('../lib/storylines/ordinary-analysis-completed-audit-retry-reconciliation');

const binding = { host_id: 'test-host',
  source_bundle_id: `local-source-bundle:${'a'.repeat(64)}`,
  extraction_profile_identity: { profile_id: 'phase2-process', version: '2.1.0',
    contract_version: 'storylines-process-extraction/2.1.0', digest: 'b'.repeat(64) },
  source_audit_profile_identity: { profile_id: 'candidate-source-audit', version: '2.1.0',
    contract_version: 'storylines-candidate-source-audit/2.1.0', digest: 'c'.repeat(64) },
  runner_version: 'storylines-local-analysis-runner/1.0.0',
  provider_settings_digest: 'd'.repeat(64) };
const queued = createOrdinaryAnalysisJob({ request: { selection_key: 'audit-retry-development',
  request_nonce: '11111111-1111-4111-8111-111111111111' },
catalogue: { resolve: () => structuredClone(binding) },
clock: () => '2026-09-07T12:00:00.000Z' });
const claim = { claim_token: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  worker_id: 'audit-recovery-worker', host_id: binding.host_id,
  provider_timeout_ms: 600_000, claimed_at: '2026-09-07T12:01:00.000Z',
  lease_expires_at: '2026-09-07T12:12:00.000Z' };
const running = { ...structuredClone(queued), status: 'RUNNING', version: 7,
  updated_at: claim.claimed_at, claim };
const input = { ordinary_analysis_job_id: queued.ordinary_analysis_job_id,
  expected_version: 6, expected_request: structuredClone(queued.request), claim };
const reconciliationProof = createCompletedAuditRetryReconciliationProof({
  ordinary_analysis_job_id: queued.ordinary_analysis_job_id,
  expected_job_version: 6, expected_job_request: queued.request,
  expected_host_id: binding.host_id, original_worker_record_sha256: '1'.repeat(64),
  original_worker_file_sha256: '2'.repeat(64),
  audit_run_id: `candidate-source-audit-run:${'3'.repeat(64)}`,
  base_analysis_snapshot_id: `analysis-snapshot:${'4'.repeat(64)}`,
  base_analysis_snapshot_digest: '5'.repeat(64), audit_profile_identity:
    binding.source_audit_profile_identity,
  audit_batch_id: `candidate-source-audit-batch:${'6'.repeat(64)}`,
  failed_model_run_id: `candidate-source-audit-model-run:${'7'.repeat(64)}`,
  completed_model_run_id: `candidate-source-audit-model-run:${'8'.repeat(64)}`,
  model_request_digest: `model-request:${'9'.repeat(64)}`,
  provider_request_digest: 'a'.repeat(64), provider_invocation_digest: 'b'.repeat(64),
  original_attempt_id: `codex-cli-attempt:${'c'.repeat(64)}`,
  original_attempt_record_sha256: 'd'.repeat(64),
  retry_attempt_id: `codex-cli-attempt:${'e'.repeat(64)}`,
  retry_attempt_record_sha256: 'f'.repeat(64),
  accepted_retry_validation_digest: '0'.repeat(64),
  recovery_reservation_event_id: `candidate-source-audit-recovery-event:${'1'.repeat(64)}`,
  recovery_completion_event_id: `candidate-source-audit-recovery-event:${'2'.repeat(64)}`,
  completed_batch_ids_digest: '3'.repeat(64), completed_batch_count: 1,
  total_batch_count: 2, completed_source_units: 2, total_source_units: 2,
  expected_durable_reserved_calls: 1
});
const paused = { ...structuredClone(queued), status: 'PAUSED', version: 7,
  updated_at: '2026-09-07T12:02:00.000Z', claim: null,
  outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE',
    completed_source_units: 2, total_source_units: 2 } };
const reconciliationBody = {
schema: 'storylines-ordinary-analysis-completed-audit-retry-reconciliation/1.0.0',
proof: reconciliationProof, ordinary_analysis_job_id: queued.ordinary_analysis_job_id,
prior_job_version: 6, resulting_job_version: 7,
reconciled_at: paused.updated_at, resulting_status: 'PAUSED',
resulting_outcome: paused.outcome };
const reconciliation = { reconciliation_id:
  contentId('ordinary-analysis-completed-audit-retry-reconciliation', reconciliationBody),
...reconciliationBody };

function tableRow(job) {
  const { schema, ...row } = structuredClone(job);
  return { schema_version: schema, ...row };
}

function installedStore(fetch) {
  const client = createClient('https://example.supabase.co', 'service-role-test', {
    auth: { persistSession: false, autoRefreshToken: false }, global: { fetch } });
  return createSupabaseOrdinaryAnalysisJobStore({ client });
}

test('audit retry adapter sends only the exact RPC arguments through the installed client', async () => {
  const requests = [];
  const store = installedStore(async (request, options) => {
    requests.push({ url: String(request), method: options.method,
      body: JSON.parse(options.body) });
    return new Response(JSON.stringify(running), { status: 200,
      headers: { 'content-type': 'application/json' } });
  });
  assert.deepEqual(await store.claimAuditRetry(input), running);
  assert.deepEqual(requests, [{
    url: 'https://example.supabase.co/rest/v1/rpc/storyline_claim_analysis_job_audit_retry',
    method: 'POST', body: {
      p_ordinary_analysis_job_id: input.ordinary_analysis_job_id,
      p_expected_version: 6,
      p_expected_request: input.expected_request,
      p_claim: claim
    }
  }]);
});

test('provider-uncertain audit retry uses its dedicated exact RPC', async () => {
  const requests = [];
  const store = installedStore(async (request, options) => {
    requests.push({ url: String(request), method: options.method,
      body: JSON.parse(options.body) });
    return new Response(JSON.stringify(running), { status: 200,
      headers: { 'content-type': 'application/json' } });
  });
  assert.deepEqual(await store.claimProviderUncertainAuditRetry(input), running);
  assert.deepEqual(requests, [{
    url: 'https://example.supabase.co/rest/v1/rpc/'
      + 'storyline_claim_analysis_job_provider_uncertain_audit_retry',
    method: 'POST', body: {
      p_ordinary_analysis_job_id: input.ordinary_analysis_job_id,
      p_expected_version: 6,
      p_expected_request: input.expected_request,
      p_claim: claim
    }
  }]);
});

test('lost audit retry reply converges only on the exact job and claim token', async () => {
  const requests = [];
  const store = installedStore(async (request, options) => {
    requests.push(String(request));
    if (options.method === 'POST') return new Response(JSON.stringify({ message: 'lost reply' }), {
      status: 400, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify([tableRow(running)]), { status: 200,
      headers: { 'content-type': 'application/json' } });
  });
  assert.deepEqual(await store.claimAuditRetry(input), running);
  assert.equal(requests.length, 2);
  assert.match(requests[1], /ordinary_analysis_job_id=eq\.ordinary-analysis-job%3A/);
  assert.match(requests[1], /status=eq\.RUNNING/);
  assert.match(requests[1], /claim=cs\./);
});

test('lost provider-uncertain retry reply converges on the exact claimed row', async () => {
  const requests = [];
  const store = installedStore(async (request, options) => {
    requests.push(String(request));
    if (options.method === 'POST') return new Response(JSON.stringify({ message: 'lost reply' }), {
      status: 400, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify([tableRow(running)]), { status: 200,
      headers: { 'content-type': 'application/json' } });
  });
  assert.deepEqual(await store.claimProviderUncertainAuditRetry(input), running);
  assert.equal(requests.length, 2);
  assert.match(requests[1], /ordinary_analysis_job_id=eq\.ordinary-analysis-job%3A/);
  assert.match(requests[1], /status=eq\.RUNNING/);
  assert.match(requests[1], /claim=cs\./);
});

test('audit retry adapter rejects malformed input and mismatched lost-reply readback', async () => {
  let calls = 0;
  const noCall = installedStore(async () => { calls += 1; throw new Error('MUST_NOT_CALL'); });
  for (const changed of [
    null,
    true,
    1,
    'invalid',
    {},
    { ...input, extra: true },
    { ...input, expected_version: 0 },
    { ...input, claim: { ...claim, provider_timeout_ms: 300_000 } },
    { ...input, claim: { ...claim, lease_expires_at: '2026-09-07T12:11:59.999Z' } },
    { ...input, claim: { ...claim, claimed_at: '2026-99-07T12:01:00.000Z' } }
  ]) await assert.rejects(noCall.claimAuditRetry(changed),
    /ORDINARY_ANALYSIS_JOB_STORE_AUDIT_RETRY_CLAIM_INPUT_INVALID/);
  await assert.rejects(noCall.claimProviderUncertainAuditRetry({ ...input,
    claim: { ...claim, provider_timeout_ms: 300_000 } }),
  /ORDINARY_ANALYSIS_JOB_STORE_AUDIT_RETRY_CLAIM_INPUT_INVALID/);
  assert.equal(calls, 0);

  const wrong = { ...structuredClone(running), version: 8 };
  const mismatched = installedStore(async (request, options) => options.method === 'POST'
    ? new Response(JSON.stringify({ message: 'lost reply' }), { status: 400,
      headers: { 'content-type': 'application/json' } })
    : new Response(JSON.stringify([tableRow(wrong)]), { status: 200,
      headers: { 'content-type': 'application/json' } }));
  await assert.rejects(mismatched.claimAuditRetry(input),
    /ORDINARY_ANALYSIS_JOB_STORE_AUDIT_RETRY_CLAIM_FAILED/);
});

test('successful audit retry response cannot substitute another valid job', async () => {
  let calls = 0;
  const foreign = { ...structuredClone(running),
    ordinary_analysis_job_id: `ordinary-analysis-job:${'f'.repeat(64)}` };
  const store = installedStore(async () => {
    calls += 1;
    return new Response(JSON.stringify(foreign), { status: 200,
      headers: { 'content-type': 'application/json' } });
  });
  await assert.rejects(store.claimAuditRetry(input),
    /ORDINARY_ANALYSIS_JOB_STORE_AUDIT_RETRY_CLAIM_RESULT_INVALID/);
  assert.equal(calls, 1);
});

test('completed audit retry reconciliation is proof-bound and lost-reply safe', async () => {
  let mode = 'direct';
  const requests = [];
  const store = installedStore(async (request, options) => {
    requests.push({ url: String(request), method: options.method });
    if (options.method === 'POST') return mode === 'direct'
      ? new Response(JSON.stringify({ job: paused, reconciliation }), { status: 200,
        headers: { 'content-type': 'application/json' } })
      : new Response(JSON.stringify({ message: 'lost' }), { status: 400,
        headers: { 'content-type': 'application/json' } });
    if (String(request).includes('completed_audit_retry_reconciliations')) {
      return new Response(JSON.stringify([{ reconciliation }]), { status: 200,
        headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify([tableRow(paused)]), { status: 200,
      headers: { 'content-type': 'application/json' } });
  });
  assert.deepEqual(await store.reconcileCompletedAuditRetry(reconciliationProof),
    { job: paused, reconciliation });
  mode = 'lost';
  assert.deepEqual(await store.reconcileCompletedAuditRetry(reconciliationProof),
    { job: paused, reconciliation });
  assert.equal(requests.filter(row => row.method === 'POST').length, 2);
  assert.equal(requests.filter(row => row.method === 'GET').length, 2);
  const noCall = installedStore(async () => { throw new Error('MUST_NOT_CALL'); });
  await assert.rejects(noCall.reconcileCompletedAuditRetry({}),
    /COMPLETED_AUDIT_RETRY_INPUT_INVALID/);
});
