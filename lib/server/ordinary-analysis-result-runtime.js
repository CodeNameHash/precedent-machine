'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { createClient } = require('@supabase/supabase-js');
const { assertOrdinaryAnalysisJob } = require('../storylines/ordinary-analysis-job');
const { projectOrdinaryDraftDiagnostics }
  = require('../storylines/ordinary-draft-diagnostics');
const { ordinaryAnalysisProfileIdentity } = require('../storylines/ordinary-analysis-worker');
const { createFilePhase1AStore } = require('../storylines/phase1a-store');
const { DISCLOSURE_PROCESS_PROFILE } = require('../storylines/phase2-disclosure-profile');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../storylines/phase1c-candidate-source-audit');
const { createSupabaseOrdinaryAnalysisJobStore, loadOrdinaryAnalysisJobStoreConfig }
  = require('./ordinary-analysis-job-store');
const { createSupabaseOrdinaryAnalysisResultStorage }
  = require('./ordinary-analysis-result-storage');
const { createOrdinaryAnalysisResultDelivery }
  = require('./ordinary-analysis-result-delivery');
const { readSavedCandidateSourceAudit } = require('./phase1c-saved-source-audit');
const { createSavedStorylineReadScopeReader } = require('./storyline-read-scope');

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;

function fail(code) { return new Error(`ORDINARY_ANALYSIS_RESULT_RUNTIME_${code}`); }
function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function resolveProfiles(job) {
  const extractionProfile = DISCLOSURE_PROCESS_PROFILE;
  const sourceAuditProfile = PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE;
  if (!isDeepStrictEqual(job.request.binding.extraction_profile_identity,
    ordinaryAnalysisProfileIdentity(extractionProfile))
    || !isDeepStrictEqual(job.request.binding.source_audit_profile_identity,
      ordinaryAnalysisProfileIdentity(sourceAuditProfile))) {
    throw fail('PROFILE_UNSUPPORTED');
  }
  return { extractionProfile, sourceAuditProfile };
}

function assertInput(input) {
  const keys = input?.evidence_span_id === undefined
    ? ['job_id'] : ['job_id', 'evidence_span_id'];
  if (!exactKeys(input, keys) || typeof input.job_id !== 'string' || !JOB_ID.test(input.job_id)
    || (input.evidence_span_id !== undefined
      && (typeof input.evidence_span_id !== 'string' || !EVIDENCE_ID.test(input.evidence_span_id)))) {
    throw fail('INPUT_INVALID');
  }
  return clone(input);
}

function resolveOrdinaryAnalysisResultCacheDirectory(env = process.env) {
  const configured = env.STORYLINES_ANALYSIS_RESULT_CACHE_DIR;
  const directory = configured || path.join(fs.realpathSync(os.tmpdir()),
    'storylines-analysis-result-cache');
  if (typeof directory !== 'string' || !path.isAbsolute(directory)
    || path.resolve(directory) !== directory) throw fail('CACHE_DIRECTORY_INVALID');
  if (!configured) {
    try { fs.mkdirSync(directory, { mode: 0o700 }); }
    catch (error) { if (error.code !== 'EEXIST') throw fail('CACHE_DIRECTORY_INVALID'); }
  }
  let metadata;
  try { metadata = fs.lstatSync(directory); } catch { throw fail('CACHE_DIRECTORY_INVALID'); }
  if (!metadata.isDirectory() || metadata.isSymbolicLink()
    || fs.realpathSync(directory) !== directory || (metadata.mode & 0o777) !== 0o700) {
    throw fail('CACHE_DIRECTORY_INVALID');
  }
  return directory;
}

function createOrdinaryAnalysisResultRuntime(options = {}) {
  if (typeof window !== 'undefined') throw fail('SERVER_ONLY');
  if (!options || typeof options !== 'object' || Array.isArray(options)
    || ['client', 'jobStore', 'storage', 'delivery'].some(key => Object.hasOwn(options, key))) {
    throw fail('CONFIG_INVALID');
  }
  const { env = process.env, clientFactory = createClient,
    deliveryFactory = createOrdinaryAnalysisResultDelivery } = options;
  if (typeof clientFactory !== 'function' || typeof deliveryFactory !== 'function') {
    throw fail('CONFIG_INVALID');
  }
  const config = loadOrdinaryAnalysisJobStoreConfig(env);
  const clientOptions = {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  };
  const database = clientFactory(config.url, config.serviceKey, clientOptions);
  const jobStore = createSupabaseOrdinaryAnalysisJobStore({ client: database });
  const storage = createSupabaseOrdinaryAnalysisResultStorage({ env, clientFactory });
  const delivery = deliveryFactory({ storage,
    cacheDirectory: resolveOrdinaryAnalysisResultCacheDirectory(env) });
  if (!delivery || typeof delivery.open !== 'function') throw fail('DELIVERY_INVALID');

  return Object.freeze({
    async read(input) {
      const selected = assertInput(input);
      const job = await jobStore.readJob(selected.job_id);
      if (job === null) return { state: 'NOT_FOUND' };
      try { assertOrdinaryAnalysisJob(job); } catch { throw fail('JOB_INVALID'); }
      if (job.ordinary_analysis_job_id !== selected.job_id) throw fail('JOB_INVALID');
      if (job.status !== 'READY') {
        return { state: 'PENDING', ordinary_analysis_job_id: selected.job_id,
          analysis_status: job.status, reason: 'ANALYSIS_NOT_READY' };
      }
      const profiles = resolveProfiles(job);
      const opened = await delivery.open({ job, ...profiles });
      if (opened === null) {
        return { state: 'PENDING', ordinary_analysis_job_id: selected.job_id,
          analysis_status: job.status, reason: 'RESULT_NOT_DELIVERED' };
      }
      if (!opened || typeof opened.release !== 'function') {
        throw fail('DELIVERY_INVALID');
      }
      try {
        if (typeof opened.directory !== 'string'
          || opened.analysis_run_id !== job.outcome.analysis_run_id
          || opened.analysis_snapshot_id !== job.outcome.analysis_snapshot_id
          || opened.candidate_source_audit_id !== job.outcome.candidate_source_audit_id) {
          throw fail('DELIVERY_INVALID');
        }
        const reader = createSavedStorylineReadScopeReader({ directory: opened.directory,
          reviewStore: { readByStorylineReleaseId: async () => null } });
        const scope = { analysis_run_id: job.outcome.analysis_run_id };
        const result = selected.evidence_span_id
          ? await reader.readEvidence(scope, selected.evidence_span_id)
          : await reader.read(scope);
        let projected = result;
        if (selected.evidence_span_id === undefined) {
          try {
            const store = createFilePhase1AStore({
              directory: path.join(opened.directory, 'analysis'), readOnly: true
            });
            const snapshot = store.getSnapshot(job.outcome.analysis_snapshot_id);
            if (!snapshot || snapshot.analysis_snapshot_id !== job.outcome.analysis_snapshot_id
              || snapshot.analysis_run_id !== job.outcome.analysis_run_id) {
              throw fail('DIAGNOSTICS_INVALID');
            }
            const loaded = readSavedCandidateSourceAudit({ snapshot, directory: opened.directory,
              sourceAuditProfile: profiles.sourceAuditProfile });
            if (loaded.status !== 'ready' || !loaded.audit
              || loaded.candidate_source_audit_id !== job.outcome.candidate_source_audit_id
              || loaded.audit.candidate_source_audit_id !== job.outcome.candidate_source_audit_id) {
              throw fail('DIAGNOSTICS_INVALID');
            }
            const diagnostics = projectOrdinaryDraftDiagnostics({ snapshot,
              audit: loaded.audit, draft: result });
            if (diagnostics.analysis_snapshot_id !== job.outcome.analysis_snapshot_id
              || diagnostics.candidate_source_audit_id !== job.outcome.candidate_source_audit_id) {
              throw fail('DIAGNOSTICS_INVALID');
            }
            projected = { ...clone(result), diagnostics: clone(diagnostics) };
          } catch {
            throw fail('DIAGNOSTICS_INVALID');
          }
        }
        return { state: 'READY', ordinary_analysis_job_id: selected.job_id,
          analysis_run_id: job.outcome.analysis_run_id,
          analysis_snapshot_id: job.outcome.analysis_snapshot_id, result: clone(projected) };
      } finally {
        opened.release();
      }
    }
  });
}

module.exports = { createOrdinaryAnalysisResultRuntime,
  resolveOrdinaryAnalysisResultCacheDirectory };
