'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinaryNarrativeGenerationJob, transitionOrdinaryNarrativeGenerationJob,
  assertOrdinaryNarrativeGenerationJob }
  = require('../lib/storylines/ordinary-narrative-generation-job');

const id = (prefix, digit) => `${prefix}:${digit.repeat(64)}`;
const request = Object.freeze({
  ordinary_analysis_job_id: id('ordinary-analysis-job', '1'),
  analysis_snapshot_id: id('analysis-snapshot', '2'),
  source_bundle_id: id('local-source-bundle', '3'),
  ordinary_result_receipt_id: id('ordinary-analysis-result-package-receipt', '4'),
  storyline_release_id: id('storyline-release', '5'),
  reviewed_snapshot_id: id('reviewed-snapshot', '6'),
  narrative_input_id: id('narrative-input', '7'),
  expected_narrative_head_id: null,
  operation_id: '11111111-1111-4111-8111-111111111111',
  host_id: 'local', provider_settings_digest: '8'.repeat(64)
});

test('narrative child job is deterministic and closes one owned call', () => {
  const clock = () => '2026-09-13T12:00:00.000Z';
  const queued = createOrdinaryNarrativeGenerationJob({ request, clock });
  assert.deepEqual(createOrdinaryNarrativeGenerationJob({ request, clock }), queued);
  assert.equal(createOrdinaryNarrativeGenerationJob({ request,
    clock: () => '2026-09-13T12:00:01.000Z' }).narrative_generation_job_id,
  queued.narrative_generation_job_id);
  const claim = { claim_token: '22222222-2222-4222-8222-222222222222', worker_id: 'worker',
    host_id: 'local', provider_timeout_ms: 600000, claimed_at: clock(),
    lease_expires_at: '2026-09-13T12:11:00.000Z' };
  const running = transitionOrdinaryNarrativeGenerationJob({ job: queued, status: 'RUNNING',
    claim, clock });
  const ready = transitionOrdinaryNarrativeGenerationJob({ job: running, status: 'READY',
    outcome: { narrative_revision_id: id('narrative-revision', '9'),
      narrative_model_run_id: id('narrative-model-run', 'a'),
      narrative_input_id: request.narrative_input_id }, clock });
  assert.equal(assertOrdinaryNarrativeGenerationJob(ready), ready);
  assert.equal(ready.version, 2);
});

test('narrative job refuses drift and cannot reopen a terminal job', () => {
  const clock = () => '2026-09-13T12:00:00.000Z';
  const queued = createOrdinaryNarrativeGenerationJob({ request, clock });
  for (const changed of [
    { ...request, expected_narrative_head_id: 'wrong' },
    { ...request, operation_id: 'not-a-uuid' },
    { ...request, extra: true }
  ]) assert.throws(() => createOrdinaryNarrativeGenerationJob({ request: changed, clock }));
  assert.throws(() => createOrdinaryNarrativeGenerationJob({ request,
    clock: () => '2026-99-99T12:00:00.000Z' }),
  /ORDINARY_NARRATIVE_GENERATION_JOB_TIME_INVALID/);
  assert.throws(() => transitionOrdinaryNarrativeGenerationJob({ job: queued,
    status: 'READY', outcome: {}, clock }));
});
