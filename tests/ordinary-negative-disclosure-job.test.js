'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  EXPECTED_AUDIT_PROFILE_IDENTITY,
  assertOrdinaryNegativeDisclosureJob,
  createOrdinaryNegativeDisclosureJob,
  transitionOrdinaryNegativeDisclosureJob
} = require('../lib/storylines/ordinary-negative-disclosure-job');

const hex = character => character.repeat(64);
const request = Object.freeze({
  ordinary_analysis_job_id: `ordinary-analysis-job:${hex('1')}`,
  analysis_snapshot_id: `analysis-snapshot:${hex('2')}`,
  source_bundle_id: `local-source-bundle:${hex('3')}`,
  background_examination_scope_id: `background-examination-scope:${hex('4')}`,
  audit_profile_identity: EXPECTED_AUDIT_PROFILE_IDENTITY,
  ordinary_result_receipt_id: `ordinary-analysis-result-package-receipt:${hex('5')}`,
  host_id: 'ben-mac-studio', provider_settings_digest: hex('6')
});

function queued() {
  return createOrdinaryNegativeDisclosureJob({ request,
    clock: () => '2026-09-09T14:00:00.000Z' });
}

function running(job = queued()) {
  return transitionOrdinaryNegativeDisclosureJob({ job, status: 'RUNNING', claim: {
    claim_token: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', worker_id: 'worker-one',
    host_id: request.host_id, provider_timeout_ms: 300000,
    claimed_at: '2026-09-09T14:00:01.000Z', lease_expires_at: '2026-09-09T14:06:01.000Z'
  }, clock: () => '2026-09-09T14:00:01.000Z' });
}

test('creates one immutable content-addressed queued job', () => {
  const first = queued();
  const second = createOrdinaryNegativeDisclosureJob({ request,
    clock: () => '2026-09-09T15:00:00.000Z' });
  assert.equal(first.negative_disclosure_job_id, second.negative_disclosure_job_id);
  assert.equal(first.status, 'QUEUED');
  assert.equal(first.version, 0);
  assert.equal(Object.isFrozen(first.request), true);
  assertOrdinaryNegativeDisclosureJob(first);
});

test('request shape and fixed audit profile fail closed', () => {
  for (const invalid of [
    { ...request, extra: true },
    { ...request, ordinary_analysis_job_id: `ordinary-analysis-job:${hex('a')}`, host_id: '../x' },
    { ...request, audit_profile_identity: { ...EXPECTED_AUDIT_PROFILE_IDENTITY, version: '2.4.0' } },
    { ...request, ordinary_result_receipt_id: `receipt:${hex('5')}` }
  ]) assert.throws(() => createOrdinaryNegativeDisclosureJob({ request: invalid }),
    /ORDINARY_NEGATIVE_DISCLOSURE_JOB_REQUEST_INVALID/);
});

test('claims use exact v4 ownership and timeout plus sixty seconds', () => {
  const job = running();
  assert.equal(job.version, 1);
  assert.equal(job.status, 'RUNNING');
  assertOrdinaryNegativeDisclosureJob(job);
  for (const change of [
    { claim_token: 'not-a-uuid' },
    { provider_timeout_ms: 999 },
    { lease_expires_at: '2026-09-09T14:06:00.999Z' },
    { host_id: 'other-host' }
  ]) assert.throws(() => transitionOrdinaryNegativeDisclosureJob({ job: queued(),
    status: 'RUNNING', claim: { ...job.claim, ...change },
    clock: () => '2026-09-09T14:00:01.000Z' }), /_CLAIM_INVALID/);
});

test('only fixed transitions and outcomes are accepted', () => {
  const job = running();
  const paused = transitionOrdinaryNegativeDisclosureJob({ job, status: 'PAUSED',
    outcome: { audit_run_id: `candidate-source-audit-run:${hex('7')}` },
    clock: () => '2026-09-09T14:00:02.000Z' });
  assert.equal(paused.version, 2);
  assert.equal(paused.claim, null);
  assert.throws(() => transitionOrdinaryNegativeDisclosureJob({ job: paused, status: 'READY',
    outcome: { receipt: {} } }), /_TRANSITION_INVALID/);
  assert.throws(() => transitionOrdinaryNegativeDisclosureJob({ job, status: 'FAILED',
    outcome: { code: 'ANY_CODE' } }), /_OUTCOME_INVALID/);
  for (const [status, outcome] of [
    ['READY', { receipt: { schema: 'fixture' } }],
    ['FAILED', { code: 'ORDINARY_NEGATIVE_DISCLOSURE_AUDIT_FAILED' }],
    ['RECOVERY_REQUIRED', { code: 'ORDINARY_NEGATIVE_DISCLOSURE_PROVIDER_STATE_UNCERTAIN' }]
  ]) assert.equal(transitionOrdinaryNegativeDisclosureJob({ job, status, outcome,
    clock: () => '2026-09-09T14:00:02.000Z' }).status, status);
});

test('tampering with identity, request, time or version is rejected', () => {
  const job = running();
  for (const changed of [
    { ...job, negative_disclosure_job_id: `ordinary-negative-disclosure-job:${hex('f')}` },
    { ...job, request: { ...job.request, source_bundle_id: `local-source-bundle:${hex('f')}` } },
    { ...job, version: 0 },
    { ...job, updated_at: '2026-09-09T13:59:59.000Z' }
  ]) assert.throws(() => assertOrdinaryNegativeDisclosureJob(changed),
    /ORDINARY_NEGATIVE_DISCLOSURE_JOB_/);
});
