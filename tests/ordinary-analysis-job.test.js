const test = require('node:test');
const assert = require('node:assert/strict');

const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');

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
