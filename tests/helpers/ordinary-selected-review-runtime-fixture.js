'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { createMemoryPhase1BStore } = require('../../lib/storylines/phase1b-store');
const { createFilePhase1AStore } = require('../../lib/storylines/phase1a-store');
const { DISCLOSURE_PROCESS_PROFILE } = require('../../lib/storylines/phase2-disclosure-profile');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../../lib/storylines/phase1c-candidate-source-audit');
const { prepareOrdinaryAnalysisResultPackage }
  = require('../../lib/server/ordinary-analysis-result-package');
const { DESIGNATIONS_ENV, createOrdinarySelectedReviewRuntime }
  = require('../../lib/server/ordinary-selected-review-runtime');
const { createOrdinaryAnalysisResultFixture }
  = require('./ordinary-analysis-result-fixture');

async function createOrdinarySelectedReviewRuntimeFixture(t, { designations = true } = {}) {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const packageDirectory = path.join(saved.root, 'selected-review-runtime-package');
  const receipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory: packageDirectory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  const snapshot = createFilePhase1AStore({ directory: path.join(packageDirectory, 'analysis'),
    readOnly: true }).getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const memory = createMemoryPhase1BStore();
  let currentJob = structuredClone(saved.job);
  let releases = 0;
  let opens = 0;
  let openedSourceBundleId = saved.job.request.binding.source_bundle_id;
  let openedReceipt = receipt;
  let openedDirectory = packageDirectory;

  function jobQuery() {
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
  }

  function reviewQuery() {
    let selectedId;
    let expectedVersion;
    let update;
    return { select() { return this; },
      update(value) { update = structuredClone(value); return this; },
      eq(field, value) {
        if (field === 'analysis_snapshot_id') selectedId = value;
        if (field === 'version') expectedVersion = value;
        return this;
      },
      async maybeSingle() {
        if (update) {
          const current = await memory.readVersioned(selectedId);
          if (!current || current.version !== expectedVersion) return { data: null, error: null };
          const version = await memory.compareAndSwap(selectedId, expectedVersion, update.state);
          return { data: { version }, error: null };
        }
        const current = await memory.readVersioned(selectedId);
        return { data: current && { version: current.version, state: current.state }, error: null };
      } };
  }

  const client = {
    from(table) {
      if (table === 'storyline_analysis_jobs') return jobQuery();
      if (table === 'storyline_review_workspaces') return reviewQuery();
      throw new Error(`unexpected table ${table}`);
    },
    async rpc(name, params) {
      assert.equal(name, 'storyline_append_selected_review_batch');
      const result = await memory.appendSelectedReviewBatch({
        snapshot: params.p_initial_state.analysis_snapshot, batch: params.p_batch
      });
      return { data: result, error: null };
    },
    storage: { async getBucket() { throw new Error('delivery seam must not read storage'); },
      from() { return { async download() {}, async upload() {} }; } }
  };
  const env = {
    VERCEL_ENV: 'preview', STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
    STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
    STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'test-only-preview-service-key',
    STORYLINES_ANALYSIS_RESULT_CACHE_DIR: saved.root,
    ...(designations ? { [DESIGNATIONS_ENV]: JSON.stringify([{
      job_id: saved.job.ordinary_analysis_job_id, assessment_partition: 'DEVELOPMENT'
    }]) } : {})
  };
  function createRuntime(runtimeEnv = env) {
    return createOrdinarySelectedReviewRuntime({ env: runtimeEnv,
      clock: () => '2026-09-06T15:00:00.000Z', clientFactory() { return client; }, deliveryFactory() {
      return { async open({ job }) {
        opens++;
        return { receipt: openedReceipt, directory: openedDirectory,
          analysis_run_id: job.outcome.analysis_run_id,
          analysis_snapshot_id: job.outcome.analysis_snapshot_id,
          candidate_source_audit_id: job.outcome.candidate_source_audit_id,
          source_bundle_id: openedSourceBundleId, release() { releases++; } };
      } };
      } });
  }
  const runtime = createRuntime();
  return { saved, snapshot, receipt, runtime, memory, env,
    createRuntime,
    get releases() { return releases; }, get opens() { return opens; },
    set currentJob(value) { currentJob = value; },
    set openedSourceBundleId(value) { openedSourceBundleId = value; },
    set openedReceipt(value) { openedReceipt = value; },
    set openedDirectory(value) { openedDirectory = value; } };
}

module.exports = { createOrdinarySelectedReviewRuntimeFixture };
