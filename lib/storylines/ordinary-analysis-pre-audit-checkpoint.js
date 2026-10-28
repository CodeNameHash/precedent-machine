'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');

const { assertOrdinaryAnalysisJob } = require('./ordinary-analysis-job');
const { contentId } = require('./phase0-analysis');
const { createFilePhase1AStore } = require('./phase1a-store');
const { candidateSourceAuditInputKey } = require('./local-analysis-runner');
const { createFileCandidateSourceAuditStore }
  = require('./phase1c-candidate-source-audit-store');
const { readCandidateSourceAuditResult, SOURCE_AUDIT_PROMPT }
  = require('./phase1c-candidate-source-audit-runner');

const VERSION = 'storylines-ordinary-analysis-pre-audit-checkpoint/1.0.0';
const COMBINED_VERSION = 'storylines-ordinary-analysis-pre-audit-checkpoint/1.1.0';
const RECENT_VERSION = 'storylines-ordinary-analysis-pre-audit-checkpoint/1.2.0';
const OWNER_CONTEXT_VERSION = 'storylines-ordinary-analysis-pre-audit-checkpoint/1.3.0';
const AUDIT_STORE_SCHEMA = 'storylines-candidate-source-audit-store/1.0.0';
const MAX_AUDIT_STORE_BYTES = 256 * 1024 * 1024;

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function completedExtractionCheckpointVersion(binding) {
  return binding?.extraction_profile_identity?.contract_version === 'storylines-process-extraction/2.14.0'
    ? OWNER_CONTEXT_VERSION : binding?.extraction_profile_identity?.contract_version === 'storylines-process-extraction/2.13.0'
    ? RECENT_VERSION : binding?.combined_source_bundle_id ? COMBINED_VERSION : VERSION;
}
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}
function profileIdentity(profile) {
  const contractVersion = profile?.process_contract_version || profile?.contract_version;
  if (typeof profile?.profile_id !== 'string' || typeof profile?.version !== 'string'
    || typeof contractVersion !== 'string') throw new Error();
  return { profile_id: profile.profile_id, version: profile.version,
    contract_version: contractVersion,
    digest: contentId('ordinary-analysis-profile', profile).split(':')[1] };
}
function exactSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return false;
  const { analysis_snapshot_id: snapshotId, ...body } = snapshot;
  return snapshotId === contentId('analysis-snapshot', body);
}
function readAuditState(analysisDirectory) {
  const file = path.join(analysisDirectory, 'candidate-source-audit.json');
  const metadata = fs.lstatSync(file);
  if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size < 1
    || metadata.size > MAX_AUDIT_STORE_BYTES) throw new Error();
  const descriptor = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.dev !== metadata.dev || opened.ino !== metadata.ino) {
      throw new Error();
    }
    const bytes = fs.readFileSync(descriptor);
    const state = JSON.parse(bytes.toString('utf8'));
    if (!Buffer.from(`${JSON.stringify(state)}\n`).equals(bytes)) throw new Error();
    return state;
  } finally { fs.closeSync(descriptor); }
}
function emptyAuditRun(run) {
  return exactKeys(run, ['audit_run_id', 'idempotency_key', 'contract_version',
    'base_analysis_snapshot_id', 'base_analysis_snapshot_digest', 'profile', 'prompt',
    'target_scope', 'binding_digest', 'version', 'status', 'batch_ids', 'completed_batch_ids',
    'batch_outputs', 'batch_output_derivations', 'issue_projection_version', 'batch_claims',
    'candidate_source_audit_id', 'created_at', 'updated_at'])
    && /^candidate-source-audit-run:[a-f0-9]{64}$/.test(run.audit_run_id || '')
    && run.version === 0 && run.status === 'queued'
    && Array.isArray(run.batch_ids) && run.batch_ids.length === 0
    && Array.isArray(run.completed_batch_ids) && run.completed_batch_ids.length === 0
    && exactKeys(run.batch_outputs, []) && exactKeys(run.batch_output_derivations, [])
    && exactKeys(run.batch_claims, []) && run.candidate_source_audit_id === null;
}
function completedExtractionContext({ directory, parent, retry, binding, verifiedSourceBundleId,
  verifiedStatus }) {
  assertOrdinaryAnalysisJob(parent);
  assertOrdinaryAnalysisJob(retry);
  if (parent.status !== 'FAILED' || parent.outcome?.code !== 'ORDINARY_ANALYSIS_RUN_FAILED'
    || retry.schema !== (binding.extraction_profile_identity?.contract_version === 'storylines-process-extraction/2.14.0'
      ? 'storylines-ordinary-analysis-job/1.9.0' : binding.extraction_profile_identity?.contract_version === 'storylines-process-extraction/2.13.0'
      ? 'storylines-ordinary-analysis-job/1.8.0' : binding.candidate_proof_processing ? 'storylines-ordinary-analysis-job/1.7.0'
      : binding.role_source_selection ? binding.extraction_prompt_version === '1.4.0'
      ? 'storylines-ordinary-analysis-job/1.6.0' : 'storylines-ordinary-analysis-job/1.5.0' : binding.extraction_prompt_version
      ? 'storylines-ordinary-analysis-job/1.4.0' : binding.combined_source_bundle_id
      ? 'storylines-ordinary-analysis-job/1.3.0' : 'storylines-ordinary-analysis-job/1.2.0')
    || !['QUEUED', 'RUNNING', 'PAUSED'].includes(retry.status)
    || retry.request.public.retry_of_job_id !== parent.ordinary_analysis_job_id
    || retry.request.public.selection_key !== parent.request.public.selection_key
    || verifiedSourceBundleId !== binding.source_bundle_id
    || !isDeepStrictEqual(parent.request.binding, binding)
    || !isDeepStrictEqual(retry.request.binding, binding)) throw new Error();
  const analysisDirectory = path.join(directory, 'analysis');
  const store = createFilePhase1AStore({ directory: analysisDirectory, readOnly: true });
  const runs = store.listRuns().filter(run => run.source_bundle_id === binding.source_bundle_id
    && run.extraction_prompt_version === binding.extraction_prompt_version
    && (run.combined_source_bundle_id || null) === (binding.combined_source_bundle_id || null)
    && isDeepStrictEqual(profileIdentity(run.extraction_profile),
      binding.extraction_profile_identity));
  if (runs.length !== 1) throw new Error();
  const run = runs[0];
  if (binding.role_source_selection) {
    const {binding:selection}=require('./ordinary-role-source-selection').verifyOrdinaryRoleSourceSelection({
      directory,extractionProfile:run.extraction_profile,extractionPromptVersion:binding.extraction_prompt_version,
      assessmentPartition:binding.assessment_partition,selection:binding.role_source_selection});
    if (!isDeepStrictEqual(run.persistent_source_evidence,selection.persistent_source_evidence ?? undefined)) throw new Error();
  }
  const unitIds = run.ordered_section?.source_unit_ids;
  const snapshot = store.getSnapshot(run.analysis_snapshot_id);
  const statusRows = verifiedStatus?.runs?.filter(row =>
    row.analysis_run_id === run.analysis_run_id) || [];
  if (verifiedStatus?.source_bundle_id !== binding.source_bundle_id
    || (verifiedStatus?.combined_source_bundle_id || null) !== (binding.combined_source_bundle_id || null)
    || verifiedStatus.total_source_units !== unitIds?.length || statusRows.length !== 1
    || statusRows[0].analysis_snapshot_id !== run.analysis_snapshot_id
    || statusRows[0].extraction_prompt_version !== binding.extraction_prompt_version
    || (binding.role_source_selection && !isDeepStrictEqual(statusRows[0].persistent_source_evidence,
      binding.role_source_selection.persistent_source_evidence ?? undefined))
    || statusRows[0].saved_status !== 'ready'
    || statusRows[0].processed_source_units !== unitIds.length
    || statusRows[0].total_source_units !== unitIds.length
    || run.status !== 'ready' || !Array.isArray(unitIds) || unitIds.length < 1
    || !isDeepStrictEqual(run.completed_source_unit_ids, unitIds)
    || !Array.isArray(run.failed_source_unit_ids) || run.failed_source_unit_ids.length !== 0
    || !exactSnapshot(snapshot) || snapshot.analysis_run_id !== run.analysis_run_id
    || snapshot.status !== 'completed'
    || snapshot.execution_coverage?.status !== 'COMPLETE'
    || !isDeepStrictEqual(snapshot.execution_coverage.processed_source_unit_ids, unitIds)
    || !Array.isArray(snapshot.execution_coverage.failed_source_unit_ids)
    || snapshot.execution_coverage.failed_source_unit_ids.length !== 0
    || !Array.isArray(snapshot.execution_coverage.source_gaps)
    || snapshot.execution_coverage.source_gaps.length !== 0
    || !Array.isArray(snapshot.reconciliation_batches)) throw new Error();
  let candidateProofContext;
  if (binding.candidate_proof_processing !== undefined || run.candidate_proof_processing !== undefined
    || snapshot.candidate_proof_processing !== undefined) {
    if (!isDeepStrictEqual(binding.candidate_proof_processing, run.candidate_proof_processing)) throw new Error();
    const loaded = require('./local-source-bundle').loadLocalSourceBundle({ directory });
    candidateProofContext = { run, snapshot, modelRuns: store.listModelRuns(run.analysis_run_id),
      sourceUnits: loaded.bundle.source_units, canonicalBytes: loaded.readCanonicalBytes(),
      documents: [loaded.document], sourceGaps: loaded.bundle.source_gaps };
    require('./candidate-proof-processing-verification').verifyCandidateProofProcessing(candidateProofContext);
  }
  return { analysisDirectory, run, snapshot, unitIds, candidateProofContext };
}
function checkpointBody(options) {
  const { directory, parent, retry, binding, verifiedSourceBundleId, verifiedStatus } = options;
  const { analysisDirectory, run, snapshot, unitIds } = completedExtractionContext(options);
  const auditState = readAuditState(analysisDirectory);
  const auditRuns = Object.values(auditState?.runs || {});
  if (!exactKeys(auditState, ['schema', 'runs', 'audits', 'model_runs', 'model_run_order'])
    || auditState.schema !== AUDIT_STORE_SCHEMA || auditRuns.length !== 1
    || !exactKeys(auditState.audits, []) || !exactKeys(auditState.model_runs, [])
    || !Array.isArray(auditState.model_run_order) || auditState.model_run_order.length !== 0
    || !emptyAuditRun(auditRuns[0])) throw new Error();
  const auditRun = auditRuns[0];
  const auditBindingBody = { contract_version: auditRun.profile.contract_version,
    base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', snapshot),
    profile: clone(auditRun.profile), prompt: clone(SOURCE_AUDIT_PROMPT),
    target_scope: 'ORIGINAL_CANDIDATE_PROPOSALS' };
  const auditBinding = { ...auditBindingBody, binding_digest:
    contentId('candidate-source-audit-run-binding', auditBindingBody) };
  const expectedIdempotencyKey = candidateSourceAuditInputKey(
    snapshot.analysis_snapshot_id, auditRun.profile);
  const expectedAuditRunId = contentId('candidate-source-audit-run', {
    idempotency_key: expectedIdempotencyKey, ...auditBinding });
  if (Object.keys(auditState.runs)[0] !== auditRun.audit_run_id
    || auditRun.audit_run_id !== expectedAuditRunId
    || auditRun.idempotency_key !== expectedIdempotencyKey
    || auditRun.base_analysis_snapshot_id !== snapshot.analysis_snapshot_id
    || auditRun.base_analysis_snapshot_digest !== auditBinding.base_analysis_snapshot_digest
    || auditRun.binding_digest !== auditBinding.binding_digest
    || !isDeepStrictEqual(auditRun.prompt, SOURCE_AUDIT_PROMPT)
    || auditRun.target_scope !== 'ORIGINAL_CANDIDATE_PROPOSALS'
    || auditRun.contract_version !== binding.source_audit_profile_identity.contract_version
    || !isDeepStrictEqual(profileIdentity(auditRun.profile),
      binding.source_audit_profile_identity)) throw new Error();
  return {
    version: completedExtractionCheckpointVersion(binding),
    checkpoint_kind: 'COMPLETED_EXTRACTION_PRE_AUDIT',
    parent_job_id: parent.ordinary_analysis_job_id, parent_job_version: parent.version,
    parent_outcome: clone(parent.outcome), retry_job_id: retry.ordinary_analysis_job_id,
    binding: clone(binding), verified_source_bundle_id: verifiedSourceBundleId,
    verified_status_digest: contentId('ordinary-analysis-verified-status', verifiedStatus),
    analysis_run_id: run.analysis_run_id,
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    completed_source_units: unitIds.length, total_source_units: unitIds.length,
    reconciliation_batch_count: snapshot.reconciliation_batches.length,
    audit_run_id: auditRun.audit_run_id,
    audit_binding_digest: auditRun.binding_digest,
    audit_base_snapshot_digest: auditRun.base_analysis_snapshot_digest,
    audit_state_digest: contentId('ordinary-analysis-pre-audit-state', auditState),
    audit_model_run_count: 0, model_response_replayed: false
  };
}
function checkpointEnvelope(checkpoint) {
  if (!checkpoint || typeof checkpoint !== 'object' || Array.isArray(checkpoint)) throw new Error();
  const { checkpoint_id: checkpointId, ...body } = checkpoint;
  if (!exactKeys(checkpoint, ['checkpoint_id', 'version', 'checkpoint_kind', 'parent_job_id',
    'parent_job_version', 'parent_outcome', 'retry_job_id', 'binding',
    'verified_source_bundle_id', 'verified_status_digest', 'analysis_run_id',
    'analysis_snapshot_id', 'completed_source_units', 'total_source_units',
    'reconciliation_batch_count', 'audit_run_id', 'audit_binding_digest',
    'audit_base_snapshot_digest', 'audit_state_digest', 'audit_model_run_count',
    'model_response_replayed']) || checkpointId !== contentId(
    'ordinary-analysis-pre-audit-checkpoint', body)) throw new Error();
  return body;
}
function prepareCompletedExtractionCheckpoint(options = {}) {
  try {
    const body = checkpointBody(options);
    return Object.freeze({ checkpoint_id:
      contentId('ordinary-analysis-pre-audit-checkpoint', body), ...body });
  } catch (error) {
    const failure = new Error('ORDINARY_ANALYSIS_PRE_AUDIT_CHECKPOINT_UNVERIFIED');
    failure.cause = error;
    throw failure;
  }
}
function verifyCompletedExtractionCheckpoint({ checkpoint, ...options } = {}) {
  try {
    const expected = prepareCompletedExtractionCheckpoint(options);
    if (!isDeepStrictEqual(checkpoint, expected)) throw new Error();
    return true;
  } catch (error) {
    const failure = new Error('ORDINARY_ANALYSIS_PRE_AUDIT_CHECKPOINT_UNVERIFIED');
    failure.cause = error;
    throw failure;
  }
}

function verifyAppliedCompletedExtractionCheckpoint({ checkpoint, ...options } = {}) {
  try {
    checkpointEnvelope(checkpoint);
    const { parent, retry, binding, verifiedSourceBundleId } = options;
    const { analysisDirectory, run, snapshot, unitIds, candidateProofContext } = completedExtractionContext(options);
    if (checkpoint.version !== completedExtractionCheckpointVersion(binding)
      || checkpoint.checkpoint_kind !== 'COMPLETED_EXTRACTION_PRE_AUDIT'
      || checkpoint.parent_job_id !== parent.ordinary_analysis_job_id
      || checkpoint.parent_job_version !== parent.version
      || !isDeepStrictEqual(checkpoint.parent_outcome, parent.outcome)
      || checkpoint.retry_job_id !== retry.ordinary_analysis_job_id
      || !isDeepStrictEqual(checkpoint.binding, binding)
      || checkpoint.verified_source_bundle_id !== verifiedSourceBundleId
      || checkpoint.analysis_run_id !== run.analysis_run_id
      || checkpoint.analysis_snapshot_id !== snapshot.analysis_snapshot_id
      || checkpoint.completed_source_units !== unitIds.length
      || checkpoint.total_source_units !== unitIds.length
      || checkpoint.reconciliation_batch_count !== snapshot.reconciliation_batches.length
      || checkpoint.audit_model_run_count !== 0 || checkpoint.model_response_replayed !== false
      || !/^ordinary-analysis-verified-status:[a-f0-9]{64}$/.test(
        checkpoint.verified_status_digest || '')
      || !/^ordinary-analysis-pre-audit-state:[a-f0-9]{64}$/.test(
        checkpoint.audit_state_digest || '')) throw new Error();
    const auditStore = createFileCandidateSourceAuditStore({ directory: analysisDirectory,
      readOnly: true });
    const rawState = readAuditState(analysisDirectory);
    const auditRun = rawState.runs?.[checkpoint.audit_run_id];
    if (!auditRun) throw new Error();
    const result = readCandidateSourceAuditResult({ analysis_snapshot: snapshot, store: auditStore,
      profile: auditRun.profile, idempotency_key: auditRun.idempotency_key,
      ...(candidateProofContext ? { candidate_proof_context: candidateProofContext } : {}) });
    if (!result || result.audit_run_id !== checkpoint.audit_run_id
      || auditRun.binding_digest !== checkpoint.audit_binding_digest
      || auditRun.base_analysis_snapshot_digest !== checkpoint.audit_base_snapshot_digest
      || !isDeepStrictEqual(profileIdentity(auditRun.profile),
        binding.source_audit_profile_identity)) throw new Error();
    return true;
  } catch (error) {
    const failure = new Error('ORDINARY_ANALYSIS_PRE_AUDIT_CHECKPOINT_UNVERIFIED');
    failure.cause = error;
    throw failure;
  }
}

module.exports = { VERSION, COMBINED_VERSION, RECENT_VERSION, OWNER_CONTEXT_VERSION, completedExtractionCheckpointVersion, prepareCompletedExtractionCheckpoint,
  verifyAppliedCompletedExtractionCheckpoint, verifyCompletedExtractionCheckpoint };
