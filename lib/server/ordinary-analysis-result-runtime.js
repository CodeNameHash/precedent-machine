'use strict';

const path = require('node:path');
const { createClient } = require('@supabase/supabase-js');
const { contentId } = require('../storylines/phase0-analysis');
const { createFilePhase1AStore } = require('../storylines/phase1a-store');
const { createOrdinaryAnalysisResultDelivery }
  = require('./ordinary-analysis-result-delivery');
const { loadOrdinaryAnalysisJobStoreConfig } = require('./ordinary-analysis-job-store');
const { createOrdinaryAnalysisVerifiedPackageAccess,
  resolveOrdinaryAnalysisResultCacheDirectory: resolveVerifiedPackageCacheDirectory }
  = require('./ordinary-analysis-verified-package');
const { createSupabasePhase1BStore } = require('./phase1b-review-store');
const { readSavedCandidateSourceAudit } = require('./phase1c-saved-source-audit');
const { createSavedStorylineReadScopeReader } = require('./storyline-read-scope');
const { createBoundedAsyncValueCache } = require('./bounded-async-value-cache');
const { projectOrdinaryAnalysisReadyDraft } = require('./ordinary-analysis-ready-draft');
const { projectOrdinaryInspectionIssueDetail, projectOrdinarySourceMetadata }
  = require('../storylines/ordinary-inspection-issue-detail');
const { classifyOrdinaryBackgroundRecordScope }
  = require('../storylines/ordinary-background-record-scope');
const { projectOrdinaryChronologicalAccount }
  = require('../client/ordinary-chronological-account');
const { readBackgroundLawyerRecordIds }
  = require('./ordinary-background-lawyer-records');

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const RELEASE_ID = /^storyline-release:[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const AUDIT_ID = /^candidate-source-audit:[a-f0-9]{64}$/;
const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
const REVISION_ID = /^revision:[a-f0-9]{64}$/;
const OCCURRENCE_ID = /^occurrence:[a-f0-9]{64}$/;
const PUBLIC_ID = /^[a-z][a-z0-9-]*:[a-f0-9]{64}$/;

function fail(code) { return new Error(`ORDINARY_ANALYSIS_RESULT_RUNTIME_${code}`); }
function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function assertInput(input) {
  const keys = ['job_id', ...(input?.storyline_release_id === undefined
    ? [] : ['storyline_release_id']), ...(input?.evidence_span_id === undefined
    ? [] : ['evidence_span_id'])];
  if (!exactKeys(input, keys) || typeof input.job_id !== 'string' || !JOB_ID.test(input.job_id)
    || (input.storyline_release_id !== undefined
      && (typeof input.storyline_release_id !== 'string'
        || !RELEASE_ID.test(input.storyline_release_id)))
    || (input.evidence_span_id !== undefined
      && (typeof input.evidence_span_id !== 'string' || !EVIDENCE_ID.test(input.evidence_span_id)))) {
    throw fail('INPUT_INVALID');
  }
  return clone(input);
}

function assertIssueInput(input) {
  const keys = ['job_id', 'analysis_snapshot_id', 'candidate_source_audit_id', 'candidate_id',
    'revision_id', 'occurrence_id'];
  if (!exactKeys(input, keys) || !keys.every(key => typeof input[key] === 'string')
    || !JOB_ID.test(input.job_id || '')
    || !SNAPSHOT_ID.test(input.analysis_snapshot_id || '')
    || !AUDIT_ID.test(input.candidate_source_audit_id || '')
    || !CANDIDATE_ID.test(input.candidate_id || '') || !REVISION_ID.test(input.revision_id || '')
    || !OCCURRENCE_ID.test(input.occurrence_id || '')) throw fail('INPUT_INVALID');
  return clone(input);
}

function assertSourceMetadataInput(input) {
  const keys = ['job_id', 'analysis_snapshot_id', 'candidate_id', 'revision_id', 'occurrence_id'];
  if (!exactKeys(input, keys) || !keys.every(key => typeof input[key] === 'string')
    || !JOB_ID.test(input.job_id || '') || !SNAPSHOT_ID.test(input.analysis_snapshot_id || '')
    || !CANDIDATE_ID.test(input.candidate_id || '') || !REVISION_ID.test(input.revision_id || '')
    || !OCCURRENCE_ID.test(input.occurrence_id || '')) throw fail('INPUT_INVALID');
  return clone(input);
}

function assertSourceContextInput(input) {
  const keys = ['job_id', 'analysis_snapshot_id', 'occurrence_id', 'record_id',
    'evidence_span_id', ...(input?.storyline_release_id === undefined
      ? [] : ['storyline_release_id'])];
  if (!exactKeys(input, keys) || !JOB_ID.test(input.job_id || '')
    || !SNAPSHOT_ID.test(input.analysis_snapshot_id || '')
    || !OCCURRENCE_ID.test(input.occurrence_id || '')
    || !PUBLIC_ID.test(input.record_id || '') || !EVIDENCE_ID.test(input.evidence_span_id || '')
    || (input.storyline_release_id !== undefined
      && !RELEASE_ID.test(input.storyline_release_id || ''))) throw fail('INPUT_INVALID');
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
    deliveryFactory = createOrdinaryAnalysisResultDelivery,
    backgroundScopeProjector = classifyOrdinaryBackgroundRecordScope } = options;
  if (typeof clientFactory !== 'function' || typeof deliveryFactory !== 'function'
    || typeof backgroundScopeProjector !== 'function') {
    throw fail('CONFIG_INVALID');
  }
  let access;
  try { access = createOrdinaryAnalysisVerifiedPackageAccess({ env, clientFactory,
    deliveryFactory: options => deliveryFactory({ ...options, reuseVerifiedPackages: true }) }); }
  catch (error) { rethrowVerifiedPackageError(error); }
  const config = loadOrdinaryAnalysisJobStoreConfig(env);
  const database = clientFactory(config.url, config.serviceKey,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const reviewStore = createSupabasePhase1BStore({ client: database });
  const draftCache = createBoundedAsyncValueCache({ maxEntries: 2,
    maxBytes: 8 * 1024 * 1024,
    sizeOf: value => Buffer.byteLength(JSON.stringify(value), 'utf8') });
  const issueCache = createBoundedAsyncValueCache({ maxEntries: 64,
    maxBytes: 4 * 1024 * 1024,
    sizeOf: value => Buffer.byteLength(JSON.stringify(value), 'utf8') });
  const backgroundScopeCache = createBoundedAsyncValueCache({ maxEntries: 2,
    maxBytes: 2 * 1024 * 1024,
    sizeOf: value => Buffer.byteLength(JSON.stringify(value), 'utf8') });

  function draftCacheKey(job, profiles, receipt) {
    return contentId('ordinary-analysis-runtime-draft-cache', {
      ordinary_analysis_job_id: job.ordinary_analysis_job_id,
      job_version: job.version,
      receipt_id: receipt.receipt_id,
      ready_outcome: job.outcome,
      extraction_profile: profiles.extractionProfile,
      source_audit_profile: profiles.sourceAuditProfile
    });
  }

  return Object.freeze({
    async readBackgroundRecordScope(input) {
      const selected = assertInput(input);
      if (selected.storyline_release_id !== undefined
        || selected.evidence_span_id !== undefined) throw fail('INPUT_INVALID');
      let selectedPackage;
      try { selectedPackage = await access.open({ job_id: selected.job_id }); }
      catch (error) { rethrowVerifiedPackageError(error); }
      if (selectedPackage.state !== 'READY') return selectedPackage;
      const { job, opened } = selectedPackage;
      try {
        const snapshot = opened.verified_artifact?.snapshot;
        if (!snapshot || snapshot.analysis_snapshot_id !== job.outcome.analysis_snapshot_id
          || snapshot.analysis_run_id !== job.outcome.analysis_run_id) {
          throw fail('BACKGROUND_SCOPE_INVALID');
        }
        const key = contentId('ordinary-analysis-runtime-background-scope-cache', {
          ordinary_analysis_job_id: job.ordinary_analysis_job_id,
          job_version: job.version,
          receipt_id: opened.receipt.receipt_id,
          analysis_run_id: job.outcome.analysis_run_id,
          analysis_snapshot_id: job.outcome.analysis_snapshot_id
        });
        let result;
        try { result = await backgroundScopeCache.getOrLoad(key,
          async () => backgroundScopeProjector({ analysis_snapshot: snapshot })); }
        catch { throw fail('BACKGROUND_SCOPE_INVALID'); }
        return { state: 'READY', ordinary_analysis_job_id: selected.job_id,
          analysis_run_id: job.outcome.analysis_run_id,
          analysis_snapshot_id: job.outcome.analysis_snapshot_id, result: clone(result) };
      } finally {
        opened.release();
      }
    },
    async readSourceContext(input) {
      const selected = assertSourceContextInput(input);
      let selectedPackage;
      try { selectedPackage = await access.open({ job_id: selected.job_id }); }
      catch (error) { rethrowVerifiedPackageError(error); }
      if (selectedPackage.state !== 'READY') return selectedPackage;
      const { job, opened } = selectedPackage;
      try {
        if (selected.analysis_snapshot_id !== job.outcome.analysis_snapshot_id) {
          throw fail('SOURCE_CONTEXT_BINDING_MISMATCH');
        }
        const snapshot = opened.verified_artifact?.snapshot || createFilePhase1AStore({
          directory: path.join(opened.directory, 'analysis'), readOnly: true
        }).getSnapshot(selected.analysis_snapshot_id);
        if (!snapshot || snapshot.analysis_snapshot_id !== selected.analysis_snapshot_id
          || snapshot.analysis_run_id !== job.outcome.analysis_run_id) {
          throw fail('SOURCE_CONTEXT_BINDING_MISMATCH');
        }
        let backgroundScope;
        try { backgroundScope = backgroundScopeProjector({
          analysis_snapshot: snapshot }); }
        catch { throw fail('SOURCE_CONTEXT_SCOPE_INVALID'); }
        const jobBoundReviewStore = { async readByStorylineReleaseId(storylineReleaseId) {
          const entry = await reviewStore.readByStorylineReleaseId(storylineReleaseId);
          if (entry && entry.analysis_snapshot_id !== job.outcome.analysis_snapshot_id) {
            throw fail('RELEASE_SNAPSHOT_MISMATCH');
          }
          return entry;
        } };
        const reader = createSavedStorylineReadScopeReader({ directory: opened.directory,
          reviewStore: jobBoundReviewStore });
        const scope = selected.storyline_release_id === undefined
          ? { analysis_run_id: job.outcome.analysis_run_id }
          : { storyline_release_id: selected.storyline_release_id };
        const projection = await reader.read(scope);
        if (projection.analysis_snapshot_id !== selected.analysis_snapshot_id) {
          throw fail('SOURCE_CONTEXT_BINDING_MISMATCH');
        }
        let account;
        try { account = projectOrdinaryChronologicalAccount(projection); }
        catch { throw fail('SOURCE_CONTEXT_RECORD_INVALID'); }
        const occurrence = [...account.dated_occurrences, ...account.uncertain_occurrences]
          .filter(row => row.occurrence_id === selected.occurrence_id);
        const records = occurrence.flatMap(row => row.records)
          .filter(row => row.record_id === selected.record_id);
        if (occurrence.length !== 1 || records.length !== 1
          || !records[0].evidence_span_ids.includes(selected.evidence_span_id)) {
          throw fail('SOURCE_CONTEXT_RECORD_INVALID');
        }
        const backgroundCandidates = new Set(backgroundScope.background_candidate_ids);
        let permitted = false;
        if (projection.scope_kind === 'ANALYSIS_RUN') {
          permitted = backgroundCandidates.has(records[0].record_id);
        } else {
          const fact = (projection.facts || []).find(row => row.revision_id === records[0].record_id);
          if (fact) permitted = backgroundCandidates.has(fact.candidate_id);
          else {
            const lawyer = (projection.lawyer_authored_facts || [])
              .find(row => row.lawyer_fact_id === records[0].record_id);
            if (lawyer?.reclassified_source?.candidate_id) {
              permitted = backgroundCandidates.has(lawyer.reclassified_source.candidate_id);
            } else if (lawyer) {
              const lawyerIds = await readBackgroundLawyerRecordIds({
                runtime: { read: async request => ({ state: 'READY',
                  ordinary_analysis_job_id: selected.job_id,
                  analysis_run_id: job.outcome.analysis_run_id,
                  analysis_snapshot_id: selected.analysis_snapshot_id,
                  result: await reader.readEvidence({ storyline_release_id:
                    selected.storyline_release_id }, request.evidence_span_id) }) },
                jobId: selected.job_id, projection, backgroundScope });
              permitted = lawyerIds.includes(lawyer.lawyer_fact_id);
            }
          }
        }
        if (!permitted) throw fail('SOURCE_CONTEXT_OUTSIDE_BACKGROUND');
        const exact = await reader.readEvidence(scope, selected.evidence_span_id);
        const background = backgroundScope.background_range;
        const sameBackgroundRange = exact.document_id === backgroundScope.document_id
          && background.source_unit_ids.includes(exact.source_unit_id)
          && exact.start_byte >= background.start_byte && exact.end_byte <= background.end_byte;
        const sideBytes = sameBackgroundRange || exact.document_id !== backgroundScope.document_id
          ? 1024 : 0;
        const result = await reader.readEvidence(scope, selected.evidence_span_id,
          { before_bytes: sideBytes, after_bytes: sideBytes,
            ...(sameBackgroundRange ? { context_range: {
              range_id: background.range_id, range_key: background.range_key,
              scope_role: background.scope_role, start_byte: background.start_byte,
              end_byte: background.end_byte, text_sha256: background.text_sha256
            } } : {}) });
        return { state: 'READY', ordinary_analysis_job_id: selected.job_id,
          analysis_run_id: job.outcome.analysis_run_id,
          analysis_snapshot_id: selected.analysis_snapshot_id, result: clone(result) };
      } finally { opened.release(); }
    },
    async readInspectionIssue(input) {
      const selected = assertIssueInput(input);
      let selectedPackage;
      try { selectedPackage = await access.open({ job_id: selected.job_id }); }
      catch (error) { rethrowVerifiedPackageError(error); }
      if (selectedPackage.state !== 'READY') return selectedPackage;
      const { job, profiles, opened } = selectedPackage;
      try {
        if (job.outcome.analysis_snapshot_id !== selected.analysis_snapshot_id
          || job.outcome.candidate_source_audit_id !== selected.candidate_source_audit_id) {
          throw fail('ISSUE_BINDING_MISMATCH');
        }
        const key = contentId('ordinary-analysis-runtime-inspection-issue-cache', {
          ordinary_analysis_job_id: job.ordinary_analysis_job_id,
          job_version: job.version,
          receipt_id: opened.receipt.receipt_id,
          input: selected
        });
        const detail = await issueCache.getOrLoad(key, async () => {
          const artifact = opened.verified_artifact;
          const store = artifact ? null : createFilePhase1AStore({
            directory: path.join(opened.directory, 'analysis'), readOnly: true });
          const snapshot = artifact?.snapshot || store.getSnapshot(selected.analysis_snapshot_id);
          if (!snapshot || snapshot.analysis_snapshot_id !== selected.analysis_snapshot_id
            || snapshot.analysis_run_id !== job.outcome.analysis_run_id) {
            throw fail('ISSUE_BINDING_MISMATCH');
          }
          const loaded = artifact ? { status: 'ready', audit: artifact.audit,
            candidate_source_audit_id: artifact.audit.candidate_source_audit_id }
            : readSavedCandidateSourceAudit({ snapshot, directory: opened.directory,
              sourceAuditProfile: profiles.sourceAuditProfile });
          if (loaded.status !== 'ready' || !loaded.audit
            || loaded.candidate_source_audit_id !== selected.candidate_source_audit_id) {
            throw fail('ISSUE_BINDING_MISMATCH');
          }
          try {
            return projectOrdinaryInspectionIssueDetail({ analysis_snapshot: snapshot,
              candidate_source_audit: loaded.audit, candidate_id: selected.candidate_id,
              revision_id: selected.revision_id, occurrence_id: selected.occurrence_id });
          } catch { throw fail('ISSUE_DETAIL_INVALID'); }
        });
        return { state: 'READY', ordinary_analysis_job_id: selected.job_id,
          analysis_run_id: job.outcome.analysis_run_id,
          analysis_snapshot_id: selected.analysis_snapshot_id, result: clone(detail) };
      } finally {
        opened.release();
      }
    },
    async readInspectionIssueSourceMetadata(input) {
      const selected = assertSourceMetadataInput(input);
      let selectedPackage;
      try { selectedPackage = await access.open({ job_id: selected.job_id }); }
      catch (error) { rethrowVerifiedPackageError(error); }
      if (selectedPackage.state !== 'READY') return selectedPackage;
      const { job, profiles, opened } = selectedPackage;
      try {
        if (job.outcome.analysis_snapshot_id !== selected.analysis_snapshot_id
          || !AUDIT_ID.test(job.outcome.candidate_source_audit_id || '')) {
          throw fail('ISSUE_BINDING_MISMATCH');
        }
        const key = contentId('ordinary-analysis-runtime-source-metadata-cache', {
          ordinary_analysis_job_id: job.ordinary_analysis_job_id,
          job_version: job.version, receipt_id: opened.receipt.receipt_id, input: selected
        });
        const metadata = await issueCache.getOrLoad(key, async () => {
          const artifact = opened.verified_artifact;
          const store = artifact ? null : createFilePhase1AStore({
            directory: path.join(opened.directory, 'analysis'), readOnly: true });
          const snapshot = artifact?.snapshot || store.getSnapshot(selected.analysis_snapshot_id);
          if (!snapshot || snapshot.analysis_snapshot_id !== selected.analysis_snapshot_id
            || snapshot.analysis_run_id !== job.outcome.analysis_run_id) {
            throw fail('ISSUE_BINDING_MISMATCH');
          }
          let background;
          try { background = backgroundScopeProjector({ analysis_snapshot: snapshot }); }
          catch { throw fail('ISSUE_SCOPE_INVALID'); }
          if (!background.background_candidate_ids.includes(selected.candidate_id)) {
            throw fail('ISSUE_SCOPE_INVALID');
          }
          const loaded = artifact ? { status: 'ready', audit: artifact.audit,
            candidate_source_audit_id: artifact.audit.candidate_source_audit_id }
            : readSavedCandidateSourceAudit({ snapshot, directory: opened.directory,
              sourceAuditProfile: profiles.sourceAuditProfile });
          if (loaded.status !== 'ready' || !loaded.audit
            || loaded.candidate_source_audit_id !== job.outcome.candidate_source_audit_id) {
            throw fail('ISSUE_BINDING_MISMATCH');
          }
          try {
            return projectOrdinarySourceMetadata({ analysis_snapshot: snapshot,
              candidate_source_audit: loaded.audit, candidate_id: selected.candidate_id,
              revision_id: selected.revision_id, occurrence_id: selected.occurrence_id });
          } catch { throw fail('ISSUE_DETAIL_INVALID'); }
        });
        return { state: 'READY', ordinary_analysis_job_id: selected.job_id,
          analysis_run_id: job.outcome.analysis_run_id,
          analysis_snapshot_id: selected.analysis_snapshot_id, result: clone(metadata) };
      } finally {
        opened.release();
      }
    },
    async read(input) {
      const selected = assertInput(input);
      let selectedPackage;
      try { selectedPackage = await access.open({ job_id: selected.job_id }); }
      catch (error) { rethrowVerifiedPackageError(error); }
      if (selectedPackage.state !== 'READY') return selectedPackage;
      const { job, profiles, opened } = selectedPackage;
      try {
        const jobBoundReviewStore = { async readByStorylineReleaseId(storylineReleaseId) {
          const entry = await reviewStore.readByStorylineReleaseId(storylineReleaseId);
          if (entry && entry.analysis_snapshot_id !== job.outcome.analysis_snapshot_id) {
            throw fail('RELEASE_SNAPSHOT_MISMATCH');
          }
          return entry;
        } };
        const reader = createSavedStorylineReadScopeReader({ directory: opened.directory,
          reviewStore: jobBoundReviewStore });
        const scope = selected.storyline_release_id === undefined
          ? { analysis_run_id: job.outcome.analysis_run_id }
          : { storyline_release_id: selected.storyline_release_id };
        const draftRead = selected.evidence_span_id === undefined
          && selected.storyline_release_id === undefined;
        const readProjection = async () => {
          const artifact = draftRead ? opened.verified_artifact : null;
          const result = artifact ? artifact.projection : selected.evidence_span_id
            ? await reader.readEvidence(scope, selected.evidence_span_id) : await reader.read(scope);
          if (selected.evidence_span_id === undefined
            && result.analysis_snapshot_id !== job.outcome.analysis_snapshot_id) {
            throw fail('RELEASE_SNAPSHOT_MISMATCH');
          }
          let projected = result;
          if (draftRead) {
            try {
              const store = artifact ? null : createFilePhase1AStore({
                directory: path.join(opened.directory, 'analysis'), readOnly: true });
              const snapshot = artifact?.snapshot
                || store.getSnapshot(job.outcome.analysis_snapshot_id);
              if (!snapshot || snapshot.analysis_snapshot_id !== job.outcome.analysis_snapshot_id
                || snapshot.analysis_run_id !== job.outcome.analysis_run_id) {
                throw fail('DIAGNOSTICS_INVALID');
              }
              const loaded = artifact ? { status: 'ready', audit: artifact.audit,
                candidate_source_audit_id: artifact.audit.candidate_source_audit_id }
                : readSavedCandidateSourceAudit({ snapshot, directory: opened.directory,
                  sourceAuditProfile: profiles.sourceAuditProfile });
              if (loaded.status !== 'ready' || !loaded.audit
                || loaded.candidate_source_audit_id !== job.outcome.candidate_source_audit_id
                || loaded.audit.candidate_source_audit_id !== job.outcome.candidate_source_audit_id) {
                throw fail('DIAGNOSTICS_INVALID');
              }
              projected = projectOrdinaryAnalysisReadyDraft({ job,
                sourceAuditProfile: profiles.sourceAuditProfile,
                verified_artifact: { snapshot, audit: loaded.audit, projection: result } });
            } catch {
              throw fail('DIAGNOSTICS_INVALID');
            }
          }
          return projected;
        };
        const projected = draftRead
          ? await draftCache.getOrLoad(draftCacheKey(job, profiles, opened.receipt), readProjection)
          : await readProjection();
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
