'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  EXPECTED_AUDIT_PROFILE_IDENTITY,
  ORDINARY_NEGATIVE_DISCLOSURE_RETRY_JOB_SCHEMA,
  assertOrdinaryNegativeDisclosureJob,
  createOrdinaryNegativeDisclosureJob,
  createOrdinaryNegativeDisclosureRetryJob,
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

function failed(overrides = {}) {
  const queued = createOrdinaryNegativeDisclosureJob({ request: { ...request, ...overrides },
    clock: () => '2026-09-09T14:00:00.000Z' });
  const running = transitionOrdinaryNegativeDisclosureJob({ job: queued, status: 'RUNNING',
    claim: { claim_token: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', worker_id: 'worker-one',
      host_id: queued.request.host_id, provider_timeout_ms: 1000,
      claimed_at: '2026-09-09T14:00:01.000Z', lease_expires_at: '2026-09-09T14:01:02.000Z' },
    clock: () => '2026-09-09T14:00:01.000Z' });
  return transitionOrdinaryNegativeDisclosureJob({ job: running, status: 'FAILED',
    outcome: { code: 'ORDINARY_NEGATIVE_DISCLOSURE_BINDING_DRIFT' },
    clock: () => '2026-09-09T14:00:02.000Z' });
}

test('one failed predecessor produces one immutable content-addressed retry identity', () => {
  const predecessor = failed();
  const first = createOrdinaryNegativeDisclosureRetryJob({ predecessor,
    clock: () => '2026-09-09T15:00:00.000Z' });
  const second = createOrdinaryNegativeDisclosureRetryJob({ predecessor,
    clock: () => '2026-09-09T16:00:00.000Z' });

  assert.equal(first.schema, ORDINARY_NEGATIVE_DISCLOSURE_RETRY_JOB_SCHEMA);
  assert.equal(first.request.retry_of_negative_disclosure_job_id,
    predecessor.negative_disclosure_job_id);
  assert.deepEqual(Object.fromEntries(Object.entries(first.request)
    .filter(([key]) => key !== 'retry_of_negative_disclosure_job_id')), predecessor.request);
  assert.equal(first.negative_disclosure_job_id, second.negative_disclosure_job_id);
  assert.notEqual(first.negative_disclosure_job_id, predecessor.negative_disclosure_job_id);
  assert.equal(first.status, 'QUEUED');
  assert.equal(first.version, 0);
  assert.equal(Object.isFrozen(first.request), true);
  assertOrdinaryNegativeDisclosureJob(first);
});

test('retry creation refuses non-failed and malformed predecessors', () => {
  const queued = createOrdinaryNegativeDisclosureJob({ request,
    clock: () => '2026-09-09T14:00:00.000Z' });
  assert.throws(() => createOrdinaryNegativeDisclosureRetryJob({ predecessor: queued }),
    /ORDINARY_NEGATIVE_DISCLOSURE_JOB_RETRY_PREDECESSOR_INVALID/);
  assert.throws(() => createOrdinaryNegativeDisclosureRetryJob({ predecessor: {
    ...failed(), negative_disclosure_job_id: `ordinary-negative-disclosure-job:${hex('f')}`
  } }), /ORDINARY_NEGATIVE_DISCLOSURE_JOB_/);
});

test('retry schema requires the exact linked request and preserves legacy v1 jobs', () => {
  const predecessor = failed();
  const retry = createOrdinaryNegativeDisclosureRetryJob({ predecessor,
    clock: () => '2026-09-09T15:00:00.000Z' });
  const legacy = createOrdinaryNegativeDisclosureJob({ request,
    clock: () => '2026-09-09T15:00:00.000Z' });

  assertOrdinaryNegativeDisclosureJob(legacy);
  for (const requestChange of [
    { retry_of_negative_disclosure_job_id: undefined },
    { retry_of_negative_disclosure_job_id: `ordinary-negative-disclosure-job:${hex('f')}` },
    { extra: true }
  ]) assert.throws(() => assertOrdinaryNegativeDisclosureJob({ ...retry,
    request: { ...retry.request, ...requestChange } }), /ORDINARY_NEGATIVE_DISCLOSURE_JOB_/);
  assert.throws(() => assertOrdinaryNegativeDisclosureJob({ ...retry,
    schema: legacy.schema }), /ORDINARY_NEGATIVE_DISCLOSURE_JOB_/);
});

test('a failed retry links its child to itself while retaining the original bindings', () => {
  const original = failed();
  const retry = createOrdinaryNegativeDisclosureRetryJob({ predecessor: original,
    clock: () => '2026-09-09T15:00:00.000Z' });
  const runningRetry = transitionOrdinaryNegativeDisclosureJob({ job: retry, status: 'RUNNING',
    claim: { claim_token: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', worker_id: 'worker-two',
      host_id: retry.request.host_id, provider_timeout_ms: 1000,
      claimed_at: '2026-09-09T15:00:01.000Z', lease_expires_at: '2026-09-09T15:01:02.000Z' },
    clock: () => '2026-09-09T15:00:01.000Z' });
  const failedRetry = transitionOrdinaryNegativeDisclosureJob({ job: runningRetry, status: 'FAILED',
    outcome: { code: 'ORDINARY_NEGATIVE_DISCLOSURE_AUDIT_FAILED' },
    clock: () => '2026-09-09T15:00:02.000Z' });
  const child = createOrdinaryNegativeDisclosureRetryJob({ predecessor: failedRetry,
    clock: () => '2026-09-09T16:00:00.000Z' });

  assert.equal(child.request.retry_of_negative_disclosure_job_id,
    failedRetry.negative_disclosure_job_id);
  assert.deepEqual(Object.fromEntries(Object.entries(child.request)
    .filter(([key]) => key !== 'retry_of_negative_disclosure_job_id')), original.request);
});

test('retry creation time cannot precede the predecessor failure', () => {
  assert.throws(() => createOrdinaryNegativeDisclosureRetryJob({ predecessor: failed(),
    clock: () => '2026-09-09T14:00:01.999Z' }),
  /ORDINARY_NEGATIVE_DISCLOSURE_JOB_CLOCK_INVALID/);
});

test('retry construction does not freeze caller-owned predecessor data', () => {
  const predecessor = structuredClone(failed());
  const child = createOrdinaryNegativeDisclosureRetryJob({ predecessor,
    clock: () => '2026-09-09T15:00:00.000Z' });
  assert.equal(Object.isFrozen(child.request.audit_profile_identity), true);
  assert.equal(Object.isFrozen(predecessor.request.audit_profile_identity), false);
  predecessor.request.audit_profile_identity.digest = hex('f');
  assert.notEqual(child.request.audit_profile_identity.digest,
    predecessor.request.audit_profile_identity.digest);
});
