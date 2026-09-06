'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOrdinaryAnalysisResultFixture } = require('./helpers/ordinary-analysis-result-fixture');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { prepareOrdinaryAnalysisResultPackage }
  = require('../lib/server/ordinary-analysis-result-package');
const { createOrdinaryAnalysisResultRuntime }
  = require('../lib/server/ordinary-analysis-result-runtime');

const preview = {
  VERCEL_ENV: 'preview',
  STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
  STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
  STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'test-only-preview-service-key'
};

async function setup(t) {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const packageDirectory = path.join(saved.root, 'package');
  const cacheDirectory = path.join(saved.root, 'cache');
  fs.mkdirSync(cacheDirectory, { mode: 0o700 });
  const receipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory: packageDirectory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  let currentJob = structuredClone(saved.job);
  let releases = 0;
  let deliveryOpens = 0;
  let delivered = true;
  let openedAnalysisRunId = saved.job.outcome.analysis_run_id;
  const client = {
    async rpc() { throw new Error('read-only runtime must not call RPC'); },
    from(name) {
      assert.equal(name, 'storyline_analysis_jobs');
      let selectedId;
      return { select() { return this; },
        eq(field, value) { assert.equal(field, 'ordinary_analysis_job_id'); selectedId = value; return this; },
        async maybeSingle() {
          if (!currentJob || selectedId !== currentJob.ordinary_analysis_job_id) {
            return { data: null, error: null };
          }
          const { schema, ...row } = structuredClone(currentJob);
          return { data: { schema_version: schema, ...row }, error: null };
        } };
    },
    storage: { async getBucket() { throw new Error('delivery test seam must not use storage'); },
      from() { return { async download() {}, async upload() {} }; } }
  };
  const env = { ...preview, STORYLINES_ANALYSIS_RESULT_CACHE_DIR: cacheDirectory };
  const clientCalls = [];
  const runtime = createOrdinaryAnalysisResultRuntime({ env,
    clientFactory(url, key, options) {
      clientCalls.push({ url, key, options: structuredClone(options) });
      assert.equal(url, preview.STORYLINES_ANALYSIS_JOB_SUPABASE_URL);
      assert.equal(key, preview.STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY);
      assert.deepEqual(options,
        { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
      return client;
    },
    deliveryFactory({ storage, cacheDirectory: selectedCache }) {
      assert.equal(typeof storage.read, 'function');
      assert.equal(typeof storage.put, 'function');
      assert.equal(selectedCache, cacheDirectory);
      return { async open(input) {
        deliveryOpens++;
        assert.equal(input.job.ordinary_analysis_job_id, saved.job.ordinary_analysis_job_id);
        assert.deepEqual(input.extractionProfile, DISCLOSURE_PROCESS_PROFILE);
        assert.deepEqual(input.sourceAuditProfile, PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE);
        if (!delivered) return null;
        return { receipt, directory: packageDirectory,
          analysis_run_id: openedAnalysisRunId,
          analysis_snapshot_id: saved.job.outcome.analysis_snapshot_id,
          candidate_source_audit_id: saved.job.outcome.candidate_source_audit_id,
          source_bundle_id: saved.job.request.binding.source_bundle_id,
          release() { releases++; } };
      } };
    } });
  return { saved, runtime, clientCalls, get currentJob() { return currentJob; },
    set currentJob(value) { currentJob = value; },
    get releases() { return releases; }, get deliveryOpens() { return deliveryOpens; },
    set delivered(value) { delivered = value; },
    set openedAnalysisRunId(value) { openedAnalysisRunId = value; } };
}

test('READY job resolves fixed profiles and returns only its verified draft projection', async t => {
  const f = await setup(t);
  const result = await f.runtime.read({ job_id: f.saved.job.ordinary_analysis_job_id });
  assert.equal(result.state, 'READY');
  assert.equal(result.ordinary_analysis_job_id, f.saved.job.ordinary_analysis_job_id);
  assert.equal(result.analysis_run_id, f.saved.job.outcome.analysis_run_id);
  assert.equal(result.analysis_snapshot_id, f.saved.job.outcome.analysis_snapshot_id);
  assert.equal(result.result.read_scope.analysis_run_id, f.saved.job.outcome.analysis_run_id);
  assert.equal(result.result.proposals.length > 0, true);
  assert.equal(f.releases, 1);
  assert.equal(f.deliveryOpens, 1);
  assert.equal(f.clientCalls.length, 2);
  const serialised = JSON.stringify(result);
  for (const privateName of ['receipt_id', 'request_binding', 'source_bundle_id',
    'test-only-preview-service-key', f.saved.root, 'model_runs']) {
    assert.equal(serialised.includes(privateName), false, privateName);
  }
});

test('exact evidence read stays inside the job draft and releases on success or refusal', async t => {
  const f = await setup(t);
  const draft = await f.runtime.read({ job_id: f.saved.job.ordinary_analysis_job_id });
  const evidenceId = draft.result.evidence_span_ids[0];
  const evidence = await f.runtime.read({ job_id: f.saved.job.ordinary_analysis_job_id,
    evidence_span_id: evidenceId });
  assert.equal(evidence.state, 'READY');
  assert.equal(evidence.result.evidence_span_id, evidenceId);
  assert.equal(evidence.result.read_scope.analysis_run_id, f.saved.job.outcome.analysis_run_id);
  await assert.rejects(f.runtime.read({ job_id: f.saved.job.ordinary_analysis_job_id,
    evidence_span_id: `evidence-span:${'f'.repeat(64)}` }), /READ_SCOPE_EVIDENCE_NOT_ALLOWED/);
  assert.equal(f.releases, 3);
});

test('missing, unfinished and undelivered jobs return explicit non-ready states without source reads', async t => {
  const f = await setup(t);
  const missing = await f.runtime.read({ job_id: `ordinary-analysis-job:${'f'.repeat(64)}` });
  assert.deepEqual(missing, { state: 'NOT_FOUND' });
  f.currentJob = { ...f.saved.job, status: 'PAUSED', version: 4,
    outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE', completed_source_units: 1,
      total_source_units: f.saved.job.outcome.total_source_units } };
  assert.deepEqual(await f.runtime.read({ job_id: f.saved.job.ordinary_analysis_job_id }), {
    state: 'PENDING', ordinary_analysis_job_id: f.saved.job.ordinary_analysis_job_id,
    analysis_status: 'PAUSED', reason: 'ANALYSIS_NOT_READY' });
  assert.equal(f.deliveryOpens, 0);
  f.currentJob = structuredClone(f.saved.job);
  f.delivered = false;
  assert.deepEqual(await f.runtime.read({ job_id: f.saved.job.ordinary_analysis_job_id }), {
    state: 'PENDING', ordinary_analysis_job_id: f.saved.job.ordinary_analysis_job_id,
    analysis_status: 'READY', reason: 'RESULT_NOT_DELIVERED' });
  assert.equal(f.releases, 0);
});

test('wrong saved profile binding fails before delivery and arbitrary clients are not accepted', async t => {
  const f = await setup(t);
  f.currentJob = structuredClone(f.saved.job);
  f.currentJob.request.binding.extraction_profile_identity.digest = 'f'.repeat(64);
  f.currentJob.ordinary_analysis_job_id = contentId('ordinary-analysis-job', f.currentJob.request);
  await assert.rejects(f.runtime.read({ job_id: f.currentJob.ordinary_analysis_job_id }),
    /RESULT_RUNTIME_PROFILE_UNSUPPORTED/);
  assert.equal(f.deliveryOpens, 0);
  assert.throws(() => createOrdinaryAnalysisResultRuntime({ env: {
    ...preview, STORYLINES_ANALYSIS_RESULT_CACHE_DIR: f.saved.root }, client: {} }),
  /RESULT_RUNTIME_CONFIG_INVALID/);
  assert.throws(() => createOrdinaryAnalysisResultRuntime({ env: {
    ...preview, VERCEL_ENV: 'production', STORYLINES_ANALYSIS_RESULT_CACHE_DIR: f.saved.root } }),
  /PRODUCTION_FORBIDDEN/);
});

test('a delivered package with a wrong identity is still released', async t => {
  const f = await setup(t);
  f.openedAnalysisRunId = `analysis-run:${'f'.repeat(64)}`;
  await assert.rejects(f.runtime.read({ job_id: f.saved.job.ordinary_analysis_job_id }),
    /RESULT_RUNTIME_DELIVERY_INVALID/);
  assert.equal(f.releases, 1);
});
