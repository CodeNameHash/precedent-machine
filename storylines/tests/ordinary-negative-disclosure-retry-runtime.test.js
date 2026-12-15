'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readOrdinaryBackgroundExaminationSource }
  = require('../lib/server/ordinary-background-examination-source');
const {
  EXPECTED_AUDIT_PROFILE_IDENTITY,
  createOrdinaryNegativeDisclosureJob,
  transitionOrdinaryNegativeDisclosureJob
} = require('../lib/storylines/ordinary-negative-disclosure-job');
const { createOrdinarySelectedReviewRuntimeFixture }
  = require('./helpers/ordinary-selected-review-runtime-fixture');

const reviewer = Object.freeze({ reviewer_id: 'lawyer-ben' });

async function failedJob(ordinary, changes = {}) {
  const source = await readOrdinaryBackgroundExaminationSource({ snapshot: ordinary.snapshot,
    directory: path.join(ordinary.saved.root, 'selected-review-runtime-package') });
  const request = { ordinary_analysis_job_id: ordinary.saved.job.ordinary_analysis_job_id,
    analysis_snapshot_id: ordinary.snapshot.analysis_snapshot_id,
    source_bundle_id: ordinary.saved.job.request.binding.source_bundle_id,
    background_examination_scope_id: source.scope.background_examination_scope_id,
    audit_profile_identity: EXPECTED_AUDIT_PROFILE_IDENTITY,
    ordinary_result_receipt_id: ordinary.receipt.receipt_id,
    host_id: ordinary.saved.job.request.binding.host_id,
    provider_settings_digest: ordinary.saved.job.request.binding.provider_settings_digest,
    ...changes };
  const queued = createOrdinaryNegativeDisclosureJob({ request,
    clock: () => '2026-09-06T14:00:00.000Z' });
  const running = transitionOrdinaryNegativeDisclosureJob({ job: queued, status: 'RUNNING', claim: {
    claim_token: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', worker_id: 'worker-one',
    host_id: request.host_id, provider_timeout_ms: 1000,
    claimed_at: '2026-09-06T14:00:01.000Z', lease_expires_at: '2026-09-06T14:01:02.000Z'
  }, clock: () => '2026-09-06T14:00:01.000Z' });
  return transitionOrdinaryNegativeDisclosureJob({ job: running, status: 'FAILED',
    outcome: { code: 'ORDINARY_NEGATIVE_DISCLOSURE_BINDING_DRIFT' },
    clock: () => '2026-09-06T14:00:02.000Z' });
}

test('runtime creates one linked retry and leaves the failed predecessor unchanged', async t => {
  const ordinary = await createOrdinarySelectedReviewRuntimeFixture(t);
  const predecessor = await failedJob(ordinary);
  ordinary.saveNegativeJob(predecessor);
  const runtime = ordinary.createRuntime({ ...ordinary.env,
    STORYLINES_NEGATIVE_DISCLOSURE_ENABLED: 'true' });
  const input = { job_id: ordinary.saved.job.ordinary_analysis_job_id,
    retry_of_negative_disclosure_job_id: predecessor.negative_disclosure_job_id };

  const first = await runtime.retryNegativeDisclosure(input, reviewer);
  const second = await runtime.retryNegativeDisclosure(input, reviewer);

  assert.equal(first.state, 'READY');
  assert.deepEqual(second, first);
  assert.equal(first.result.status, 'QUEUED');
  assert.notEqual(first.result.negative_disclosure_job_id, predecessor.negative_disclosure_job_id);
  assert.deepEqual(ordinary.getNegativeJob(predecessor.negative_disclosure_job_id), predecessor);
  const child = ordinary.getNegativeJob(first.result.negative_disclosure_job_id);
  assert.equal(child.request.retry_of_negative_disclosure_job_id,
    predecessor.negative_disclosure_job_id);
});

test('runtime refuses foreign and source-altered failed predecessors without creating a child', async t => {
  const ordinary = await createOrdinarySelectedReviewRuntimeFixture(t);
  const failures = [
    await failedJob(ordinary, { ordinary_analysis_job_id:
      `ordinary-analysis-job:${'f'.repeat(64)}` }),
    await failedJob(ordinary, { source_bundle_id: `local-source-bundle:${'e'.repeat(64)}` })
  ];
  const runtime = ordinary.createRuntime({ ...ordinary.env,
    STORYLINES_NEGATIVE_DISCLOSURE_ENABLED: 'true' });
  for (const predecessor of failures) {
    ordinary.saveNegativeJob(predecessor);
    await assert.rejects(runtime.retryNegativeDisclosure({
      job_id: ordinary.saved.job.ordinary_analysis_job_id,
      retry_of_negative_disclosure_job_id: predecessor.negative_disclosure_job_id
    }, reviewer), /ORDINARY_SELECTED_REVIEW_RUNTIME_NEGATIVE_DISCLOSURE_RETRY_BINDING_MISMATCH/);
    assert.deepEqual(ordinary.getNegativeJob(predecessor.negative_disclosure_job_id), predecessor);
  }
});

test('runtime refuses non-failed predecessors and closed retry input', async t => {
  const ordinary = await createOrdinarySelectedReviewRuntimeFixture(t);
  const failed = await failedJob(ordinary);
  const queued = createOrdinaryNegativeDisclosureJob({ request: failed.request,
    clock: () => '2026-09-06T14:00:00.000Z' });
  ordinary.saveNegativeJob(queued);
  const runtime = ordinary.createRuntime({ ...ordinary.env,
    STORYLINES_NEGATIVE_DISCLOSURE_ENABLED: 'true' });
  await assert.rejects(runtime.retryNegativeDisclosure({
    job_id: ordinary.saved.job.ordinary_analysis_job_id,
    retry_of_negative_disclosure_job_id: queued.negative_disclosure_job_id
  }, reviewer), /ORDINARY_SELECTED_REVIEW_RUNTIME_NEGATIVE_DISCLOSURE_RETRY_PREDECESSOR_INVALID/);
  await assert.rejects(runtime.retryNegativeDisclosure({
    job_id: ordinary.saved.job.ordinary_analysis_job_id,
    retry_of_negative_disclosure_job_id: queued.negative_disclosure_job_id,
    status: 'FAILED'
  }, reviewer), /ORDINARY_SELECTED_REVIEW_RUNTIME_INPUT_INVALID/);
});
