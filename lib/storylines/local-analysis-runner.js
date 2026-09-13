const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { COMBINED_BUNDLE_FILENAME, loadCombinedLocalSourceBundle,
  loadCombinedLocalSourceDescriptor, loadLocalSourceBundle }
  = require('./local-source-bundle');
const { createFilePhase1AStore, createPhase1AAnalysis } = require('./phase1a-analysis');
const { buildOrderedSectionManifest } = require('./phase1a-section-context');
const { isProcessProfileFamily: isProcessProfile, getProcessProfileDefinition } = require('./process-profile-runtime');
const { PROCESS_CONTRACT_VERSION } = require('./phase1c-process-profile');
const { CANDIDATE_SOURCE_AUDIT_PROFILE, PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
  assertCandidateSourceAuditProfile, assertCandidateSourceAuditSnapshotProfile }
  = require('./phase1c-candidate-source-audit');
const { SOURCE_AUDIT_PROMPT, runCandidateSourceAudit, readCandidateSourceAuditStatus } = require('./phase1c-candidate-source-audit-runner');
const { createFileCandidateSourceAuditStore } = require('./phase1c-candidate-source-audit-store');
const { acquireScopedPrivateKernelLock, retirePrivateKernelLock,
  scopedPrivateKernelLockPresent } = require('./private-kernel-lock');

function selectedAuditProfile(extractionProfile, requestedProfile) {
  if (!isProcessProfile(extractionProfile)) {
    if (requestedProfile !== undefined) throw new Error('LOCAL_RUN_AUDIT_PROFILE_REQUIRES_PROCESS');
    return null;
  }
  const processContractVersion = getProcessProfileDefinition(extractionProfile)
    .process_contract_version;
  const selected = requestedProfile === undefined
    ? (processContractVersion === PROCESS_CONTRACT_VERSION
      ? CANDIDATE_SOURCE_AUDIT_PROFILE
      : ['storylines-process-extraction/2.2.0', 'storylines-process-extraction/2.3.0',
        'storylines-process-extraction/2.4.0']
          .includes(processContractVersion)
        ? PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE
        : PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE)
    : requestedProfile;
  assertCandidateSourceAuditSnapshotProfile({ extraction_profile: extractionProfile }, selected);
  return structuredClone(selected);
}

function auditInputKey(snapshotId, profile = CANDIDATE_SOURCE_AUDIT_PROFILE) {
  return contentId('local-candidate-source-audit-input', { analysis_snapshot_id: snapshotId,
    profile, prompt: SOURCE_AUDIT_PROMPT });
}

function auditSummary(run) {
  return run ? { status: run.status, audit_run_id: run.audit_run_id,
    candidate_source_audit_id: run.candidate_source_audit_id || null,
    target_scope: 'ORIGINAL_CANDIDATE_PROPOSALS', completed_batches: run.completed_batch_count,
    total_batches: run.total_batch_count, pause_reason: run.pause_reason || null,
    failure: run.failure || null } : { status: 'not_run' };
}

function canonicalLocalDirectory(directory) {
  try {
    const selected = fs.lstatSync(directory);
    if (!selected.isDirectory() || selected.isSymbolicLink()) throw new Error();
    const canonical = fs.realpathSync(directory);
    const resolved = fs.lstatSync(canonical);
    if (!resolved.isDirectory() || resolved.isSymbolicLink()
      || resolved.dev !== selected.dev || resolved.ino !== selected.ino
      || (resolved.mode & 0o077) !== 0
      || (typeof process.getuid === 'function' && resolved.uid !== process.getuid())) {
      throw new Error();
    }
    return canonical;
  } catch { throw new Error('LOCAL_RUN_LOCK_UNSAFE'); }
}

async function runLocalStorylineAnalysis({ directory, extractionProfile, sourceAuditProfile,
  provider, maxModelCalls = Infinity, sourceAuditRecovery = null,
  expectedCombinedSourceBundleId,
  signal, onProgress = () => {} } = {}) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) throw new Error('LOCAL_RUN_ABSOLUTE_DIRECTORY_REQUIRED');
  if (!extractionProfile || extractionProfile.mode !== 'ordered-section-v1') throw new Error('LOCAL_RUN_ORDERED_PROFILE_REQUIRED');
  if (isProcessProfile(extractionProfile)) getProcessProfileDefinition(extractionProfile);
  const selectedSourceAuditProfile = selectedAuditProfile(extractionProfile, sourceAuditProfile);
  const recoveryKeys = Object.keys(sourceAuditRecovery || {}).sort().join(',');
  const validAuditRecovery = recoveryKeys === 'failed_attempt_id,journal'
    ? typeof sourceAuditRecovery.failed_attempt_id === 'string'
    : recoveryKeys === 'journal,received_attempt_id'
      ? typeof sourceAuditRecovery.received_attempt_id === 'string' : false;
  if (sourceAuditRecovery != null && (!sourceAuditRecovery.journal || !validAuditRecovery)) {
    throw new Error('LOCAL_RUN_SOURCE_AUDIT_RECOVERY_INVALID');
  }
  if (!provider || typeof provider.complete !== 'function') throw new Error('LOCAL_RUN_PROVIDER_REQUIRED');
  if (maxModelCalls !== Infinity && (!Number.isSafeInteger(maxModelCalls) || maxModelCalls < 1)) {
    throw new Error('LOCAL_RUN_CALL_LIMIT_INVALID');
  }
  if (typeof onProgress !== 'function') throw new Error('LOCAL_RUN_PROGRESS_CALLBACK_INVALID');
  directory = canonicalLocalDirectory(directory);
  let releaseLock;
  try {
    releaseLock = acquireScopedPrivateKernelLock({ directory,
      scope: 'local-analysis', legacy_name: 'local-analysis.lock' });
  } catch (error) {
    if (['PRIVATE_KERNEL_LOCK_ACTIVE', 'PRIVATE_KERNEL_LOCK_LEGACY_PRESENT']
      .includes(error?.message)) throw new Error('LOCAL_RUN_LOCK_EXISTS');
    throw new Error('LOCAL_RUN_LOCK_UNSAFE');
  }
  let startedCalls = 0;
  const initialLiveCalls = Number.isSafeInteger(provider.liveCallCount) ? provider.liveCallCount : null;
  const initialReplays = Number.isSafeInteger(provider.replayCallCount) ? provider.replayCallCount : null;
  function report(progress) {
    try {
      Promise.resolve(onProgress(progress)).catch(() => {});
    } catch {
      // A display failure must not discard a model response or cause another call.
    }
  }
  try {
    const combined = fs.existsSync(path.join(directory, COMBINED_BUNDLE_FILENAME));
    const loaded = combined
      ? await loadCombinedLocalSourceBundle({ directory })
      : loadLocalSourceBundle({ directory });
    const { bundle, sourceCore } = loaded;
    const combinedSourceBundleId = combined
      ? loaded.combinedSourceBundle.combined_source_bundle_id : null;
    if (expectedCombinedSourceBundleId !== undefined
      && expectedCombinedSourceBundleId !== combinedSourceBundleId) {
      throw new Error('LOCAL_RUN_SOURCE_BINDING_MISMATCH');
    }
    const admissionSetId = combined
      ? loaded.combinedSourceBundle.admission_set_id : bundle.admission_set_id;
    const analysisIdentity = {
      source_bundle_id: bundle.bundle_id,
      extraction_profile: extractionProfile,
      ...(combined ? {
        combined_source_bundle_id: combinedSourceBundleId,
        prior_source_evidence: loaded.priorSourceEvidence
      } : {})
    };
    const store = createFilePhase1AStore({ directory: path.join(directory, 'analysis') });
    const boundedProvider = {
      ...provider,
      async complete(request) {
        if (signal?.aborted || startedCalls >= maxModelCalls) throw new Error('LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL');
        startedCalls += 1;
        report({ stage: 'provider-request-started', request_number: startedCalls,
          purpose: request.purpose, source_unit_id: request.source_unit?.source_unit_id || null,
          sequence_index: request.sequence_index ?? null });
        const response = await provider.complete(request);
        report({ stage: 'provider-request-completed', request_number: startedCalls, purpose: request.purpose });
        return response;
      }
    };
    const analysis = createPhase1AAnalysis({ sourceCore, store, provider: boundedProvider, extractionProfile });
    const started = await analysis.startStorylineAnalysis({
      transaction_id: bundle.transaction_id,
      admission_set_id: admissionSetId,
      extraction_profile_id: extractionProfile.profile_id,
      idempotency_key: contentId('local-analysis-input', analysisIdentity),
      source_bundle_id: bundle.bundle_id,
      ...(combined ? {
        combined_source_bundle_id: combinedSourceBundleId,
        prior_source_evidence: loaded.priorSourceEvidence
      } : {}),
      ordered_section: bundle.ordered_section,
      ...(bundle.governed_source_descriptor
        ? { governed_source_descriptor: bundle.governed_source_descriptor } : {})
    });
    const current = store.getRun(started.analysis_run_id);
    if (current.status === 'running') throw new Error('LOCAL_RUN_INTERRUPTED_PROCESS_REQUIRES_RECOVERY');
    const sourceReadyAtEntry = current.status === 'ready';
    const completed = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
    const run = store.getRun(started.analysis_run_id);
    let sourceAudit = null;
    if (completed.status === 'ready' && isProcessProfile(extractionProfile)) {
      const auditProfile = selectedSourceAuditProfile;
      const auditStore = createFileCandidateSourceAuditStore({ directory: path.join(directory, 'analysis') });
      const snapshot = store.getSnapshot(completed.analysis_snapshot_id);
      await runCandidateSourceAudit({ analysis_snapshot: snapshot,
        provider: boundedProvider, store: auditStore, profile: auditProfile,
        idempotency_key: auditInputKey(completed.analysis_snapshot_id, auditProfile),
        ...(sourceAuditRecovery == null || !sourceReadyAtEntry ? {} : { recovery: sourceAuditRecovery }),
        should_pause: () => signal?.aborted || startedCalls >= maxModelCalls });
      sourceAudit = auditSummary(readCandidateSourceAuditStatus({ analysis_snapshot: snapshot,
        store: auditStore, profile: auditProfile,
        idempotency_key: auditInputKey(completed.analysis_snapshot_id, auditProfile) }));
    }
    return {
      ...completed,
      ...(sourceAudit ? { analysis_status: completed.status,
        status: sourceAudit.status === 'ready' ? 'ready' : 'partial', source_audit: sourceAudit } : {}),
      analysis_run_id: started.analysis_run_id,
      source_bundle_id: bundle.bundle_id,
      ...(combined ? { combined_source_bundle_id:
        combinedSourceBundleId } : {}),
      provider_requests_started: startedCalls,
      live_calls: initialLiveCalls == null ? null : provider.liveCallCount - initialLiveCalls,
      replayed_calls: initialReplays == null ? null : provider.replayCallCount - initialReplays,
      completed_source_units: run.completed_source_unit_ids.length,
      total_source_units: bundle.ordered_section.source_unit_ids.length,
      paused: run.failure?.message === 'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL'
        || (signal?.aborted && run.failure?.message === 'CODEX_CLI_ABORTED') || Boolean(sourceAudit?.pause_reason),
      interrupted_call_requires_recovery: Boolean(signal?.aborted && run.failure?.message === 'CODEX_CLI_ABORTED'),
      failure: run.failure,
      metrics: run.metrics
    };
  } finally {
    const analysisDirectory = path.join(directory, 'analysis');
    for (const name of ['.phase1a-store.kernel-lock-v1',
      '.candidate-source-audit.json.kernel-lock-v1']) {
      if (!fs.existsSync(path.join(analysisDirectory, name))) continue;
      try { retirePrivateKernelLock({ directory: analysisDirectory, name,
        legacy_name: name === '.phase1a-store.kernel-lock-v1'
          ? '.phase1a-store.lock' : '.candidate-source-audit.json.lock' }); }
      catch { report({ stage: 'lock-cleanup-incomplete', code: 'LOCAL_RUN_LOCK_OWNERSHIP_UNVERIFIED' }); }
    }
    try { releaseLock?.(); } catch {
      report({ stage: 'lock-cleanup-incomplete', code: 'LOCAL_RUN_LOCK_OWNERSHIP_UNVERIFIED' });
    }
  }
}

function readLocalStorylineStatus({ directory, sourceAuditProfile } = {}) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) throw new Error('LOCAL_RUN_ABSOLUTE_DIRECTORY_REQUIRED');
  if (sourceAuditProfile !== undefined) assertCandidateSourceAuditProfile(sourceAuditProfile);
  directory = canonicalLocalDirectory(directory);
  const combined = fs.existsSync(path.join(directory, COMBINED_BUNDLE_FILENAME));
  const loaded = combined
    ? loadCombinedLocalSourceDescriptor({ directory })
    : loadLocalSourceBundle({ directory });
  const { bundle, document, readCanonicalBytes } = loaded;
  const admissionSetId = combined
    ? loaded.combinedSourceBundle.admission_set_id : bundle.admission_set_id;
  const analysisDirectory = path.join(directory, 'analysis');
  const file = path.join(analysisDirectory, 'phase1a-analysis.json');
  let analysisStore;
  let runs = [];
  try {
    fs.lstatSync(file);
    analysisStore = createFilePhase1AStore({ directory: analysisDirectory, readOnly: true });
    runs = analysisStore.listRuns();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const total = bundle.ordered_section.source_unit_ids.length;
  const sourceIds = new Set(bundle.ordered_section.source_unit_ids);
  const expectedManifest = runs.length === 0 ? null : buildOrderedSectionManifest({
    admission: { documents: [document], sourceUnits: bundle.source_units,
      documentBytes: new Map([[document.document_id, readCanonicalBytes()]]) },
    admissionSetId,
    orderedSection: bundle.ordered_section,
    ...(combined ? { priorSourceEvidence: loaded.projectedPriorSourceEvidence } : {})
  });
  return {
    source_bundle_id: bundle.bundle_id,
    ...(combined ? { combined_source_bundle_id:
      loaded.combinedSourceBundle.combined_source_bundle_id } : {}),
    total_source_units: total,
    writer_lock_present: scopedPrivateKernelLockPresent({ directory,
      scope: 'local-analysis', legacy_name: 'local-analysis.lock' }),
    runs: runs.map(run => {
      const expectedRunId = contentId('analysis-run', {
        contract_version: run.contract_version,
        transaction_id: bundle.transaction_id,
        admission_set_id: admissionSetId,
        extraction_profile_id: run.extraction_profile_id,
        idempotency_key: run.idempotency_key,
        source_bundle_id: bundle.bundle_id,
        ...(combined ? {
          combined_source_bundle_id: loaded.combinedSourceBundle.combined_source_bundle_id,
          prior_source_evidence: loaded.priorSourceEvidence
        } : {}),
        ordered_section: bundle.ordered_section,
        ...(bundle.governed_source_descriptor
          ? { governed_source_descriptor: bundle.governed_source_descriptor } : {}),
        extraction_profile_version: run.extraction_profile?.version,
        extraction_profile_digest: contentId('extraction-profile', run.extraction_profile),
        occurrence_identity_version: run.occurrence_identity_version,
        section_manifest_id: expectedManifest.section_manifest_id
      });
      const expectedIdentity = {
        source_bundle_id: bundle.bundle_id,
        extraction_profile: run.extraction_profile,
        ...(combined ? {
          combined_source_bundle_id: loaded.combinedSourceBundle.combined_source_bundle_id,
          prior_source_evidence: loaded.priorSourceEvidence
        } : {})
      };
      if (run.transaction_id !== bundle.transaction_id || run.admission_set_id !== admissionSetId
        || run.source_bundle_id !== bundle.bundle_id || run.analysis_run_id !== expectedRunId
        || (combined && (run.combined_source_bundle_id
          !== loaded.combinedSourceBundle.combined_source_bundle_id
          || !isDeepStrictEqual(run.prior_source_evidence, loaded.priorSourceEvidence)))
        || (!combined && (run.combined_source_bundle_id !== undefined
          || run.prior_source_evidence !== undefined))
        || contentId('status-section', run.section_manifest) !== contentId('status-section', expectedManifest)
        || contentId('status-source', run.ordered_section) !== contentId('status-source', bundle.ordered_section)
        || !isDeepStrictEqual(run.governed_source_descriptor,
          bundle.governed_source_descriptor)
        || run.idempotency_key !== contentId('local-analysis-input', expectedIdentity)
        || !Array.isArray(run.completed_source_unit_ids)
        || new Set(run.completed_source_unit_ids).size !== run.completed_source_unit_ids.length
        || run.completed_source_unit_ids.some(id => !sourceIds.has(id))) {
        throw new Error('LOCAL_RUN_STATUS_SCOPE_MISMATCH');
      }
      if (sourceAuditProfile !== undefined) selectedAuditProfile(run.extraction_profile, sourceAuditProfile);
      let sourceAudit;
      if (isProcessProfile(run.extraction_profile) && run.status === 'ready') {
        const auditProfile = selectedAuditProfile(run.extraction_profile, sourceAuditProfile);
        let auditStore;
        try {
          fs.lstatSync(path.join(analysisDirectory, 'candidate-source-audit.json'));
          auditStore = createFileCandidateSourceAuditStore({ directory: analysisDirectory, readOnly: true });
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        const audit = auditStore && readCandidateSourceAuditStatus({
          analysis_snapshot: analysisStore.getSnapshot(run.analysis_snapshot_id), store: auditStore,
          profile: auditProfile, idempotency_key: auditInputKey(run.analysis_snapshot_id, auditProfile)
        });
        sourceAudit = auditSummary(audit);
      }
      return {
        analysis_run_id: run.analysis_run_id,
        analysis_snapshot_id: run.analysis_snapshot_id || null,
        saved_status: run.status,
        ...(sourceAudit ? { source_audit: sourceAudit,
          status: sourceAudit.status === 'ready' ? 'ready' : 'partial' } : {}),
        processed_source_units: run.completed_source_unit_ids.length,
        total_source_units: total,
        paused: run.failure?.message === 'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL' || Boolean(sourceAudit?.pause_reason),
        failure_code: run.failure == null ? null
          : /^[A-Z0-9_:]+$/.test(run.failure.message || '') ? run.failure.message : 'LOCAL_ANALYSIS_ERROR',
        model_cost_usd: run.metrics?.model_cost_usd ?? null
      };
    })
  };
}

module.exports = { candidateSourceAuditInputKey: auditInputKey, readLocalStorylineStatus, runLocalStorylineAnalysis };
