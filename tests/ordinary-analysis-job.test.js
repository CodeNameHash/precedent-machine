const test = require('node:test');
const assert = require('node:assert/strict');

const { createOrdinaryAnalysisJob, createOrdinaryAnalysisRetryJob, assertOrdinaryAnalysisJob }
  = require('../lib/storylines/ordinary-analysis-job');
const { contentId } = require('../lib/storylines/phase0-analysis');

const PUBLIC_REQUEST = Object.freeze({
  selection_key: 'metsera-process-development',
  request_nonce: '11111111-1111-4111-8111-111111111111'
});

const CATALOGUE_BINDING = Object.freeze({
  host_id: 'ben-mac-studio',
  source_bundle_id: `local-source-bundle:${'a'.repeat(64)}`,
  extraction_profile_identity: {
    profile_id: 'phase2-process',
    version: '2.1.0',
    contract_version: 'storylines-process-extraction/2.0.0',
    digest: 'b'.repeat(64)
  },
  source_audit_profile_identity: {
    profile_id: 'storylines-candidate-source-audit',
    version: '2.1.0',
    contract_version: 'storylines-candidate-source-audit/2.1.0',
    digest: 'c'.repeat(64)
  },
  runner_version: 'storylines-local-analysis-runner/1.0.0',
  provider_settings_digest: 'd'.repeat(64)
});
const DESIGNATED_BINDING = Object.freeze({ ...CATALOGUE_BINDING,
  assessment_partition: 'DEVELOPMENT' });

test('explicit prompt selection uses only schema 1.4 and retries preserve its exact binding', () => {
  for (const promptVersion of ['1.2.0', '1.3.0']) for (const combined of [false, true]) {
    const binding = { ...DESIGNATED_BINDING, extraction_prompt_version: promptVersion,
      ...(combined ? { combined_source_bundle_id: `combined-local-source-bundle:${'e'.repeat(64)}` } : {}) };
    const parent = structuredClone(createOrdinaryAnalysisJob({
      request: { ...PUBLIC_REQUEST, selection_key: `intake/${'a'.repeat(64)}` },
      catalogue: { resolve: () => binding } }));
    assert.equal(parent.schema, 'storylines-ordinary-analysis-job/1.4.0');
    assert.equal(parent.request.schema, 'storylines-ordinary-analysis-job-request/1.4.0');
    parent.status = 'FAILED'; parent.outcome = { code: 'ORDINARY_ANALYSIS_RUN_FAILED' };
    const retry = createOrdinaryAnalysisRetryJob({ parent,
      ordinary_source_intake_id: `ordinary-source-intake:${'a'.repeat(64)}`,
      request_nonce: '22222222-2222-4222-8222-222222222222' });
    assert.equal(retry.schema, parent.schema);
    assert.deepEqual(retry.request.binding, binding);
    for (const version of ['1.0.0', '1.1.0', '1.2.0', '1.3.0']) {
      const changed = structuredClone(retry);
      changed.schema = `storylines-ordinary-analysis-job/${version}`;
      changed.request.schema = `storylines-ordinary-analysis-job-request/${version}`;
      changed.ordinary_analysis_job_id = contentId('ordinary-analysis-job', changed.request);
      assert.throws(() => assertOrdinaryAnalysisJob(changed), /JOB_INVALID/);
    }
    for (const value of [undefined, null, '1.0.0', '1.4.0']) {
      const changed = structuredClone(retry);
      if (value === undefined) delete changed.request.binding.extraction_prompt_version;
      else changed.request.binding.extraction_prompt_version = value;
      changed.ordinary_analysis_job_id = contentId('ordinary-analysis-job', changed.request);
      assert.throws(() => assertOrdinaryAnalysisJob(changed), /JOB_(?:BINDING_)?INVALID/);
    }
  }
  assert.throws(() => createOrdinaryAnalysisJob({ request: PUBLIC_REQUEST,
    catalogue: { resolve: () => ({ ...CATALOGUE_BINDING, extraction_prompt_version: '1.2.0' }) } }),
  /JOB_BINDING_INVALID/);
  assert.throws(() => createOrdinaryAnalysisJob({ request: { ...PUBLIC_REQUEST,
    extraction_prompt_version: '1.2.0' }, catalogue: { resolve: () => DESIGNATED_BINDING } }),
  /JOB_REQUEST_INVALID/);
});

test('combined source identity changes the queued request without changing legacy jobs', () => {
  const make = combined_source_bundle_id => createOrdinaryAnalysisJob({ request: PUBLIC_REQUEST,
    catalogue: { resolve: () => ({ ...DESIGNATED_BINDING, combined_source_bundle_id }) } });
  const first = make(`combined-local-source-bundle:${'e'.repeat(64)}`);
  const second = make(`combined-local-source-bundle:${'f'.repeat(64)}`);
  assert.equal(first.schema, 'storylines-ordinary-analysis-job/1.3.0');
  assert.equal(first.request.schema, 'storylines-ordinary-analysis-job-request/1.3.0');
  assert.notEqual(first.ordinary_analysis_job_id, second.ordinary_analysis_job_id);
  for (const invalid of [null, '', `local-source-bundle:${'e'.repeat(64)}`]) {
    assert.throws(() => make(invalid), /ORDINARY_ANALYSIS_JOB_BINDING_INVALID/);
  }
  assert.throws(() => createOrdinaryAnalysisJob({ request: PUBLIC_REQUEST,
    catalogue: { resolve: () => ({ ...CATALOGUE_BINDING,
      combined_source_bundle_id: first.request.binding.combined_source_bundle_id }) } }),
  /ORDINARY_ANALYSIS_JOB_BINDING_INVALID/);
});

test('combined retries retain both source bindings and cannot downgrade their schema', () => {
  const intakeId = `ordinary-source-intake:${'a'.repeat(64)}`;
  const binding = { ...DESIGNATED_BINDING,
    combined_source_bundle_id: `combined-local-source-bundle:${'e'.repeat(64)}` };
  const parent = structuredClone(createOrdinaryAnalysisJob({
    request: { ...PUBLIC_REQUEST, selection_key: `intake/${'a'.repeat(64)}` },
    catalogue: { resolve: () => binding } }));
  parent.status = 'FAILED';
  parent.outcome = { code: 'ORDINARY_ANALYSIS_RUN_FAILED' };
  const retried = createOrdinaryAnalysisRetryJob({ parent, ordinary_source_intake_id: intakeId,
    request_nonce: '22222222-2222-4222-8222-222222222222' });
  assert.equal(retried.schema, 'storylines-ordinary-analysis-job/1.3.0');
  assert.deepEqual(retried.request.binding, binding);
  assert.equal(retried.request.public.retry_of_job_id, parent.ordinary_analysis_job_id);
  for (const version of ['1.0.0', '1.1.0', '1.2.0']) {
    const changed = structuredClone(retried);
    changed.schema = `storylines-ordinary-analysis-job/${version}`;
    changed.request.schema = `storylines-ordinary-analysis-job-request/${version}`;
    changed.ordinary_analysis_job_id = contentId('ordinary-analysis-job', changed.request);
    assert.throws(() => assertOrdinaryAnalysisJob(changed), /ORDINARY_ANALYSIS_JOB_INVALID/);
  }
});

test('public selection resolves to one immutable deterministic ordinary analysis job', () => {
  const catalogue = {
    resolve(selectionKey) {
      assert.equal(selectionKey, PUBLIC_REQUEST.selection_key);
      return structuredClone(CATALOGUE_BINDING);
    }
  };
  const first = createOrdinaryAnalysisJob({ request: PUBLIC_REQUEST, catalogue,
    clock: () => '2026-09-07T12:00:00.000Z' });
  const second = createOrdinaryAnalysisJob({ request: PUBLIC_REQUEST, catalogue,
    clock: () => '2026-09-07T12:01:00.000Z' });

  assert.equal(first.ordinary_analysis_job_id, second.ordinary_analysis_job_id);
  assert.equal(first.status, 'QUEUED');
  assert.equal(first.version, 0);
  assert.deepEqual(first.request.public, PUBLIC_REQUEST);
  assert.deepEqual(first.request.binding, CATALOGUE_BINDING);
  assert.equal(Object.isFrozen(first), true);
  assert.match(first.ordinary_analysis_job_id, /^ordinary-analysis-job:[a-f0-9]{64}$/);
  assert.equal(first.ordinary_analysis_job_id,
    'ordinary-analysis-job:64a6920a4b80b2791a4521c79a332e433d37054a0e2c616e4672e51575ad0b80');
});

test('server designation is content-bound in a new request version', () => {
  const job = createOrdinaryAnalysisJob({ request: PUBLIC_REQUEST,
    catalogue: { resolve: () => structuredClone(DESIGNATED_BINDING) },
    clock: () => '2026-09-07T12:00:00.000Z' });
  assert.equal(job.schema, 'storylines-ordinary-analysis-job/1.1.0');
  assert.equal(job.request.schema, 'storylines-ordinary-analysis-job-request/1.1.0');
  assert.equal(job.request.binding.assessment_partition, 'DEVELOPMENT');
  assert.equal(job.ordinary_analysis_job_id,
    'ordinary-analysis-job:424961411889e86de8beb53519489f2468c474e135524b701ede1854d8f76a12');
  for (const assessment_partition of [null, 'UNKNOWN', 'CALIBRATION']) {
    assert.throws(() => createOrdinaryAnalysisJob({ request: PUBLIC_REQUEST,
      catalogue: { resolve: () => ({ ...CATALOGUE_BINDING, assessment_partition }) } }),
    /ORDINARY_ANALYSIS_JOB_BINDING_INVALID/);
  }
});

test('job request and trusted catalogue binding are exact and fail closed', () => {
  const catalogue = { resolve: () => structuredClone(CATALOGUE_BINDING) };
  for (const request of [
    { ...PUBLIC_REQUEST, directory: '/tmp/source' },
    { ...PUBLIC_REQUEST, model: 'gpt' },
    { ...PUBLIC_REQUEST, request_nonce: 'not-a-uuid' },
    { selection_key: PUBLIC_REQUEST.selection_key }
  ]) {
    assert.throws(() => createOrdinaryAnalysisJob({ request, catalogue }),
      /ORDINARY_ANALYSIS_JOB_REQUEST_INVALID/);
  }
  for (const binding of [
    { ...CATALOGUE_BINDING, directory: '/tmp/source' },
    { ...CATALOGUE_BINDING, provider_settings_digest: 'wrong' },
    { ...CATALOGUE_BINDING, extraction_profile_identity: {
      ...CATALOGUE_BINDING.extraction_profile_identity, digest: 'wrong' } }
  ]) {
    assert.throws(() => createOrdinaryAnalysisJob({ request: PUBLIC_REQUEST,
      catalogue: { resolve: () => binding } }), /ORDINARY_ANALYSIS_JOB_BINDING_INVALID/);
  }
  assert.throws(() => createOrdinaryAnalysisJob({ request: PUBLIC_REQUEST,
    catalogue: { resolve: () => null } }), /ORDINARY_ANALYSIS_SELECTION_UNKNOWN/);
});
