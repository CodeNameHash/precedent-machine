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
const { createOrdinarySelectedReviewRuntime }
  = require('../../lib/server/ordinary-selected-review-runtime');
const { createOrdinaryAnalysisResultFixture }
  = require('./ordinary-analysis-result-fixture');

async function createOrdinarySelectedReviewRuntimeFixture(t,
  { assessmentPartition = 'DEVELOPMENT', extractionPromptVersion,
    extractionProfile=DISCLOSURE_PROCESS_PROFILE,sourceAuditProfile=PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    roleSourceSelection=false,roleSourceSelectionVersion,sourceText,sourceAuditFindingFactory,
    candidateProofProcessing, extractionCandidateFactory } = {}) {
  const saved = await createOrdinaryAnalysisResultFixture(t, { assessmentPartition,
    extractionProfile,sourceAuditProfile,roleSourceSelection,roleSourceSelectionVersion,sourceText,sourceAuditFindingFactory,
    candidateProofProcessing, extractionCandidateFactory,
    ...(extractionPromptVersion === undefined ? {} : { extractionPromptVersion }) });
  const packageDirectory = path.join(saved.root, 'selected-review-runtime-package');
  const receipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory: packageDirectory,
    extractionProfile,
    sourceAuditProfile });
  const snapshot = createFilePhase1AStore({ directory: path.join(packageDirectory, 'analysis'),
    readOnly: true }).getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const memory = createMemoryPhase1BStore();
  let currentJob = structuredClone(saved.job);
  let releases = 0;
  let opens = 0;
  let openedSourceBundleId = saved.job.request.binding.source_bundle_id;
  let openedReceipt = receipt;
  let openedDirectory = packageDirectory;
  const negativeJobs = new Map();
  const narrativeJobs = new Map();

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
    let selectedWorkspaceKey;
    let expectedVersion;
    let update;
    return { select() { return this; },
      async upsert(row) {
        const current = await memory.readVersioned(row.analysis_snapshot_id);
        if (!current) await memory.ensureWorkspace(row.state.analysis_snapshot, row.workspace_key);
        return { error: null };
      },
      update(value) { update = structuredClone(value); return this; },
      eq(field, value) {
        if (field === 'analysis_snapshot_id') selectedId = value;
        if (field === 'workspace_key') selectedWorkspaceKey = value;
        if (field === 'version') expectedVersion = value;
        return this;
      },
      async maybeSingle() {
        if (selectedWorkspaceKey) {
          const current = await memory.readByWorkspaceKey(selectedWorkspaceKey);
          return { data: current && { analysis_snapshot_id: current.analysis_snapshot_id,
            version: current.version, state: current.state }, error: null };
        }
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

  function negativeQuery() {
    let selectedJobId = null;
    let selectedOrdinaryId = null;
    let selectedLimit = 10;
    return { select() { return this; },
      eq(field, value) {
        if (field === 'negative_disclosure_job_id') selectedJobId = value;
        if (field === 'ordinary_analysis_job_id') selectedOrdinaryId = value;
        return this;
      },
      order() { return this; },
      limit(value) { selectedLimit = value; return this; },
      async maybeSingle() {
        const job = negativeJobs.get(selectedJobId);
        return { data: job ? { state: structuredClone(job) } : null, error: null };
      },
      then(resolve, reject) {
        const rows = [...negativeJobs.values()]
          .filter(job => job.request.ordinary_analysis_job_id === selectedOrdinaryId)
          .sort((left, right) => right.updated_at.localeCompare(left.updated_at))
          .slice(0, selectedLimit).map(job => ({ schema: job.schema,
            negative_disclosure_job_id: job.negative_disclosure_job_id,
            ordinary_analysis_job_id: job.request.ordinary_analysis_job_id,
            analysis_snapshot_id: job.request.analysis_snapshot_id,
            host_id: job.request.host_id, status: job.status, version: job.version,
            created_at: job.created_at, updated_at: job.updated_at }));
        return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
      } };
  }

  function narrativeQuery() {
    let selectedJobId = null;
    let selectedOrdinaryId = null;
    let selectedReleaseId = null;
    let selectedLimit = 10;
    return { select() { return this; }, eq(field, value) {
      if (field === 'narrative_generation_job_id') selectedJobId = value;
      if (field === 'ordinary_analysis_job_id') selectedOrdinaryId = value;
      if (field === 'state->request->>storyline_release_id') selectedReleaseId = value;
      return this;
    }, order() { return this; }, limit(value) { selectedLimit = value; return this; },
    async maybeSingle() { const job = selectedJobId ? narrativeJobs.get(selectedJobId)
      : [...narrativeJobs.values()].filter(row => row.request.ordinary_analysis_job_id
        === selectedOrdinaryId && row.request.storyline_release_id === selectedReleaseId)
        .sort((left, right) => right.updated_at.localeCompare(left.updated_at))[0];
      return { data: job ? { state: structuredClone(job) } : null, error: null }; },
    then(resolve, reject) { return Promise.resolve({ data: [...narrativeJobs.values()]
      .filter(job => job.request.ordinary_analysis_job_id === selectedOrdinaryId)
      .sort((left, right) => right.updated_at.localeCompare(left.updated_at))
      .slice(0, selectedLimit).map(state => ({ state: structuredClone(state) })), error: null })
      .then(resolve, reject); } };
  }

  const client = {
    from(table) {
      if (table === 'storyline_analysis_jobs') return jobQuery();
      if (table === 'storyline_review_workspaces') return reviewQuery();
      if (table === 'storyline_negative_disclosure_jobs') return negativeQuery();
      if (table === 'storyline_narrative_generation_jobs') return narrativeQuery();
      throw new Error(`unexpected table ${table}`);
    },
    async rpc(name, params) {
      if (name === 'storyline_list_claimable_narrative_generation_jobs') {
        return { data: [...narrativeJobs.values()].filter(job => job.request.host_id
          === params.p_host_id && ['QUEUED', 'RUNNING'].includes(job.status))
          .slice(0, params.p_limit).map(job => structuredClone(job)), error: null };
      }
      if (name === 'storyline_save_negative_disclosure_job') {
        const current = negativeJobs.get(params.p_job_id);
        if (params.p_expected_version === null) {
          if (current) return { data: structuredClone(current), error: null };
        } else if (!current || current.version !== params.p_expected_version) {
          return { data: null, error: null };
        }
        negativeJobs.set(params.p_job_id, structuredClone(params.p_next_state));
        return { data: structuredClone(params.p_next_state), error: null };
      }
      if (name === 'storyline_save_narrative_generation_job') {
        const current = narrativeJobs.get(params.p_job_id);
        if (params.p_expected_version === null) {
          if (current) return { data: structuredClone(current), error: null };
        } else if (!current || current.version !== params.p_expected_version) {
          return { data: null, error: null };
        }
        narrativeJobs.set(params.p_job_id, structuredClone(params.p_next_state));
        return { data: structuredClone(params.p_next_state), error: null };
      }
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
    STORYLINES_ANALYSIS_RESULT_CACHE_DIR: saved.root
  };
  function createRuntime(runtimeEnv = env, runtimeOptions = {}) {
    return createOrdinarySelectedReviewRuntime({ env: runtimeEnv, ...runtimeOptions,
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
  return { saved, snapshot, receipt, runtime, memory, env, client,
    createRuntime,
    get releases() { return releases; }, get opens() { return opens; },
    set currentJob(value) { currentJob = value; },
    set openedSourceBundleId(value) { openedSourceBundleId = value; },
    set openedReceipt(value) { openedReceipt = value; },
    set openedDirectory(value) { openedDirectory = value; },
    saveNegativeJob(value) { negativeJobs.set(value.negative_disclosure_job_id,
      structuredClone(value)); },
    getNegativeJob(id) { return structuredClone(negativeJobs.get(id) || null); },
    saveNarrativeJob(value) { narrativeJobs.set(value.narrative_generation_job_id,
      structuredClone(value)); },
    getNarrativeJob(id) { return structuredClone(narrativeJobs.get(id) || null); } };
}

module.exports = { createOrdinarySelectedReviewRuntimeFixture };
