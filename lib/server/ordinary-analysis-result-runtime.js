'use strict';

const path = require('node:path');
const { createClient } = require('@supabase/supabase-js');
const { attachOrdinaryAutomationAssessment }
  = require('../storylines/ordinary-draft-diagnostics');
const { assessOrdinaryAutomation }
  = require('../storylines/ordinary-automation-assessment');
const { createFilePhase1AStore } = require('../storylines/phase1a-store');
const { createOrdinaryAnalysisResultDelivery }
  = require('./ordinary-analysis-result-delivery');
const { createOrdinaryAnalysisVerifiedPackageAccess,
  resolveOrdinaryAnalysisResultCacheDirectory: resolveVerifiedPackageCacheDirectory }
  = require('./ordinary-analysis-verified-package');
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

function rethrowVerifiedPackageError(error) {
  const code = error.message?.match(/^ORDINARY_ANALYSIS_VERIFIED_PACKAGE_(.+)$/)?.[1];
  throw code ? fail(code) : error;
}

function resolveOrdinaryAnalysisResultCacheDirectory(env = process.env) {
  try { return resolveVerifiedPackageCacheDirectory(env); }
  catch (error) { rethrowVerifiedPackageError(error); }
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
  let access;
  try { access = createOrdinaryAnalysisVerifiedPackageAccess({ env, clientFactory, deliveryFactory }); }
  catch (error) { rethrowVerifiedPackageError(error); }

  return Object.freeze({
    async read(input) {
      const selected = assertInput(input);
      let selectedPackage;
      try { selectedPackage = await access.open({ job_id: selected.job_id }); }
      catch (error) { rethrowVerifiedPackageError(error); }
      if (selectedPackage.state !== 'READY') return selectedPackage;
      const { job, profiles, opened } = selectedPackage;
      try {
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
            const assessed = assessOrdinaryAutomation({ job, snapshot, audit: loaded.audit,
              draft: result });
            const diagnostics = attachOrdinaryAutomationAssessment(assessed.diagnostics,
              assessed.automation);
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
