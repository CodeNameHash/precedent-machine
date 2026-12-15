'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { ABORT_MARGIN_MS, createOrdinaryAnalysisCoordinator }
  = require('./ordinary-analysis-coordinator');
const { assertOrdinaryAnalysisJob, assertOrdinaryAnalysisOutcome } = require('./ordinary-analysis-job');
const { readOrdinaryAnalysisSourceBinding } = require('./ordinary-analysis-source-binding');
const { createFilePhase1AStore } = require('./phase1a-analysis');
const { readLocalStorylineStatus, runLocalStorylineAnalysis }
  = require('./local-analysis-runner');
const { getProcessProfileDefinition } = require('./process-profile-runtime');
const { assertCandidateSourceAuditProfile, assertCandidateSourceAuditSnapshotProfile }
  = require('./phase1c-candidate-source-audit');
const { RESPONSE_PARSER_VERSION, createCodexCliModelProvider, createCodexCliTransport }
  = require('./codex-cli-model-provider');
const { createFileCodexCliResponseJournal } = require('./codex-cli-response-journal');
const { createFileCandidateSourceAuditStore }
  = require('./phase1c-candidate-source-audit-store');
const { acquirePrivateKernelLock } = require('./private-kernel-lock');
const { createSavedResponseAppliedCheckpoint, inspectSavedResponseRecovery,
  prepareSavedResponseRecovery, verifyAppliedSavedResponse,
  verifySavedResponseAppliedCheckpoint, verifySavedResponseRecoveryProof }
  = require('./ordinary-analysis-saved-response-recovery');
const { prepareCompletedExtractionCheckpoint, verifyAppliedCompletedExtractionCheckpoint,
  verifyCompletedExtractionCheckpoint, completedExtractionCheckpointVersion }
  = require('./ordinary-analysis-pre-audit-checkpoint');

const LEGACY_WORKER_STATE_SCHEMA = 'storylines-ordinary-analysis-worker-state/1.0.0';
const PRIOR_WORKER_STATE_SCHEMA = 'storylines-ordinary-analysis-worker-state/1.1.0';
const WORKER_STATE_SCHEMA = 'storylines-ordinary-analysis-worker-state/1.2.0';
const AUDIT_RETRY_WORKER_STATE_SCHEMA = 'storylines-ordinary-analysis-worker-state/1.3.0';
const PROVIDER_FINALISED_RETRY_WORKER_STATE_SCHEMA
  = 'storylines-ordinary-analysis-worker-state/1.4.0';
const AUDIT_RETRY_PROOF_VERSION = 'storylines-ordinary-analysis-audit-timeout-recovery/1.0.0';
const PROVIDER_FINALISED_RETRY_PROOF_VERSION
  = 'storylines-ordinary-analysis-audit-timeout-recovery/1.1.0';
const LOCAL_ANALYSIS_RUNNER_VERSION = 'storylines-local-analysis-runner/1.0.0';
const RECOVERY_COMPATIBLE_PARSER_VERSION = 'storylines-codex-cli-jsonl/1.0.0';
const EXECUTION_TRANSITION_VERSION = 'storylines-ordinary-analysis-execution-transition/1.0.0';
const STATE_FILENAME = 'ordinary-analysis-worker-state.json';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}

function sha256(value) {
  return crypto.createHash('sha256').update(typeof value === 'string'
    ? value : JSON.stringify(stable(value))).digest('hex');
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function ordinaryAnalysisProfileIdentity(profile) {
  const contractVersion = profile?.process_contract_version || profile?.contract_version;
  if (typeof profile?.profile_id !== 'string' || typeof profile?.version !== 'string'
    || typeof contractVersion !== 'string') throw new Error('ORDINARY_ANALYSIS_WORKER_PROFILE_INVALID');
  return { profile_id: profile.profile_id, version: profile.version,
    contract_version: contractVersion,
    digest: contentId('ordinary-analysis-profile', profile).split(':')[1] };
}

function ordinaryAnalysisProviderSettingsDigest(durableInvocationIdentity, providerOptions = {}) {
  if (!durableInvocationIdentity || typeof durableInvocationIdentity !== 'object'
    || Array.isArray(durableInvocationIdentity)) throw new Error('ORDINARY_ANALYSIS_WORKER_PROVIDER_IDENTITY_INVALID');
  if (typeof providerOptions.transport === 'function'
    && !/^[a-z0-9._/-]+$/i.test(providerOptions.transportIdentity || '')) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_TRANSPORT_IDENTITY_REQUIRED');
  }
  if (typeof providerOptions.nativeFinalReader === 'function'
    && !/^[a-z0-9._/-]+$/i.test(providerOptions.nativeFinalReaderIdentity || '')) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_NATIVE_FINAL_IDENTITY_REQUIRED');
  }
  return sha256({ durable_invocation_identity: durableInvocationIdentity,
    max_input_bytes: providerOptions.maxInputBytes ?? 256 * 1024,
    max_stdout_bytes: providerOptions.maxStdoutBytes ?? 1024 * 1024,
    max_stderr_bytes: providerOptions.maxStderrBytes ?? 64 * 1024,
    parser_version: providerOptions.parserVersion ?? RESPONSE_PARSER_VERSION,
    transport_identity: providerOptions.transportIdentity || 'codex-cli-native-spawn/1.0.0',
    native_final_reader_identity: providerOptions.nativeFinalReaderIdentity
      || 'codex-cli-native-final-reader/1.0.0' });
}

function isHistoricalParserBinding(providerSettingsDigest, durableInvocationIdentity,
  providerOptions = {}) {
  if ((providerOptions.parserVersion ?? RESPONSE_PARSER_VERSION) !== RESPONSE_PARSER_VERSION
    || RESPONSE_PARSER_VERSION !== 'storylines-codex-cli-jsonl/1.1.0'
    || Object.hasOwn(providerOptions, 'responseParser')) return false;
  return providerSettingsDigest === ordinaryAnalysisProviderSettingsDigest(
    durableInvocationIdentity,
    { ...providerOptions, parserVersion: RECOVERY_COMPATIBLE_PARSER_VERSION });
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function auditRetryStateSchema(value) {
  return [AUDIT_RETRY_WORKER_STATE_SCHEMA,
    PROVIDER_FINALISED_RETRY_WORKER_STATE_SCHEMA].includes(value);
}

function validTerminal(result) {
  const retry = Object.hasOwn(result || {}, 'retry_of_job_id');
  const recoveryReplayed = Object.hasOwn(result || {}, 'recovery_replayed');
  const preAuditApplied = Object.hasOwn(result || {}, 'pre_audit_checkpoint_applied');
  if (!exactKeys(result, ['status', 'outcome', 'ordinary_analysis_job_id', 'version',
    ...(retry ? ['retry_of_job_id'] : []), ...(recoveryReplayed ? ['recovery_replayed'] : []),
    ...(preAuditApplied ? ['pre_audit_checkpoint_applied'] : [])])
    || (retry && !/^ordinary-analysis-job:[a-f0-9]{64}$/.test(result.retry_of_job_id || ''))) return false;
  if (recoveryReplayed && (result.recovery_replayed !== true || !retry || result.status !== 'PAUSED')) return false;
  if (preAuditApplied && (result.pre_audit_checkpoint_applied !== true || !retry
    || result.status !== 'PAUSED' || recoveryReplayed)) return false;
  if (result.status === 'IDLE') return result.outcome === null
    && result.ordinary_analysis_job_id === null && result.version === null;
  try { assertOrdinaryAnalysisOutcome(result.status, result.outcome); } catch { return false; }
  return /^ordinary-analysis-job:[a-f0-9]{64}$/.test(result.ordinary_analysis_job_id || '')
    && Number.isSafeInteger(result.version) && result.version >= 2;
}

function validRecoveryProof(proof) {
  const hasTransition = Object.hasOwn(proof || {}, 'execution_transition');
  const hasCheckpoint = Object.hasOwn(proof || {}, 'applied_checkpoint');
  return exactKeys(proof, ['analysis_run_id', 'analysis_snapshot_id', 'completed_source_units',
    'failed_source_unit_id', 'model_run_id', 'request_digest', 'prior_parser_version',
    'target_parser_version', 'compatibility_basis', 'journal_attempt_id',
    ...(hasTransition ? ['execution_transition'] : []),
    ...(hasCheckpoint ? ['applied_checkpoint'] : [])])
    && /^analysis-run:[a-f0-9]{64}$/.test(proof.analysis_run_id || '')
    && /^analysis-snapshot:[a-f0-9]{64}$/.test(proof.analysis_snapshot_id || '')
    && Number.isSafeInteger(proof.completed_source_units) && proof.completed_source_units >= 0
    && /^source-unit:[a-f0-9]{64}$/.test(proof.failed_source_unit_id || '')
    && /^model-run:[a-f0-9]{64}$/.test(proof.model_run_id || '')
    && /^[a-f0-9]{64}$/.test(proof.request_digest || '')
    && proof.target_parser_version === RESPONSE_PARSER_VERSION
    && ((proof.prior_parser_version === RESPONSE_PARSER_VERSION
      && proof.compatibility_basis === 'storylines-codex-cli-parser-compatibility/same-version')
      || (proof.prior_parser_version === RECOVERY_COMPATIBLE_PARSER_VERSION
        && RESPONSE_PARSER_VERSION === 'storylines-codex-cli-jsonl/1.1.0'
        && proof.compatibility_basis === 'storylines-codex-cli-parser-compatibility/1.0-to-1.1'))
    && /^codex-cli-attempt:[a-f0-9]{64}$/.test(proof.journal_attempt_id || '')
    && (proof.prior_parser_version === proof.target_parser_version
      ? !hasTransition : hasTransition && validExecutionTransition(proof.execution_transition));
}

function validAppliedCheckpoint(checkpoint) {
  if (!checkpoint || typeof checkpoint !== 'object' || Array.isArray(checkpoint)) return false;
  const ready = checkpoint.state === 'READY';
  if (!exactKeys(checkpoint, ['applied_checkpoint_id', 'version', 'analysis_run_id',
    'analysis_snapshot_id', 'completed_source_units', 'total_source_units',
    'applied_source_unit_id', 'producer_model_run_id', 'state',
    ...(ready ? ['candidate_source_audit_id'] : [])])) return false;
  const { applied_checkpoint_id: omitted, ...body } = checkpoint;
  return checkpoint.version === 'storylines-ordinary-analysis-replay-checkpoint/1.0.0'
    && ['PAUSED', 'READY'].includes(checkpoint.state)
    && /^analysis-run:[a-f0-9]{64}$/.test(checkpoint.analysis_run_id || '')
    && /^analysis-snapshot:[a-f0-9]{64}$/.test(checkpoint.analysis_snapshot_id || '')
    && Number.isSafeInteger(checkpoint.completed_source_units)
    && Number.isSafeInteger(checkpoint.total_source_units)
    && /^source-unit:[a-f0-9]{64}$/.test(checkpoint.applied_source_unit_id || '')
    && /^model-run:[a-f0-9]{64}$/.test(checkpoint.producer_model_run_id || '')
    && (!ready || /^candidate-source-audit:[a-f0-9]{64}$/.test(
      checkpoint.candidate_source_audit_id || ''))
    && checkpoint.applied_checkpoint_id
      === contentId('ordinary-analysis-replay-checkpoint', body);
}

function validPreAuditCheckpoint(checkpoint) {
  if (!checkpoint || typeof checkpoint !== 'object' || Array.isArray(checkpoint)) return false;
  const { checkpoint_id: checkpointId, ...body } = checkpoint;
  return exactKeys(checkpoint, ['checkpoint_id', 'version', 'checkpoint_kind', 'parent_job_id',
    'parent_job_version', 'parent_outcome', 'retry_job_id', 'binding',
    'verified_source_bundle_id', 'verified_status_digest', 'analysis_run_id',
    'analysis_snapshot_id', 'completed_source_units', 'total_source_units',
    'reconciliation_batch_count', 'audit_run_id', 'audit_binding_digest',
    'audit_base_snapshot_digest', 'audit_state_digest', 'audit_model_run_count',
    'model_response_replayed'])
    && checkpoint.version === completedExtractionCheckpointVersion(checkpoint.binding)
    && checkpoint.checkpoint_kind === 'COMPLETED_EXTRACTION_PRE_AUDIT'
    && /^ordinary-analysis-job:[a-f0-9]{64}$/.test(checkpoint.parent_job_id || '')
    && /^ordinary-analysis-job:[a-f0-9]{64}$/.test(checkpoint.retry_job_id || '')
    && Number.isSafeInteger(checkpoint.parent_job_version) && checkpoint.parent_job_version >= 2
    && isDeepStrictEqual(checkpoint.parent_outcome, { code: 'ORDINARY_ANALYSIS_RUN_FAILED' })
    && /^analysis-run:[a-f0-9]{64}$/.test(checkpoint.analysis_run_id || '')
    && /^analysis-snapshot:[a-f0-9]{64}$/.test(checkpoint.analysis_snapshot_id || '')
    && Number.isSafeInteger(checkpoint.completed_source_units)
    && checkpoint.completed_source_units > 0
    && checkpoint.completed_source_units === checkpoint.total_source_units
    && Number.isSafeInteger(checkpoint.reconciliation_batch_count)
    && checkpoint.reconciliation_batch_count >= 0
    && /^candidate-source-audit-run:[a-f0-9]{64}$/.test(checkpoint.audit_run_id || '')
    && typeof checkpoint.audit_binding_digest === 'string'
    && typeof checkpoint.audit_base_snapshot_digest === 'string'
    && /^ordinary-analysis-pre-audit-state:[a-f0-9]{64}$/.test(
      checkpoint.audit_state_digest || '')
    && checkpoint.model_response_replayed === false
    && checkpoint.audit_model_run_count === 0
    && checkpoint.verified_source_bundle_id === checkpoint.binding?.source_bundle_id
    && /^ordinary-analysis-verified-status:[a-f0-9]{64}$/.test(
      checkpoint.verified_status_digest || '')
    && checkpointId === contentId('ordinary-analysis-pre-audit-checkpoint', body);
}

function executionTransitionBody(job, execution) {
  return { version: EXECUTION_TRANSITION_VERSION,
    retry_job_id: job.ordinary_analysis_job_id,
    retry_of_job_id: job.request.public.retry_of_job_id,
    original_binding: clone(job.request.binding),
    effective_provider_settings_digest: ordinaryAnalysisProviderSettingsDigest(
      execution.durable_invocation_identity, execution.provider_options),
    durable_invocation_identity: clone(execution.durable_invocation_identity),
    prior_parser_version: RECOVERY_COMPATIBLE_PARSER_VERSION,
    target_parser_version: RESPONSE_PARSER_VERSION };
}

function createExecutionTransition(job, execution) {
  const body = executionTransitionBody(job, execution);
  return { execution_transition_id: contentId('ordinary-analysis-execution-transition', body), ...body };
}

function validExecutionTransition(transition) {
  if (!exactKeys(transition, ['execution_transition_id', 'version', 'retry_job_id',
    'retry_of_job_id', 'original_binding', 'effective_provider_settings_digest',
    'durable_invocation_identity', 'prior_parser_version', 'target_parser_version'])) return false;
  const { execution_transition_id: omitted, ...body } = transition;
  return transition.version === EXECUTION_TRANSITION_VERSION
    && /^ordinary-analysis-job:[a-f0-9]{64}$/.test(transition.retry_job_id || '')
    && /^ordinary-analysis-job:[a-f0-9]{64}$/.test(transition.retry_of_job_id || '')
    && /^[a-f0-9]{64}$/.test(transition.effective_provider_settings_digest || '')
    && transition.prior_parser_version === RECOVERY_COMPATIBLE_PARSER_VERSION
    && transition.target_parser_version === RESPONSE_PARSER_VERSION
    && transition.execution_transition_id
      === contentId('ordinary-analysis-execution-transition', body);
}

function assertAuditRetryWorkerState(state) {
  if (!exactKeys(state, ['schema', 'host_id', 'worker_id', 'provider_timeout_ms', 'lease_ms',
    'phase', 'claim_intent', 'job', 'call', 'result', 'recovery', 'continuation',
    'audit_timeout_recovery', 'record_sha256'])) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
  }
  const proof = state.audit_timeout_recovery;
  const providerFinalised = proof?.version === PROVIDER_FINALISED_RETRY_PROOF_VERSION;
  const proofKeys = ['version', 'kind', ...(providerFinalised ? ['reconciliation_origin'] : []),
    'prior_worker_record_sha256',
    'reconciliation_record_sha256', 'recovered_job', 'audit_run_id', 'audit_batch_id',
    'model_request_digest', 'failed_model_run_id', 'failed_attempt_id', 'retry_attempt_id',
    'provider_request_digest', 'provider_invocation_digest', 'retry_provider_timeout_ms',
    'retry_lease_ms', 'retry_claimed_at', 'retry_initial_lease_expires_at'];
  if (!auditRetryStateSchema(state.schema)
    || (providerFinalised !== (state.schema === PROVIDER_FINALISED_RETRY_WORKER_STATE_SCHEMA))
    || typeof state.host_id !== 'string' || !state.host_id
    || typeof state.worker_id !== 'string' || !state.worker_id
    || !Number.isSafeInteger(state.provider_timeout_ms) || state.provider_timeout_ms <= 0
    || !Number.isSafeInteger(state.lease_ms)
    || state.lease_ms <= state.provider_timeout_ms + ABORT_MARGIN_MS
    || !exactKeys(state.claim_intent,
      ['claim_token', 'provider_timeout_ms', 'claimed_at', 'lease_expires_at'])
    || !UUID.test(state.claim_intent.claim_token || '')
    || !Number.isSafeInteger(state.claim_intent.provider_timeout_ms)
    || Number.isNaN(Date.parse(state.claim_intent.claimed_at))
    || Number.isNaN(Date.parse(state.claim_intent.lease_expires_at))
    || !exactKeys(proof, proofKeys)
    || ![AUDIT_RETRY_PROOF_VERSION, PROVIDER_FINALISED_RETRY_PROOF_VERSION].includes(proof.version)
    || !['LEASE_RECONCILIATION', 'PROVIDER_FINALISED_RECONCILIATION',
      'AUDIT_RETRY'].includes(proof.kind)
    || (providerFinalised !== (proof.reconciliation_origin === 'PROVIDER_TIMEOUT_FINALISED'))
    || (proof.kind === 'LEASE_RECONCILIATION' && providerFinalised)
    || (proof.kind === 'PROVIDER_FINALISED_RECONCILIATION' && !providerFinalised)
    || !/^[a-f0-9]{64}$/.test(proof.prior_worker_record_sha256 || '')
    || (['LEASE_RECONCILIATION', 'PROVIDER_FINALISED_RECONCILIATION'].includes(proof.kind)
      ? proof.reconciliation_record_sha256 !== null
      : !/^[a-f0-9]{64}$/.test(proof.reconciliation_record_sha256 || ''))
    || !/^candidate-source-audit-run:[a-f0-9]{64}$/.test(proof.audit_run_id || '')
    || !/^candidate-source-audit-batch:[a-f0-9]{64}$/.test(proof.audit_batch_id || '')
    || !/^model-request:[a-f0-9]{64}$/.test(proof.model_request_digest || '')
    || !/^candidate-source-audit-model-run:[a-f0-9]{64}$/.test(proof.failed_model_run_id || '')
    || !/^codex-cli-attempt:[a-f0-9]{64}$/.test(proof.failed_attempt_id || '')
    || !/^codex-cli-attempt:[a-f0-9]{64}$/.test(proof.retry_attempt_id || '')
    || !/^[a-f0-9]{64}$/.test(proof.provider_request_digest || '')
    || !/^[a-f0-9]{64}$/.test(proof.provider_invocation_digest || '')
    || proof.retry_provider_timeout_ms !== 600000 || proof.retry_lease_ms !== 660000
    || state.recovery !== null || state.continuation !== null) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
  }
  try { assertOrdinaryAnalysisJob(proof.recovered_job); } catch {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
  }
  const recoveredOutcome = providerFinalised
    ? { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' }
    : { code: 'ORDINARY_ANALYSIS_LEASE_EXPIRED' };
  if (proof.recovered_job.status !== 'RECOVERY_REQUIRED' || proof.recovered_job.claim !== null
    || proof.recovered_job.request.binding.host_id !== state.host_id
    || !isDeepStrictEqual(proof.recovered_job.outcome, recoveredOutcome)) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
  }
  const callValid = state.call !== null && exactKeys(state.call,
    ['durable_invocation_identity', 'reserved_calls']) && state.call.reserved_calls === 1
    && state.call.durable_invocation_identity && typeof state.call.durable_invocation_identity === 'object'
    && !Array.isArray(state.call.durable_invocation_identity);
  if (state.call !== null && !callValid) throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
  if (['LEASE_RECONCILIATION', 'PROVIDER_FINALISED_RECONCILIATION'].includes(proof.kind)) {
    try { exactClaim(state.job, state.claim_intent, state.host_id, state.worker_id); } catch {
      throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
    }
    if (state.phase !== 'FINALISED' || state.provider_timeout_ms !== state.claim_intent.provider_timeout_ms
      || proof.recovered_job.version !== state.job.version + 1
      || !isDeepStrictEqual(proof.recovered_job.request, state.job.request)
      || !validTerminal(state.result) || state.result.status !== 'RECOVERY_REQUIRED'
      || proof.retry_claimed_at !== null || proof.retry_initial_lease_expires_at !== null
      || state.result.ordinary_analysis_job_id !== state.job.ordinary_analysis_job_id
      || state.result.version !== proof.recovered_job.version
      || !isDeepStrictEqual(state.result.outcome, proof.recovered_job.outcome)) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
    }
    return state;
  }
  if (state.claim_intent.provider_timeout_ms !== proof.retry_provider_timeout_ms
    || state.claim_intent.claimed_at !== proof.retry_claimed_at
    || Number.isNaN(Date.parse(proof.retry_claimed_at))
    || Number.isNaN(Date.parse(proof.retry_initial_lease_expires_at))
    || Date.parse(proof.retry_initial_lease_expires_at)
      - Date.parse(proof.retry_claimed_at) !== proof.retry_lease_ms
    || Date.parse(state.claim_intent.lease_expires_at)
      < Date.parse(proof.retry_initial_lease_expires_at)
    || !['AUDIT_RETRY_CLAIM_INTENT', 'AUDIT_RETRY_CLAIMED', 'CALL_RESERVED',
      'RUNNER_RETURNED', 'FINALISED', 'RECOVERY_REQUIRED'].includes(state.phase)) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
  }
  if (state.phase === 'AUDIT_RETRY_CLAIM_INTENT') {
    if (!isDeepStrictEqual(state.job, proof.recovered_job) || state.call !== null || state.result !== null) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
    }
    return state;
  }
  try { exactClaim(state.job, state.claim_intent, state.host_id, state.worker_id); } catch {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
  }
  let recoveryOutcomeValid = true;
  if (state.phase === 'RECOVERY_REQUIRED') {
    try { assertOrdinaryAnalysisOutcome('RECOVERY_REQUIRED', state.result?.outcome); }
    catch { recoveryOutcomeValid = false; }
  }
  if (state.job.version < proof.recovered_job.version + 1
    || !isDeepStrictEqual(state.job.request, proof.recovered_job.request)
    || (['AUDIT_RETRY_CLAIMED'].includes(state.phase) && (state.call !== null || state.result !== null))
    || (state.phase === 'CALL_RESERVED' && (!callValid || state.result !== null))
    || (state.phase === 'RUNNER_RETURNED' && (!exactKeys(state.result, ['status', 'outcome'])
      || !['PAUSED', 'READY', 'RECOVERY_REQUIRED'].includes(state.result?.status)
      || (['PAUSED', 'READY'].includes(state.result?.status) && !callValid)
      || !validTerminal({ ...state.result,
        ordinary_analysis_job_id: state.job.ordinary_analysis_job_id,
        version: state.job.version + 1 })))
    || (state.phase === 'FINALISED' && (!validTerminal(state.result)
      || (['PAUSED', 'READY'].includes(state.result?.status) && !callValid)
      || state.result.ordinary_analysis_job_id !== state.job.ordinary_analysis_job_id
      || state.result.version !== state.job.version + 1))
    || (state.phase === 'RECOVERY_REQUIRED'
      && (!validTerminal(state.result) || state.result?.status !== 'RECOVERY_REQUIRED'
        || state.result.ordinary_analysis_job_id !== state.job.ordinary_analysis_job_id
        || state.result.version !== state.job.version
        || !recoveryOutcomeValid))) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
  }
  return state;
}

function assertWorkerState(state) {
  if (auditRetryStateSchema(state?.schema)) return assertAuditRetryWorkerState(state);
  const legacy = state?.schema === LEGACY_WORKER_STATE_SCHEMA;
  const prior = state?.schema === PRIOR_WORKER_STATE_SCHEMA;
  if (!exactKeys(state, ['schema', 'host_id', 'worker_id', 'provider_timeout_ms', 'lease_ms',
    'phase', 'claim_intent', 'job', 'call', 'result', ...(legacy ? [] : ['recovery']),
    ...(!legacy && !prior ? ['continuation'] : []),
    'record_sha256'])
    || (!legacy && !prior && state.schema !== WORKER_STATE_SCHEMA)
    || typeof state.host_id !== 'string' || !state.host_id
    || typeof state.worker_id !== 'string' || !state.worker_id
    || !Number.isSafeInteger(state.provider_timeout_ms) || state.provider_timeout_ms <= 0
    || !Number.isSafeInteger(state.lease_ms)
    || state.lease_ms <= state.provider_timeout_ms + ABORT_MARGIN_MS
    || !['CLAIM_INTENT', 'CLAIMED', 'CALL_RESERVED', 'RECOVERY_REPLAY_RESERVED',
      'PRE_AUDIT_CHECKPOINT_RESERVED',
      'RUNNER_RETURNED', 'FINALISED', 'RECOVERY_REQUIRED'].includes(state.phase)
    || (legacy && state.phase === 'RECOVERY_REPLAY_RESERVED')
    || !exactKeys(state.claim_intent, ['claim_token', 'provider_timeout_ms', 'claimed_at', 'lease_expires_at'])
    || !UUID.test(state.claim_intent.claim_token || '')
    || state.claim_intent.provider_timeout_ms !== state.provider_timeout_ms
    || Number.isNaN(Date.parse(state.claim_intent.claimed_at))
    || Number.isNaN(Date.parse(state.claim_intent.lease_expires_at))
    || Date.parse(state.claim_intent.lease_expires_at) <= Date.parse(state.claim_intent.claimed_at)) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
  }
  if (state.job !== null) {
    try { exactClaim(state.job, state.claim_intent, state.host_id, state.worker_id); }
    catch { throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID'); }
  }
  const callValid = state.call !== null && exactKeys(state.call,
    ['durable_invocation_identity', 'reserved_calls'])
    && state.call.reserved_calls === 1 && state.call.durable_invocation_identity
    && typeof state.call.durable_invocation_identity === 'object'
    && !Array.isArray(state.call.durable_invocation_identity);
  if ((state.call !== null && !callValid)
    || (state.phase === 'FINALISED' && state.result?.status === 'IDLE' && state.call !== null)) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
  }
  const recovery = legacy ? null : state.recovery;
  const continuation = legacy || prior ? null : state.continuation;
  if (recovery !== null && !validRecoveryProof(recovery)) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
  }
  if (recovery?.applied_checkpoint && !validAppliedCheckpoint(recovery.applied_checkpoint)) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
  }
  if (continuation !== null && !validPreAuditCheckpoint(continuation)) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
  }
  if (recovery !== null && continuation !== null) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
  }
  if (state.result?.recovery_replayed === true && recovery === null) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
  }
  if (state.result?.pre_audit_checkpoint_applied === true && continuation === null) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
  }
  if (continuation !== null && ['RUNNER_RETURNED', 'FINALISED'].includes(state.phase)
    && state.result?.pre_audit_checkpoint_applied !== true) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
  }
  if (continuation !== null && state.job !== null
    && (continuation.retry_job_id !== state.job.ordinary_analysis_job_id
      || continuation.parent_job_id !== state.job.request.public.retry_of_job_id
      || !isDeepStrictEqual(continuation.binding, state.job.request.binding))) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
  }
  if (state.result?.pre_audit_checkpoint_applied === true
    && (state.call !== null
      || state.result.outcome?.completed_source_units !== continuation.completed_source_units
      || state.result.outcome?.total_source_units !== continuation.total_source_units)) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
  }
  if (recovery !== null && ['RUNNER_RETURNED', 'FINALISED'].includes(state.phase)
    && ['PAUSED', 'READY'].includes(state.result?.status)
    && !recovery.applied_checkpoint) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
  }
  const valid = state.phase === 'CLAIM_INTENT'
    ? state.job === null && state.call === null && state.result === null && recovery === null
      && continuation === null
      : state.phase === 'CLAIMED'
      ? state.job?.status === 'RUNNING' && state.call === null && state.result === null
        && recovery === null && continuation === null
      : state.phase === 'CALL_RESERVED'
        ? state.job?.status === 'RUNNING' && callValid && state.result === null
          && recovery === null && continuation === null
        : state.phase === 'RECOVERY_REPLAY_RESERVED'
          ? state.job?.status === 'RUNNING' && state.call === null && state.result === null
            && recovery !== null
        : state.phase === 'PRE_AUDIT_CHECKPOINT_RESERVED'
          ? state.job?.status === 'RUNNING' && state.call === null && state.result === null
            && recovery === null && continuation !== null
        : state.phase === 'RUNNER_RETURNED'
          ? state.job?.status === 'RUNNING' && (state.call === null || callValid)
            && validTerminal({ ...state.result, ordinary_analysis_job_id: state.job.ordinary_analysis_job_id,
              version: state.job.version + 1,
              ...((state.result?.recovery_replayed === true
                || state.result?.pre_audit_checkpoint_applied === true)
                ? { retry_of_job_id: state.job.request.public.retry_of_job_id } : {}) })
          : state.phase === 'RECOVERY_REQUIRED'
            ? state.result?.status === 'RECOVERY_REQUIRED'
              && (() => { try { assertOrdinaryAnalysisOutcome('RECOVERY_REQUIRED', state.result.outcome); return true; } catch { return false; } })()
              && state.result.ordinary_analysis_job_id === (state.job?.ordinary_analysis_job_id || null)
              && state.result.version === (state.job?.version ?? null)
          : validTerminal(state.result)
            && ((state.result.status === 'IDLE' && state.job === null)
              || (state.job?.status === 'RUNNING'
                && state.result.ordinary_analysis_job_id === state.job.ordinary_analysis_job_id
                && state.result.version === state.job.version + 1));
  if (!valid) throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
  return state;
}

function stateBody(state) {
  const { record_sha256: omitted, ...body } = state;
  return body;
}

function seal(state) {
  const body = stateBody(state);
  return { ...body, record_sha256: sha256(body) };
}

function createWorkerStateStore(directory) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_DIRECTORY_INVALID');
  }
  const resolved = path.resolve(directory);
  if ([path.parse(resolved).root, os.homedir(), process.cwd()].includes(resolved)) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_DIRECTORY_UNSAFE');
  }
  if (!fs.existsSync(resolved)) fs.mkdirSync(resolved, { recursive: false, mode: 0o700 });
  const metadata = fs.lstatSync(resolved);
  if (metadata.isSymbolicLink() || !metadata.isDirectory() || (metadata.mode & 0o077) !== 0) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_DIRECTORY_UNSAFE');
  }
  const file = path.join(fs.realpathSync(resolved), STATE_FILENAME);
  const parentDirectory = path.dirname(file);
  const lockFile = path.join(path.dirname(file), 'ordinary-analysis-worker.lock');
  function read() {
    if (!fs.existsSync(file)) return null;
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink() || !stat.isFile() || (stat.mode & 0o077) !== 0 || stat.size > 512 * 1024) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_UNSAFE');
    }
    let state;
    try { state = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {
      throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
    }
    if (state?.record_sha256 !== sha256(stateBody(state))) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_INVALID');
    }
    return assertWorkerState(state);
  }
  function write(state) {
    const sealed = seal(state);
    assertWorkerState(sealed);
    const contents = `${JSON.stringify(sealed)}\n`;
    const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
    const descriptor = fs.openSync(temporary, 'wx', 0o600);
    try {
      fs.writeFileSync(descriptor, contents, 'utf8');
      fs.fsyncSync(descriptor);
    } finally {
      fs.closeSync(descriptor);
    }
    try {
      if (fs.existsSync(file)) fs.renameSync(temporary, file);
      else {
        fs.linkSync(temporary, file);
        fs.unlinkSync(temporary);
      }
      const parent = fs.openSync(path.dirname(file), 'r');
      try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
    } catch (error) {
      try { fs.unlinkSync(temporary); } catch {}
      throw error;
    }
    return read();
  }
  function acquireLock() {
    try {
      return acquirePrivateKernelLock({ directory: parentDirectory,
        name: 'ordinary-analysis-worker.kernel-lock-v1',
        legacy_name: path.basename(lockFile) });
    } catch (error) {
      if (['PRIVATE_KERNEL_LOCK_ACTIVE', 'PRIVATE_KERNEL_LOCK_LEGACY_PRESENT']
        .includes(error?.message)) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_LOCK_ACTIVE');
      }
      throw new Error('ORDINARY_ANALYSIS_WORKER_LOCK_UNSAFE');
    }
  }
  function releaseLock(release) {
    try { release(); } catch { throw new Error('ORDINARY_ANALYSIS_WORKER_LOCK_UNSAFE'); }
  }
  function quarantineLock(owner) {
    let descriptor;
    try {
      descriptor = fs.openSync(lockFile, fs.constants.O_CREAT | fs.constants.O_EXCL
        | fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW, 0o600);
      fs.writeFileSync(descriptor, `${JSON.stringify({
        schema: 'storylines-ordinary-analysis-worker-source-quarantine/1.0.0',
        reason: 'UNREAPED_SOURCE_CHILD'
      })}\n`, 'utf8');
      fs.fsyncSync(descriptor);
    } catch {
      try { owner.blockPermanently('SOURCE_QUARANTINE_PERSIST_FAILED'); } catch {}
      throw new Error('ORDINARY_ANALYSIS_WORKER_LOCK_UNSAFE');
    } finally { if (descriptor !== undefined) fs.closeSync(descriptor); }
    const parent = fs.openSync(parentDirectory, 'r');
    try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
  }
  function beginSourceCapture() {
    const guardId = crypto.randomUUID();
    let descriptor;
    try {
      descriptor = fs.openSync(lockFile, fs.constants.O_CREAT | fs.constants.O_EXCL
        | fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW, 0o600);
      fs.writeFileSync(descriptor, `${JSON.stringify({
        schema: 'storylines-ordinary-analysis-worker-source-guard/1.0.0', guard_id: guardId
      })}\n`, 'utf8');
      fs.fsyncSync(descriptor);
    } catch {
      throw new Error('ORDINARY_ANALYSIS_WORKER_LOCK_UNSAFE');
    } finally { if (descriptor !== undefined) fs.closeSync(descriptor); }
    const parent = fs.openSync(parentDirectory, 'r');
    try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
    return guardId;
  }
  function completeSourceCapture(guardId) {
    if (typeof guardId !== 'string' || !UUID.test(guardId)) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_LOCK_UNSAFE');
    }
    let before;
    let opened;
    let after;
    let saved;
    let descriptor;
    try {
      before = fs.lstatSync(lockFile);
      descriptor = fs.openSync(lockFile, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW
        | fs.constants.O_NONBLOCK);
      opened = fs.fstatSync(descriptor);
      if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1
        || (before.mode & 0o777) !== 0o600 || before.size < 1 || before.size > 1024
        || !opened.isFile() || opened.nlink !== 1 || (opened.mode & 0o777) !== 0o600
        || opened.size !== before.size || opened.dev !== before.dev || opened.ino !== before.ino
        || (typeof process.getuid === 'function' && opened.uid !== process.getuid())) {
        throw new Error();
      }
      const bytes = Buffer.alloc(opened.size + 1);
      const count = fs.readSync(descriptor, bytes, 0, bytes.length, 0);
      if (count !== opened.size) throw new Error();
      const completed = fs.fstatSync(descriptor);
      after = fs.lstatSync(lockFile);
      if (completed.dev !== opened.dev || completed.ino !== opened.ino
        || completed.size !== opened.size || after.dev !== opened.dev || after.ino !== opened.ino
        || after.size !== opened.size || !after.isFile() || after.isSymbolicLink()) throw new Error();
      saved = JSON.parse(bytes.subarray(0, count).toString('utf8'));
    } catch { throw new Error('ORDINARY_ANALYSIS_WORKER_LOCK_UNSAFE'); }
    finally { if (descriptor !== undefined) fs.closeSync(descriptor); }
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1
      || (before.mode & 0o777) !== 0o600
      || saved?.schema !== 'storylines-ordinary-analysis-worker-source-guard/1.0.0'
      || saved.guard_id !== guardId || Reflect.ownKeys(saved).length !== 2) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_LOCK_UNSAFE');
    }
    try {
      const selected = fs.lstatSync(lockFile);
      if (selected.dev !== opened.dev || selected.ino !== opened.ino || selected.size !== opened.size
        || !selected.isFile() || selected.isSymbolicLink() || selected.nlink !== 1
        || (selected.mode & 0o777) !== 0o600) throw new Error();
      fs.unlinkSync(lockFile);
    } catch { throw new Error('ORDINARY_ANALYSIS_WORKER_LOCK_UNSAFE'); }
    const parent = fs.openSync(parentDirectory, 'r');
    try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
  }
  function readCompleted() {
    const prefix = `${path.basename(file)}.`;
    const suffix = '.completed';
    return fs.readdirSync(parentDirectory).filter(name => name.startsWith(prefix)
      && name.endsWith(suffix)).sort().map(name => {
      const match = name.match(/^ordinary-analysis-worker-state\.json\.([a-f0-9]{64})\.completed$/);
      if (!match) throw new Error('ORDINARY_ANALYSIS_WORKER_ARCHIVE_FILENAME_INVALID');
      const archive = path.join(parentDirectory, name);
      let before;
      try { before = fs.lstatSync(archive); } catch {
        throw new Error('ORDINARY_ANALYSIS_WORKER_ARCHIVE_UNSAFE');
      }
      if (before.isSymbolicLink() || !before.isFile() || (before.mode & 0o077) !== 0
        || before.size > 512 * 1024) throw new Error('ORDINARY_ANALYSIS_WORKER_ARCHIVE_UNSAFE');
      let descriptor;
      try {
        descriptor = fs.openSync(archive, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW
          | fs.constants.O_NONBLOCK);
      } catch {
        throw new Error('ORDINARY_ANALYSIS_WORKER_ARCHIVE_UNSAFE');
      }
      let contents;
      try {
        const opened = fs.fstatSync(descriptor);
        if (opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size
          || !opened.isFile()
          || (opened.mode & 0o077) !== 0 || opened.size > 512 * 1024) {
          throw new Error('ORDINARY_ANALYSIS_WORKER_ARCHIVE_UNSAFE');
        }
        const bytes = Buffer.alloc(opened.size + 1);
        const count = fs.readSync(descriptor, bytes, 0, bytes.length, 0);
        if (count !== opened.size) throw new Error('ORDINARY_ANALYSIS_WORKER_ARCHIVE_UNSAFE');
        contents = bytes.subarray(0, count).toString('utf8');
      } finally { fs.closeSync(descriptor); }
      let after;
      try { after = fs.lstatSync(archive); } catch {
        throw new Error('ORDINARY_ANALYSIS_WORKER_ARCHIVE_UNSAFE');
      }
      if (after.dev !== before.dev || after.ino !== before.ino || after.size !== before.size
        || after.isSymbolicLink() || !after.isFile() || (after.mode & 0o077) !== 0) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_ARCHIVE_UNSAFE');
      }
      let state;
      try { state = JSON.parse(contents); } catch {
        throw new Error('ORDINARY_ANALYSIS_WORKER_ARCHIVE_INVALID');
      }
      if (state?.record_sha256 !== match[1]) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_ARCHIVE_FILENAME_INVALID');
      }
      if (state.record_sha256 !== sha256(stateBody(state))) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_ARCHIVE_INVALID');
      }
      try { assertWorkerState(state); } catch {
        throw new Error('ORDINARY_ANALYSIS_WORKER_ARCHIVE_INVALID');
      }
      if (state.phase !== 'FINALISED') {
        throw new Error('ORDINARY_ANALYSIS_WORKER_ARCHIVE_INVALID');
      }
      return state;
    });
  }
  return { file, acquireLock, beginSourceCapture, completeSourceCapture,
    quarantineLock, read, readCompleted, releaseLock, write };
}

function publicJob(job) {
  return { ordinary_analysis_job_id: job.ordinary_analysis_job_id,
    selection_key: job.request.public.selection_key, status: job.status, version: job.version,
    created_at: job.created_at, updated_at: job.updated_at, outcome: clone(job.outcome),
    ...(job.request.public.retry_of_job_id
      ? { retry_of_job_id: job.request.public.retry_of_job_id } : {}) };
}

function exactClaim(job, intent, hostId, workerId) {
  assertOrdinaryAnalysisJob(job);
  const expected = { claim_token: intent.claim_token, worker_id: workerId, host_id: hostId,
    provider_timeout_ms: intent.provider_timeout_ms, claimed_at: intent.claimed_at,
    lease_expires_at: intent.lease_expires_at };
  if (job.status !== 'RUNNING' || job.version < 1 || !isDeepStrictEqual(job.claim, expected)
    || job.request.binding.host_id !== hostId) throw new Error('ORDINARY_ANALYSIS_WORKER_CLAIM_INVALID');
  return job;
}

function resultFor(status, outcome, job = null, recoveryReplayed = false,
  preAuditCheckpointApplied = false) {
  return { status, outcome: clone(outcome), ordinary_analysis_job_id: job?.ordinary_analysis_job_id || null,
    version: job?.version ?? null,
    ...(job?.retry_of_job_id ? { retry_of_job_id: job.retry_of_job_id }
      : job?.request?.public?.retry_of_job_id
        ? { retry_of_job_id: job.request.public.retry_of_job_id } : {}),
    ...(recoveryReplayed ? { recovery_replayed: true } : {}),
    ...(preAuditCheckpointApplied ? { pre_audit_checkpoint_applied: true } : {}) };
}

function reservedCallLimit(options) {
  if (options === undefined) return Infinity;
  if (!exactKeys(options, ['maxTotalReservedCalls'])
    || !Number.isSafeInteger(options.maxTotalReservedCalls)
    || options.maxTotalReservedCalls < 0) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_SESSION_OPTIONS_INVALID');
  }
  return options.maxTotalReservedCalls;
}

function createOrdinaryAnalysisWorker({ store, catalogue, executionCatalogue, hostId, workerId,
  providerTimeoutMs, leaseMs, stateDirectory, clock = () => new Date().toISOString(),
  randomUUID = crypto.randomUUID, createProvider = createCodexCliModelProvider,
  runAnalysis = runLocalStorylineAnalysis, afterStage = async () => {}, afterClaim = async () => {},
  afterAnalysis = async () => {},
  afterRenew = async () => {}, readStatus = readLocalStorylineStatus,
  prepareRecovery = prepareSavedResponseRecovery,
  inspectRecovery = inspectSavedResponseRecovery,
  verifyRecovery = verifyAppliedSavedResponse,
  createRecoveryCheckpoint = createSavedResponseAppliedCheckpoint,
  verifyRecoveryCheckpoint = verifySavedResponseAppliedCheckpoint,
  verifyRecoveryProof = verifySavedResponseRecoveryProof,
  preparePreAuditCheckpoint = prepareCompletedExtractionCheckpoint,
  prepareAuditTimeoutRecovery = null,
  verifyAppliedPreAuditCheckpoint = verifyAppliedCompletedExtractionCheckpoint,
  verifyPreAuditCheckpoint = verifyCompletedExtractionCheckpoint } = {}) {
  if (!store || ['claimNext', 'readJob', 'readJobByClaimToken', 'compareAndSwapClaim']
    .some(method => typeof store[method] !== 'function')) throw new Error('ORDINARY_ANALYSIS_WORKER_STORE_REQUIRED');
  if (!catalogue || typeof catalogue.resolve !== 'function'
    || !executionCatalogue || typeof executionCatalogue.resolve !== 'function') {
    throw new Error('ORDINARY_ANALYSIS_WORKER_CATALOGUE_REQUIRED');
  }
  if (!Number.isSafeInteger(providerTimeoutMs) || providerTimeoutMs <= 0
    || !Number.isSafeInteger(leaseMs) || leaseMs <= providerTimeoutMs + ABORT_MARGIN_MS) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_LEASE_INVALID');
  }
  const stateStore = createWorkerStateStore(stateDirectory);
  let lastCoordinatorTime = null;
  const coordinator = createOrdinaryAnalysisCoordinator({ store, catalogue, randomUUID,
    clock: () => { lastCoordinatorTime = clock(); return lastCoordinatorTime; } });

  function readVerifiedStatus(execution) {
    const status = readStatus({ directory: execution.directory,
      ...(Object.hasOwn(execution,'candidate_proof_processing')?{candidateProofProcessing:execution.candidate_proof_processing}:{}),
      ...(Object.hasOwn(execution, 'extraction_prompt_version')
        ? { extractionPromptVersion: execution.extraction_prompt_version } : {}),
      sourceAuditProfile: execution.source_audit_profile });
    if ((status.combined_source_bundle_id || null)
      !== (execution.verified_combined_source_bundle_id || null)
      || status.runs.some(run => run.extraction_prompt_version !== execution.extraction_prompt_version)
      || status.runs.some(run => !isDeepStrictEqual(run.candidate_proof_processing,execution.candidate_proof_processing))
      || (Object.hasOwn(execution, 'role_source_selection') && status.runs.some(run =>
        !isDeepStrictEqual(run.persistent_source_evidence,
          execution.role_source_selection.persistent_source_evidence === null
            ? undefined : execution.role_source_selection.persistent_source_evidence)))) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_BINDING_DRIFT');
    }
    return status;
  }

  async function persist(state, phase, patch = {}) {
    const saved = stateStore.write({ ...state, ...patch, phase });
    await afterStage(phase, clone(saved));
    return saved;
  }

  async function localRecovery(state, code) {
    const result = resultFor('RECOVERY_REQUIRED', { code }, state.job);
    await persist(state, 'RECOVERY_REQUIRED', { result });
    return result;
  }

  async function finish(state, status, outcome,
    recoveryReplayed = state.result?.recovery_replayed === true,
    preAuditCheckpointApplied = state.result?.pre_audit_checkpoint_applied === true) {
    let finished;
    try {
      finished = await coordinator.finalise({ ordinary_analysis_job_id: state.job.ordinary_analysis_job_id,
        version: state.job.version, claim_token: state.claim_intent.claim_token, status, outcome });
    } catch (error) {
      const readback = await store.readJob(state.job.ordinary_analysis_job_id).catch(() => null);
      if (!readback || (() => { try { assertOrdinaryAnalysisJob(readback); return false; } catch { return true; } })()
        || readback.ordinary_analysis_job_id !== state.job.ordinary_analysis_job_id
        || !isDeepStrictEqual(readback.request, state.job.request)
        || readback.status !== status || readback.version !== state.job.version + 1
        || !isDeepStrictEqual(readback.outcome, outcome)) {
        return localRecovery(state, /LEASE_EXPIRED/.test(error.message || '')
          ? 'ORDINARY_ANALYSIS_LEASE_EXPIRED' : 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN');
      }
      finished = publicJob(readback);
    }
    const result = resultFor(finished.status, finished.outcome, finished, recoveryReplayed,
      preAuditCheckpointApplied);
    await persist(state, 'FINALISED', { result });
    return result;
  }

  async function ownership(state, requireMargin = true) {
    const job = await store.readJob(state.job.ordinary_analysis_job_id);
    exactClaim(job, state.claim_intent, hostId, workerId);
    if (job.version !== state.job.version || !isDeepStrictEqual(job.request, state.job.request)) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_OWNERSHIP_LOST');
    }
    const threshold = Date.parse(clock()) + (requireMargin ? ABORT_MARGIN_MS : 0);
    if (Date.parse(job.claim.lease_expires_at) <= threshold) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_LEASE_EXPIRED');
    }
    return job;
  }

  async function alignRenewedClaim(state) {
    const current = await store.readJob(state.job.ordinary_analysis_job_id);
    try {
      exactClaim(current, state.claim_intent, hostId, workerId);
      if (current.version === state.job.version && isDeepStrictEqual(current.request, state.job.request)) {
        return state;
      }
    } catch {}
    const nextIntent = current?.claim ? { ...state.claim_intent,
      lease_expires_at: current.claim.lease_expires_at } : state.claim_intent;
    try { exactClaim(current, nextIntent, hostId, workerId); } catch {
      throw new Error('ORDINARY_ANALYSIS_WORKER_OWNERSHIP_LOST');
    }
    if (current.version !== state.job.version + 1
      || !isDeepStrictEqual(current.request, state.job.request)
      || Date.parse(current.claim.lease_expires_at) < Date.parse(state.claim_intent.lease_expires_at)) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_OWNERSHIP_LOST');
    }
    return persist(state, state.phase, { job: clone(current), claim_intent: nextIntent });
  }

  function verifyExecution(state) {
    const execution = executionCatalogue.resolve(state.job.request.public.selection_key);
    if (!execution || typeof execution.directory !== 'string' || !path.isAbsolute(execution.directory)
      || execution.runner_version !== LOCAL_ANALYSIS_RUNNER_VERSION) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_BINDING_DRIFT');
    }
    getProcessProfileDefinition(execution.extraction_profile);
    assertCandidateSourceAuditProfile(execution.source_audit_profile);
    assertCandidateSourceAuditSnapshotProfile({ extraction_profile: execution.extraction_profile },
      execution.source_audit_profile);
    let sourceBinding;
    try { sourceBinding = readOrdinaryAnalysisSourceBinding(execution.directory); } catch {
      throw new Error('ORDINARY_ANALYSIS_WORKER_BINDING_DRIFT');
    }
    const binding = state.job.request.binding;
    const selectedRole = Object.hasOwn(execution, 'role_source_selection');
    const recent = ['storylines-process-extraction/2.13.0', 'storylines-process-extraction/2.14.0'].includes(execution.extraction_profile.process_contract_version);
    const occurrence = recent || execution.extraction_profile.process_contract_version === 'storylines-process-extraction/2.10.0';
    if ((occurrence || execution.extraction_profile.process_contract_version === 'storylines-process-extraction/2.9.0') && !selectedRole) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_BINDING_DRIFT');
    }
    if (selectedRole) {
      require('./ordinary-role-source-selection').verifyOrdinaryRoleSourceSelection({
        directory: execution.directory, extractionProfile: execution.extraction_profile,
        extractionPromptVersion: execution.extraction_prompt_version,
        assessmentPartition: execution.assessment_partition, selection: execution.role_source_selection });
    }
    const selectedPrompt = Object.hasOwn(execution, 'extraction_prompt_version');
    if ((recent && !Object.hasOwn(execution, 'candidate_proof_processing'))
      || (selectedPrompt && !(recent ? ['1.5.0'] : occurrence ? ['1.4.0'] : ['1.2.0', '1.3.0']).includes(execution.extraction_prompt_version))) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_BINDING_DRIFT');
    }
    const hasAssessmentPartition = Object.hasOwn(execution, 'assessment_partition');
    if (hasAssessmentPartition
      && !['DEVELOPMENT', 'EVALUATION'].includes(execution.assessment_partition)) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_BINDING_DRIFT');
    }
    const expected = { host_id: hostId, ...sourceBinding,
      extraction_profile_identity: ordinaryAnalysisProfileIdentity(execution.extraction_profile),
      source_audit_profile_identity: ordinaryAnalysisProfileIdentity(execution.source_audit_profile),
      runner_version: execution.runner_version,
      provider_settings_digest: ordinaryAnalysisProviderSettingsDigest(
        execution.durable_invocation_identity, execution.provider_options),
      ...(hasAssessmentPartition
        ? { assessment_partition: execution.assessment_partition } : {}),
      ...(selectedPrompt ? { extraction_prompt_version: execution.extraction_prompt_version } : {}),
      ...(Object.hasOwn(execution,'candidate_proof_processing')?{candidate_proof_processing:execution.candidate_proof_processing}:{}),
      ...(selectedRole ? { role_source_selection: execution.role_source_selection } : {}) };
    const currentBinding = isDeepStrictEqual(binding, expected);
    const recoveryCompatibleBinding = !selectedRole && Boolean(state.job.request.public.retry_of_job_id)
      && isHistoricalParserBinding(binding.provider_settings_digest,
        execution.durable_invocation_identity, execution.provider_options)
      && isDeepStrictEqual({ ...binding, provider_settings_digest: expected.provider_settings_digest }, expected);
    if (!currentBinding && !recoveryCompatibleBinding) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_BINDING_DRIFT');
    }
    if (state.call && !isDeepStrictEqual(state.call.durable_invocation_identity,
      execution.durable_invocation_identity)) throw new Error('ORDINARY_ANALYSIS_WORKER_BINDING_DRIFT');
    return { ...execution, verified_source_bundle_id: sourceBinding.source_bundle_id,
      ...(sourceBinding.combined_source_bundle_id
        ? { verified_combined_source_bundle_id: sourceBinding.combined_source_bundle_id } : {}) };
  }

  async function runOwnedIteration(options) {
    const maxTotalReservedCalls = reservedCallLimit(options);
    let state = stateStore.read();
    if (auditRetryStateSchema(state?.schema) && state.phase !== 'FINALISED') {
      throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_OPERATION_REQUIRED');
    }
    if (state?.phase === 'FINALISED') {
      if (state.job === null) {
        if (await store.readJobByClaimToken(state.claim_intent.claim_token) !== null) {
          throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_BINDING_MISMATCH');
        }
      } else {
        const saved = await store.readJob(state.job.ordinary_analysis_job_id);
        try { assertOrdinaryAnalysisJob(saved); } catch {
          throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_BINDING_MISMATCH');
        }
        if (saved.ordinary_analysis_job_id !== state.result.ordinary_analysis_job_id
          || saved.version !== state.result.version || saved.status !== state.result.status
          || !isDeepStrictEqual(saved.request, state.job.request)
          || !isDeepStrictEqual(saved.outcome, state.result.outcome)) {
          throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_BINDING_MISMATCH');
        }
      }
      if (state.continuation != null) {
        try {
          const execution = verifyExecution(state);
          const parent = await store.readJob(state.job.request.public.retry_of_job_id);
          const verifiedStatus = readVerifiedStatus(execution);
          verifyPreAuditCheckpoint({ directory: execution.directory, parent, retry: state.job,
            binding: state.job.request.binding,
            verifiedSourceBundleId: execution.verified_source_bundle_id,
            verifiedStatus, checkpoint: state.continuation });
        } catch {
          throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_BINDING_MISMATCH');
        }
      }
      const successor = state.result.status === 'FAILED'
        && typeof store.readJobSuccessor === 'function'
        ? await store.readJobSuccessor(state.result.ordinary_analysis_job_id) : null;
      if (successor === null) return clone(state.result);
      assertOrdinaryAnalysisJob(successor);
      if (successor.request.public.retry_of_job_id !== state.job.ordinary_analysis_job_id
        || successor.request.public.selection_key !== state.job.request.public.selection_key
        || !isDeepStrictEqual(successor.request.binding, state.job.request.binding)) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_BINDING_MISMATCH');
      }
      acknowledgeOwned(state.result);
      state = null;
    }
    if (state?.phase === 'RECOVERY_REQUIRED') {
      if (state.job) {
        const saved = await store.readJob(state.job.ordinary_analysis_job_id);
        if (!saved || !isDeepStrictEqual(saved.request, state.job.request)) {
          throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_BINDING_MISMATCH');
        }
      }
      return clone(state.result);
    }
    if (!state) {
      const claimToken = randomUUID();
      const claimedAt = clock();
      if (!UUID.test(claimToken || '') || Number.isNaN(Date.parse(claimedAt))) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_CLAIM_INTENT_INVALID');
      }
      state = await persist({ schema: WORKER_STATE_SCHEMA, host_id: hostId, worker_id: workerId,
        provider_timeout_ms: providerTimeoutMs, lease_ms: leaseMs,
        claim_intent: { claim_token: claimToken, provider_timeout_ms: providerTimeoutMs,
          claimed_at: claimedAt, lease_expires_at: new Date(Date.parse(claimedAt) + leaseMs).toISOString() },
        job: null, call: null, recovery: null, continuation: null, result: null }, 'CLAIM_INTENT');
      let claimed;
      try {
        claimed = await store.claimNext({ host_id: hostId, worker_id: workerId,
          provider_timeout_ms: providerTimeoutMs, claim_token: claimToken, claimed_at: claimedAt,
          lease_expires_at: state.claim_intent.lease_expires_at });
      } catch (error) {
        claimed = await store.readJobByClaimToken(claimToken);
        if (claimed == null) throw error;
      }
      await afterClaim(clone(claimed));
      if (claimed == null) {
        const result = resultFor('IDLE', null);
        await persist(state, 'FINALISED', { result });
        return result;
      }
      exactClaim(claimed, state.claim_intent, hostId, workerId);
      state = await persist(state, 'CLAIMED', { job: clone(claimed) });
    } else if (state.phase === 'CLAIM_INTENT') {
      const recovered = await store.readJobByClaimToken(state.claim_intent.claim_token);
      if (recovered == null) return localRecovery(state, 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN');
      exactClaim(recovered, state.claim_intent, hostId, workerId);
      state = await persist(state, 'CLAIMED', { job: clone(recovered) });
    }
    if (!state.job || state.host_id !== hostId || state.worker_id !== workerId
      || state.provider_timeout_ms !== providerTimeoutMs || state.lease_ms !== leaseMs) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_STATE_BINDING_MISMATCH');
    }
    if (state.phase === 'RUNNER_RETURNED') {
      if (state.continuation != null) {
        try {
          const execution = verifyExecution(state);
          const parent = await store.readJob(state.job.request.public.retry_of_job_id);
          const verifiedStatus = readVerifiedStatus(execution);
          verifyPreAuditCheckpoint({ directory: execution.directory, parent, retry: state.job,
            binding: state.job.request.binding,
            verifiedSourceBundleId: execution.verified_source_bundle_id,
            verifiedStatus, checkpoint: state.continuation });
        } catch {
          return localRecovery(state, 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN');
        }
      }
      if (state.recovery !== null) {
        try {
          const savedJob = await store.readJob(state.job.ordinary_analysis_job_id);
          const committed = savedJob?.status === state.result.status
            && savedJob.version === state.job.version + 1
            && isDeepStrictEqual(savedJob.request, state.job.request)
            && isDeepStrictEqual(savedJob.outcome, state.result.outcome);
          if (committed) return await finish(state, state.result.status, state.result.outcome);
          exactClaim(savedJob, state.claim_intent, hostId, workerId);
          if (savedJob.version !== state.job.version
            || !isDeepStrictEqual(savedJob.request, state.job.request)) throw new Error();
          const execution = verifyExecution(state);
          const provider = createProvider({ ...ordinaryAnalysisRuntimeProviderOptions(execution),
            timeoutMs: providerTimeoutMs, signal: new AbortController().signal,
            transport: async () => { throw new Error('ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN'); } });
          if (!isDeepStrictEqual(provider.durableInvocationIdentity,
            execution.durable_invocation_identity)) throw new Error();
          const historical = state.job.request.binding.provider_settings_digest
            !== ordinaryAnalysisProviderSettingsDigest(
              execution.durable_invocation_identity, execution.provider_options);
          if (historical && !isDeepStrictEqual(state.recovery.execution_transition,
            createExecutionTransition(state.job, execution))) throw new Error();
          const runResult = state.result.status === 'READY'
            ? { status: 'ready', analysis_status: 'ready',
              analysis_run_id: state.result.outcome.analysis_run_id,
              analysis_snapshot_id: state.result.outcome.analysis_snapshot_id,
              completed_source_units: state.result.outcome.completed_source_units,
              total_source_units: state.result.outcome.total_source_units,
              source_audit: { status: 'ready', candidate_source_audit_id:
                state.result.outcome.candidate_source_audit_id } }
            : { analysis_run_id: state.recovery.analysis_run_id, paused: true,
              completed_source_units: state.result.outcome.completed_source_units,
              total_source_units: state.result.outcome.total_source_units };
          verifyRecovery({ directory: execution.directory, proof: state.recovery, runResult,
            durableInvocationIdentity: execution.durable_invocation_identity,
            describeRequestIdentity: provider.describeRequestIdentity,
            readStatus, sourceAuditProfile: execution.source_audit_profile });
          if (!state.recovery.applied_checkpoint
            || !verifyRecoveryCheckpoint({ directory: execution.directory,
              proof: state.recovery, checkpoint: state.recovery.applied_checkpoint })) throw new Error();
        } catch {
          return localRecovery(state, 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN');
        }
      }
      return finish(state, state.result.status, state.result.outcome);
    }
    if (state.phase === 'PRE_AUDIT_CHECKPOINT_RESERVED') {
      const outcome = { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE',
        completed_source_units: state.continuation.completed_source_units,
        total_source_units: state.continuation.total_source_units };
      try {
        const execution = verifyExecution(state);
        const parent = await store.readJob(state.job.request.public.retry_of_job_id);
        const verifiedStatus = readVerifiedStatus(execution);
        verifyPreAuditCheckpoint({ directory: execution.directory, parent, retry: state.job,
          binding: state.job.request.binding,
          verifiedSourceBundleId: execution.verified_source_bundle_id,
          verifiedStatus, checkpoint: state.continuation });
      } catch {
        return localRecovery(state, 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN');
      }
      state = await persist(state, 'RUNNER_RETURNED', { result: { status: 'PAUSED', outcome,
        pre_audit_checkpoint_applied: true } });
      return finish(state, 'PAUSED', outcome, false, true);
    }
    const versionBeforeAlignment = state.job.version;
    try {
      state = await alignRenewedClaim(state);
      await ownership(state, false);
    } catch (error) {
      return localRecovery(state, /LEASE_EXPIRED/.test(error.message || '')
        ? 'ORDINARY_ANALYSIS_LEASE_EXPIRED' : 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN');
    }
    let execution;
    try {
      execution = verifyExecution(state);
    } catch {
      return finish(state, 'FAILED', { code: 'ORDINARY_ANALYSIS_BINDING_DRIFT' });
    }
    let status;
    try {
      status = readVerifiedStatus(execution);
    } catch {
      return finish(state, 'RECOVERY_REQUIRED', { code: 'ORDINARY_ANALYSIS_LOCK_UNSAFE' });
    }
    if (status.writer_lock_present) {
      return finish(state, 'RECOVERY_REQUIRED', { code: 'ORDINARY_ANALYSIS_LOCK_ACTIVE' });
    }
    if (status.runs.some(run => run.saved_status === 'running')) {
      return finish(state, 'RECOVERY_REQUIRED', { code: 'ORDINARY_ANALYSIS_SAVED_RUN_ACTIVE' });
    }
    let renewed;
    if (state.job.version === versionBeforeAlignment + 1) {
      renewed = { job: state.job, claim_token: state.claim_intent.claim_token };
    } else {
      try {
        renewed = await coordinator.renew({ ordinary_analysis_job_id: state.job.ordinary_analysis_job_id,
          version: state.job.version, claim_token: state.claim_intent.claim_token, lease_ms: leaseMs });
      } catch (error) {
        const readback = await store.readJob(state.job.ordinary_analysis_job_id).catch(() => null);
        const expectedLease = lastCoordinatorTime == null ? null
          : new Date(Date.parse(lastCoordinatorTime) + leaseMs).toISOString();
        if (!readback || (() => { try { exactClaim(readback, { ...state.claim_intent,
          lease_expires_at: readback?.claim?.lease_expires_at }, hostId, workerId); return false; } catch { return true; } })()
          || readback.version !== state.job.version + 1
          || !isDeepStrictEqual(readback.request, state.job.request)
          || readback.updated_at !== lastCoordinatorTime
          || readback.claim.lease_expires_at !== expectedLease
          || Date.parse(readback.claim.lease_expires_at) < Date.parse(state.claim_intent.lease_expires_at)) {
          return localRecovery(state, /LEASE_EXPIRED/.test(error.message || '')
            ? 'ORDINARY_ANALYSIS_LEASE_EXPIRED' : 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN');
        }
        renewed = { job: readback, claim_token: state.claim_intent.claim_token };
      }
    }
    await afterRenew(clone(renewed.job));
    const renewedIntent = { ...state.claim_intent,
      lease_expires_at: renewed.job.claim.lease_expires_at };
    state = await persist(state, state.phase, { job: clone(renewed.job), claim_intent: renewedIntent });
    await ownership(state);
    const controller = new AbortController();
    const priorPreAuditRecords = stateStore.readCompleted().filter(saved =>
      saved.result?.status === 'PAUSED' && saved.result.pre_audit_checkpoint_applied === true
      && saved.result.ordinary_analysis_job_id === state.job.ordinary_analysis_job_id
      && saved.result.retry_of_job_id === state.job.request.public.retry_of_job_id
      && saved.continuation !== null);
    if (priorPreAuditRecords.length > 1) {
      return finish(state, 'FAILED', { code: 'ORDINARY_ANALYSIS_BINDING_DRIFT' });
    }
    const priorPreAuditCheckpoint = priorPreAuditRecords.length === 1;
    if (priorPreAuditCheckpoint) {
      try {
        const parent = await store.readJob(state.job.request.public.retry_of_job_id);
        verifyAppliedPreAuditCheckpoint({ directory: execution.directory, parent, retry: state.job,
          binding: state.job.request.binding,
          verifiedSourceBundleId: execution.verified_source_bundle_id,
          verifiedStatus: status, checkpoint: priorPreAuditRecords[0].continuation });
      } catch {
        return finish(state, 'FAILED', { code: 'ORDINARY_ANALYSIS_BINDING_DRIFT' });
      }
    }
    const recoveryReplay = state.phase === 'RECOVERY_REPLAY_RESERVED'
      || (Boolean(state.job.request.public.retry_of_job_id)
      && !priorPreAuditCheckpoint
      && !stateStore.readCompleted().some(saved => saved.result?.status === 'PAUSED'
        && saved.result?.ordinary_analysis_job_id === state.job.ordinary_analysis_job_id
        && saved.result?.retry_of_job_id === state.job.request.public.retry_of_job_id));
    if (recoveryReplay && state.phase !== 'RECOVERY_REPLAY_RESERVED') {
      const completeRuns = status.runs.filter(run => run.saved_status === 'ready'
        && run.processed_source_units === run.total_source_units
        && run.source_audit?.status !== 'ready');
      if (completeRuns.length === 1) {
        let checkpoint;
        try {
          const parent = await store.readJob(state.job.request.public.retry_of_job_id);
          checkpoint = preparePreAuditCheckpoint({ directory: execution.directory, parent,
            retry: state.job, binding: state.job.request.binding,
            verifiedSourceBundleId: execution.verified_source_bundle_id,
            verifiedStatus: status });
          verifyPreAuditCheckpoint({ directory: execution.directory, parent, retry: state.job,
            binding: state.job.request.binding,
            verifiedSourceBundleId: execution.verified_source_bundle_id,
            verifiedStatus: status, checkpoint });
        } catch {
          return finish(state, 'RECOVERY_REQUIRED',
            { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' });
        }
        state = await persist(state, 'PRE_AUDIT_CHECKPOINT_RESERVED', {
          schema: WORKER_STATE_SCHEMA,
          ...(state.schema === LEGACY_WORKER_STATE_SCHEMA ? { recovery: null } : {}),
          continuation: clone(checkpoint) });
        const outcome = { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE',
          completed_source_units: checkpoint.completed_source_units,
          total_source_units: checkpoint.total_source_units };
        state = await persist(state, 'RUNNER_RETURNED', { result: { status: 'PAUSED', outcome,
          pre_audit_checkpoint_applied: true } });
        return finish(state, 'PAUSED', outcome, false, true);
      }
    }
    let recoveryProof = state.recovery || null;
    let transportCalls = 0;
    let baseJournal;
    try {
      baseJournal = createFileCodexCliResponseJournal({
        directory: path.join(execution.directory, 'cli-responses') });
    } catch {
      return finish(state, 'RECOVERY_REQUIRED', { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' });
    }
    const replayOnly = state.phase === 'CALL_RESERVED' || recoveryReplay;
    const journal = {
      ...baseJournal,
      prepareAttempt(input) {
        const prepared = baseJournal.prepareAttempt(input);
        if (replayOnly && prepared.action !== 'REUSE_RECEIVED') {
          throw new Error('ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN');
        }
        return prepared;
      }
    };
    const baseTransport = execution.provider_options?.transport || createCodexCliTransport();
    const guardedTransport = async input => {
      try { await ownership(state); } catch (error) { controller.abort(); throw error; }
      if (transportCalls >= 1 || replayOnly) throw new Error('ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN');
      transportCalls += 1;
      return baseTransport(input);
    };
    let provider;
    try {
      provider = createProvider({ ...ordinaryAnalysisRuntimeProviderOptions(execution),
        timeoutMs: providerTimeoutMs, journal, signal: controller.signal, transport: guardedTransport });
    } catch {
      return finish(state, 'FAILED', { code: 'ORDINARY_ANALYSIS_BINDING_DRIFT' });
    }
    if (!isDeepStrictEqual(provider.durableInvocationIdentity, execution.durable_invocation_identity)) {
      return finish(state, 'FAILED', { code: 'ORDINARY_ANALYSIS_BINDING_DRIFT' });
    }
    const effectiveProviderSettingsDigest = ordinaryAnalysisProviderSettingsDigest(
      execution.durable_invocation_identity, execution.provider_options);
    const historicalBinding = state.job.request.binding.provider_settings_digest
      !== effectiveProviderSettingsDigest;
    let priorTransitionProof = null;
    if (Boolean(state.job.request.public.retry_of_job_id) && !recoveryReplay
      && !priorPreAuditCheckpoint) {
      try {
        const matching = stateStore.readCompleted().filter(saved =>
          saved.result?.status === 'PAUSED' && saved.result.recovery_replayed === true
          && saved.result.ordinary_analysis_job_id === state.job.ordinary_analysis_job_id
          && saved.job?.ordinary_analysis_job_id === state.job.ordinary_analysis_job_id
          && isDeepStrictEqual(saved.job.request, state.job.request)
          && saved.recovery !== null);
        if (matching.length !== 1) throw new Error();
        priorTransitionProof = matching[0].recovery;
        if (historicalBinding) {
          const expectedTransition = createExecutionTransition(state.job, execution);
          if (!isDeepStrictEqual(priorTransitionProof.execution_transition, expectedTransition)) throw new Error();
        } else if (Object.hasOwn(priorTransitionProof, 'execution_transition')) throw new Error();
        verifyRecoveryProof({ directory: execution.directory,
          proof: priorTransitionProof,
          durableInvocationIdentity: execution.durable_invocation_identity,
          describeRequestIdentity: provider.describeRequestIdentity });
        const checkpoint = priorTransitionProof.applied_checkpoint;
        if (!checkpoint || !verifyRecoveryCheckpoint({ directory: execution.directory,
          proof: priorTransitionProof, checkpoint })
          || checkpoint.state !== 'PAUSED'
          || checkpoint.completed_source_units
            !== matching[0].result.outcome.completed_source_units
          || checkpoint.total_source_units !== matching[0].result.outcome.total_source_units) throw new Error();
      } catch {
        return finish(state, 'FAILED', { code: 'ORDINARY_ANALYSIS_BINDING_DRIFT' });
      }
    } else if (Boolean(state.job.request.public.retry_of_job_id) && recoveryReplay
      && state.phase !== 'RECOVERY_REPLAY_RESERVED'
      && state.job.version > 2) {
      return finish(state, 'FAILED', { code: 'ORDINARY_ANALYSIS_BINDING_DRIFT' });
    }
    let reservedState = state;
    if (recoveryReplay) {
      let preparedProof = null;
      try {
        if (recoveryProof === null) {
          preparedProof = prepareRecovery({ directory: execution.directory,
            sourceBundleId: state.job.request.binding.source_bundle_id,
            extractionProfileIdentity: state.job.request.binding.extraction_profile_identity,
            durableInvocationIdentity: execution.durable_invocation_identity,
            describeRequestIdentity: provider.describeRequestIdentity });
        }
      } catch {
        return finish(state, 'RECOVERY_REQUIRED',
          { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' });
      }
      if (preparedProof !== null) {
        if (preparedProof.prior_parser_version !== preparedProof.target_parser_version) {
          preparedProof = { ...preparedProof,
            execution_transition: createExecutionTransition(state.job, execution) };
        }
        recoveryProof = preparedProof;
        state = await persist(state, 'RECOVERY_REPLAY_RESERVED',
          { recovery: clone(recoveryProof) });
        reservedState = state;
      }
      if (historicalBinding && !isDeepStrictEqual(recoveryProof.execution_transition,
        createExecutionTransition(state.job, execution))) {
        return finish(state, 'FAILED', { code: 'ORDINARY_ANALYSIS_BINDING_DRIFT' });
      }
      let inspected;
      try { inspected = inspectRecovery({ directory: execution.directory, proof: recoveryProof,
        durableInvocationIdentity: execution.durable_invocation_identity,
        describeRequestIdentity: provider.describeRequestIdentity,
        readStatus, sourceAuditProfile: execution.source_audit_profile }); }
      catch {
        return finish(state, 'RECOVERY_REQUIRED',
          { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' });
      }
      if (inspected.state === 'APPLIED') {
        recoveryProof = { ...recoveryProof, applied_checkpoint:
          createRecoveryCheckpoint({ directory: execution.directory,
            proof: recoveryProof, runResult: inspected.run_result,
            durableInvocationIdentity: execution.durable_invocation_identity,
            describeRequestIdentity: provider.describeRequestIdentity,
            readStatus, sourceAuditProfile: execution.source_audit_profile }) };
        if (inspected.run_result.status === 'ready') {
          const outcome = { analysis_run_id: inspected.run_result.analysis_run_id,
            analysis_snapshot_id: inspected.run_result.analysis_snapshot_id,
            candidate_source_audit_id:
              inspected.run_result.source_audit.candidate_source_audit_id,
            completed_source_units: inspected.run_result.completed_source_units,
            total_source_units: inspected.run_result.total_source_units };
          state = await persist(state, 'RUNNER_RETURNED',
            { recovery: clone(recoveryProof), result: { status: 'READY', outcome } });
          return finish(state, 'READY', outcome);
        }
        const outcome = { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE',
          completed_source_units: inspected.run_result.completed_source_units,
          total_source_units: inspected.run_result.total_source_units };
        state = await persist(state, 'RUNNER_RETURNED',
          { recovery: clone(recoveryProof),
            result: { status: 'PAUSED', outcome, recovery_replayed: true } });
        return finish(state, 'PAUSED', outcome, true);
      }
      if (inspected.state !== 'PENDING') {
        return finish(state, 'RECOVERY_REQUIRED',
          { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' });
      }
    }
    const delay = Date.parse(state.claim_intent.lease_expires_at) - Date.parse(clock()) - ABORT_MARGIN_MS;
    if (delay <= 0) return localRecovery(state, 'ORDINARY_ANALYSIS_LEASE_EXPIRED');
    if (recoveryReplay) controller.abort();
    const timer = setTimeout(() => controller.abort(), delay);
    let calls = 0;
    let providerError = null;
    let preReservationError = null;
    const guardedProvider = Object.create(provider);
    guardedProvider.complete = async request => {
      if (calls >= 1) throw new Error('ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN');
      calls += 1;
      try {
        verifyExecution(reservedState);
        if (reservedState.phase === 'CLAIMED') {
          try {
            if (maxTotalReservedCalls !== Infinity
              && inspectOwnedSession().total_durable_reserved_calls >= maxTotalReservedCalls) {
              throw new Error('ORDINARY_ANALYSIS_WORKER_DURABLE_CALL_LIMIT_REACHED');
            }
          } catch (error) {
            preReservationError = error;
            throw error;
          }
          const reservation = { durable_invocation_identity:
            clone(provider.durableInvocationIdentity), reserved_calls: 1 };
          const expectedReservationState = { ...reservedState,
            phase: 'CALL_RESERVED', call: reservation };
          try {
            reservedState = await persist(reservedState, 'CALL_RESERVED', { call: reservation });
          } catch (error) {
            const saved = stateStore.read();
            if (saved && isDeepStrictEqual(stateBody(saved), stateBody(expectedReservationState))) {
              reservedState = saved;
            }
            throw error;
          }
        }
        const response = await provider.complete(request);
        try { await ownership(reservedState); } catch (error) { controller.abort(); throw error; }
        return response;
      } catch (error) {
        providerError = error;
        throw error;
      }
    };
    let runResult;
    try {
      runResult = await runAnalysis({ directory: execution.directory,
        expectedCombinedSourceBundleId: state.job.request.binding.combined_source_bundle_id || null,
        extractionProfile: execution.extraction_profile,
        ...(Object.hasOwn(execution, 'extraction_prompt_version')
          ? { extractionPromptVersion: execution.extraction_prompt_version } : {}),
        ...(execution.role_source_selection?.persistent_source_evidence
          ? { persistentSourceEvidence: execution.role_source_selection.persistent_source_evidence } : {}),
        ...(Object.hasOwn(execution,'candidate_proof_processing')?{candidateProofProcessing:execution.candidate_proof_processing}:{}),
        sourceAuditProfile: execution.source_audit_profile,
        provider: guardedProvider, maxModelCalls: 1, signal: controller.signal });
    } catch (error) {
      clearTimeout(timer);
      if (preReservationError) throw preReservationError;
      const code = /LOCAL_RUN_LOCK_EXISTS/.test(error.message) ? 'ORDINARY_ANALYSIS_LOCK_ACTIVE'
        : /INTERRUPTED_PROCESS_REQUIRES_RECOVERY/.test(error.message)
          ? 'ORDINARY_ANALYSIS_SAVED_RUN_ACTIVE'
          : /PROVIDER_STATE_UNCERTAIN|ATTEMPT_PENDING|TRANSPORT_FAILURE_RETRY_REFUSED/.test(error.message)
            ? 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' : null;
      if (code) return finish(reservedState, 'RECOVERY_REQUIRED', { code });
      return finish(reservedState, 'FAILED', { code:
        /BINDING_DRIFT|SOURCE_BINDING_MISMATCH/.test(error.message)
          ? 'ORDINARY_ANALYSIS_BINDING_DRIFT' : 'ORDINARY_ANALYSIS_RUN_FAILED' });
    }
    clearTimeout(timer);
    await afterAnalysis(clone(runResult));
    if (preReservationError) throw preReservationError;
    try { verifyExecution(reservedState); } catch {
      return finish(reservedState, 'FAILED', { code: 'ORDINARY_ANALYSIS_BINDING_DRIFT' });
    }
    if (/BINDING_DRIFT|SOURCE_BINDING_MISMATCH/.test(providerError?.message || '')) {
      return finish(reservedState, 'FAILED', { code: 'ORDINARY_ANALYSIS_BINDING_DRIFT' });
    }
    if (recoveryReplay && (calls !== 0 || transportCalls !== 0
      || (() => { try { verifyRecovery({ directory: execution.directory,
        proof: recoveryProof, runResult,
        durableInvocationIdentity: execution.durable_invocation_identity,
        describeRequestIdentity: provider.describeRequestIdentity,
        readStatus, sourceAuditProfile: execution.source_audit_profile }); return false; } catch { return true; } })())) {
        return finish(reservedState, 'RECOVERY_REQUIRED',
          { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' });
    }
    if (recoveryReplay) {
      recoveryProof = { ...recoveryProof, applied_checkpoint:
        createRecoveryCheckpoint({ directory: execution.directory,
          proof: recoveryProof, runResult,
          durableInvocationIdentity: execution.durable_invocation_identity,
          describeRequestIdentity: provider.describeRequestIdentity,
          readStatus, sourceAuditProfile: execution.source_audit_profile }) };
      reservedState = { ...reservedState, recovery: clone(recoveryProof) };
    }
    let terminal;
    let savedReady = false;
    if (runResult.status === 'ready') {
      try {
        const saved = readVerifiedStatus(execution);
        const matching = saved.runs.filter(run => run.analysis_run_id === runResult.analysis_run_id);
        savedReady = matching.length === 1
          && matching[0].analysis_snapshot_id === runResult.analysis_snapshot_id
          && matching[0].processed_source_units === runResult.completed_source_units
          && matching[0].total_source_units === runResult.total_source_units
          && matching[0].source_audit?.status === 'ready'
          && matching[0].source_audit.candidate_source_audit_id
            === runResult.source_audit?.candidate_source_audit_id;
      } catch {}
    }
    if (runResult.status === 'ready' && runResult.analysis_status === 'ready'
      && runResult.source_audit?.status === 'ready'
      && savedReady
      && /^analysis-run:[a-f0-9]{64}$/.test(runResult.analysis_run_id || '')
      && /^analysis-snapshot:[a-f0-9]{64}$/.test(runResult.analysis_snapshot_id || '')
      && /^candidate-source-audit:[a-f0-9]{64}$/.test(runResult.source_audit.candidate_source_audit_id || '')
      && runResult.completed_source_units === runResult.total_source_units) {
      terminal = { status: 'READY', outcome: { analysis_run_id: runResult.analysis_run_id,
        analysis_snapshot_id: runResult.analysis_snapshot_id,
        candidate_source_audit_id: runResult.source_audit.candidate_source_audit_id,
        completed_source_units: runResult.completed_source_units,
        total_source_units: runResult.total_source_units } };
    } else if (runResult.interrupted_call_requires_recovery === true) {
      terminal = { status: 'RECOVERY_REQUIRED',
        outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' } };
    } else if (runResult.paused === true) {
      terminal = { status: 'PAUSED', outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE',
        completed_source_units: runResult.completed_source_units,
        total_source_units: runResult.total_source_units } };
    } else if (providerError && (providerError.codex_cli_failure_reference?.journal_configured === true
      || /PROVIDER_STATE_UNCERTAIN|OWNERSHIP_LOST|LEASE_EXPIRED|ATTEMPT_PENDING|TRANSPORT_FAILURE_RETRY_REFUSED/
        .test(providerError.message || ''))) {
      terminal = { status: 'RECOVERY_REQUIRED',
        outcome: { code: providerError.message === 'ORDINARY_ANALYSIS_WORKER_LEASE_EXPIRED'
          ? 'ORDINARY_ANALYSIS_LEASE_EXPIRED' : 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' } };
    } else terminal = { status: 'FAILED', outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } };
    if (recoveryReplay && terminal.status === 'PAUSED') terminal.recovery_replayed = true;
    state = await persist(reservedState, 'RUNNER_RETURNED', { result: terminal });
    return finish(state, terminal.status, terminal.outcome);
  }

  async function runOneIteration() {
    const owner = stateStore.acquireLock();
    try { return await runOwnedIteration(); } finally { stateStore.releaseLock(owner); }
  }

  function acknowledgeOwned(expected) {
    const state = stateStore.read();
    if (!state || state.phase !== 'FINALISED' || !isDeepStrictEqual(state.result, expected)) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_ACKNOWLEDGEMENT_INVALID');
    }
    const archive = `${stateStore.file}.${state.record_sha256}.completed`;
    if (fs.existsSync(archive)) throw new Error('ORDINARY_ANALYSIS_WORKER_ACKNOWLEDGEMENT_CONFLICT');
    fs.renameSync(stateStore.file, archive);
    return archive;
  }

  function acknowledgeFinalised(expected) {
    const owner = stateStore.acquireLock();
    try { return acknowledgeOwned(expected); } finally { stateStore.releaseLock(owner); }
  }

  async function recoverExpiredHostClaimOwned() {
    if (typeof store.recoverNextExpired !== 'function') {
      throw new Error('ORDINARY_ANALYSIS_WORKER_HOST_RECOVERY_UNAVAILABLE');
    }
    const job = await store.recoverNextExpired({ host_id: hostId });
    if (job == null) return null;
    assertOrdinaryAnalysisJob(job);
    if (job.request.binding.host_id !== hostId || job.status !== 'RECOVERY_REQUIRED'
      || job.claim !== null || !isDeepStrictEqual(job.outcome,
        { code: 'ORDINARY_ANALYSIS_LEASE_EXPIRED' })) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_HOST_RECOVERY_INVALID');
    }
    return publicJob(job);
  }

  async function recoverExpiredHostClaim() {
    const owner = stateStore.acquireLock();
    try { return await recoverExpiredHostClaimOwned(); } finally { stateStore.releaseLock(owner); }
  }

  function auditRecoveryDescriptor(value, failedAttemptId) {
    const inspected = value?.journal?.inspectExplicitRetry?.({ request_digest:
      value.provider_request_digest, provider_invocation: value.provider_invocation });
    if (!value || !/^candidate-source-audit-run:[a-f0-9]{64}$/.test(value.audit_run_id || '')
      || !/^candidate-source-audit-batch:[a-f0-9]{64}$/.test(value.audit_batch_id || '')
      || !/^model-request:[a-f0-9]{64}$/.test(value.model_request_digest || '')
      || !/^candidate-source-audit-model-run:[a-f0-9]{64}$/.test(value.failed_model_run_id || '')
      || !/^[a-f0-9]{64}$/.test(value.provider_request_digest || '')
      || !/^[a-f0-9]{64}$/.test(value.provider_invocation_digest || '')
      || !value.provider_invocation || typeof value.provider_invocation !== 'object'
      || Array.isArray(value.provider_invocation)
      || inspected?.parent?.attempt_id !== failedAttemptId
      || inspected.parent.state !== 'TRANSPORT_FAILED'
      || inspected.parent.transport_failure?.failure_code !== 'CODEX_CLI_TIMEOUT'
      || inspected.parent.transport_failure?.exit_signal !== 'SIGTERM'
      || inspected.parent.transport_failure?.final_response_state !== 'MISSING'
      || inspected.parent.provider_invocation_digest !== value.provider_invocation_digest
      || inspected.retry_attempt_id !== value.retry_attempt_id
      || (inspected.retry_attempt !== null && !['PENDING', 'TRANSPORT_FAILED', 'RECEIVED']
        .includes(inspected.retry_attempt?.state))) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_PROOF_INVALID');
    }
    return { descriptor: {
      audit_run_id: value.audit_run_id, audit_batch_id: value.audit_batch_id,
      model_request_digest: value.model_request_digest,
      failed_model_run_id: value.failed_model_run_id, failed_attempt_id: failedAttemptId,
      retry_attempt_id: value.retry_attempt_id,
      provider_request_digest: value.provider_request_digest,
      provider_invocation_digest: value.provider_invocation_digest },
    journal: value.journal, retry_attempt: inspected.retry_attempt,
    batch_already_applied: value.batch_already_applied === true };
  }

  async function prepareAuditTimeoutRecoveryDefault({ execution, failedAttemptId,
    retryProviderTimeoutMs, recoveryProof = null }) {
    const auditStore = createFileCandidateSourceAuditStore({
      directory: path.join(execution.directory, 'analysis'), readOnly: true });
    const runs = recoveryProof === null
      ? auditStore.listRuns().filter(run => run.status === 'failed'
        && run.failure?.code === 'SOURCE_AUDIT_PROVIDER_CALL_FAILED'
        && isDeepStrictEqual(ordinaryAnalysisProfileIdentity(run.profile),
          ordinaryAnalysisProfileIdentity(execution.source_audit_profile)))
      : [auditStore.getRun(recoveryProof.audit_run_id)].filter(Boolean);
    const journal = createFileCodexCliResponseJournal({
      directory: path.join(execution.directory, 'cli-responses'),
      retryFailedAttemptId: failedAttemptId });
    const provider = createProvider({ ...ordinaryAnalysisRuntimeProviderOptions(execution),
      timeoutMs: retryProviderTimeoutMs, journal, signal: new AbortController().signal });
    if (!isDeepStrictEqual(provider.durableInvocationIdentity,
      execution.durable_invocation_identity)
      || typeof provider.describeRequestIdentity !== 'function') {
      throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_PROOF_INVALID');
    }
    const selectedRuns = runs.map(run => {
      if (!isDeepStrictEqual(ordinaryAnalysisProfileIdentity(run.profile),
        ordinaryAnalysisProfileIdentity(execution.source_audit_profile))) return null;
      const auditBatchId = recoveryProof?.audit_batch_id || run.failure?.audit_batch_id;
      const requestDigest = recoveryProof?.model_request_digest || run.failure?.request_digest;
      const records = auditStore.listModelRuns(run.audit_run_id).filter(record =>
        record.status === 'FAILED' && record.audit_batch_id === auditBatchId
        && record.request_digest === requestDigest
        && record.error_code === 'SOURCE_AUDIT_PROVIDER_CALL_FAILED');
      if (records.length !== 1) return null;
      let described;
      let inspected;
      try {
        described = provider.describeRequestIdentity(records[0].request);
        inspected = journal.inspectExplicitRetry(described);
      } catch { return null; }
      return inspected.parent?.attempt_id === failedAttemptId
        ? { run, record: records[0], described, inspected } : null;
    }).filter(Boolean);
    if (selectedRuns.length !== 1) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_PROOF_INVALID');
    }
    const { run, record, described } = selectedRuns[0];
    const auditBatchId = recoveryProof?.audit_batch_id || run.failure?.audit_batch_id;
    const requestDigest = recoveryProof?.model_request_digest || run.failure?.request_digest;
    const batchAlreadyApplied = run.completed_batch_ids.includes(auditBatchId);
    const completed = auditStore.listModelRuns(run.audit_run_id).filter(saved =>
      saved.status === 'COMPLETED' && saved.audit_batch_id === auditBatchId
      && saved.request_digest === requestDigest && saved.raw_response
      && typeof saved.raw_response === 'object' && !Array.isArray(saved.raw_response));
    if (recoveryProof !== null && (record.model_run_id !== recoveryProof.failed_model_run_id
      || !run.batch_ids.includes(auditBatchId)
      || (batchAlreadyApplied && completed.length !== 1))) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_PROOF_INVALID');
    }
    let inspected = journal.inspectExplicitRetry(described);
    if (batchAlreadyApplied) {
      if (inspected.retry_attempt?.state !== 'RECEIVED'
        || typeof provider.revalidateSavedResponse !== 'function') {
        throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_PROOF_INVALID');
      }
      let recoveredResponse;
      try {
        recoveredResponse = await provider.revalidateSavedResponse(record.request, {
          request_digest: described.request_digest,
          journal_attempt_id: inspected.retry_attempt_id, journal_configured: true });
      } catch {
        throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_PROOF_INVALID');
      }
      inspected = journal.inspectExplicitRetry(described);
      const storedComparable = clone(completed[0].raw_response);
      const recoveredComparable = clone(recoveredResponse);
      delete storedComparable.codex_cli_response_reference;
      delete recoveredComparable.codex_cli_response_reference;
      const lineage = run.recovery_lineage || [];
      const index = lineage.findIndex(row => row.state === 'RESERVED'
        && row.failed_provider_attempt_id === failedAttemptId);
      const reservation = lineage[index];
      const completion = lineage[index + 1];
      if (!isDeepStrictEqual(storedComparable, recoveredComparable)
        || index < 0 || completion?.state !== 'COMPLETED'
        || reservation.audit_run_id !== run.audit_run_id
        || reservation.audit_batch_id !== auditBatchId
        || reservation.model_request_digest !== requestDigest
        || reservation.failed_model_run_id !== record.model_run_id
        || reservation.provider_request_digest !== described.request_digest
        || reservation.provider_invocation_digest !== inspected.parent.provider_invocation_digest
        || reservation.retry_attempt_id !== inspected.retry_attempt_id
        || completion.recovery_id !== reservation.recovery_id
        || completion.retry_attempt_id !== inspected.retry_attempt_id
        || inspected.retry_attempt.validations.some(row => row.state === 'REFUSED')
        || !inspected.retry_attempt.validations.some(row => row.state === 'ACCEPTED')) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_PROOF_INVALID');
      }
    }
    return { audit_run_id: run.audit_run_id, audit_batch_id: auditBatchId,
      model_request_digest: record.request_digest,
      failed_model_run_id: record.model_run_id,
      provider_request_digest: described.request_digest,
      provider_invocation: described.provider_invocation,
      provider_invocation_digest: inspected.parent.provider_invocation_digest,
      retry_attempt_id: inspected.retry_attempt_id, journal,
      batch_already_applied: batchAlreadyApplied };
  }

  async function recoverTimedOutAuditOwned(input) {
    if (!exactKeys(input, ['ordinary_analysis_job_id', 'failed_attempt_id',
      'maxTotalReservedCalls'])
      || !/^ordinary-analysis-job:[a-f0-9]{64}$/.test(input.ordinary_analysis_job_id || '')
      || !/^codex-cli-attempt:[a-f0-9]{64}$/.test(input.failed_attempt_id || '')) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_INPUT_INVALID');
    }
    const maximum = reservedCallLimit({ maxTotalReservedCalls: input.maxTotalReservedCalls });
    if (typeof store.recoverExpiredClaim !== 'function' || typeof store.claimAuditRetry !== 'function'
      || (prepareAuditTimeoutRecovery !== null && typeof prepareAuditTimeoutRecovery !== 'function')) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_UNAVAILABLE');
    }
    let state = stateStore.read();
    if (auditRetryStateSchema(state?.schema)
      && (state.job?.ordinary_analysis_job_id !== input.ordinary_analysis_job_id
        || state.audit_timeout_recovery.failed_attempt_id !== input.failed_attempt_id)) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_STATE_INVALID');
    }
    if (auditRetryStateSchema(state?.schema)
      && state.audit_timeout_recovery.kind === 'AUDIT_RETRY') {
      const matches = stateStore.readCompleted().filter(saved =>
        auditRetryStateSchema(saved.schema)
        && ['LEASE_RECONCILIATION', 'PROVIDER_FINALISED_RECONCILIATION']
          .includes(saved.audit_timeout_recovery?.kind)
        && saved.job?.ordinary_analysis_job_id === input.ordinary_analysis_job_id
        && saved.audit_timeout_recovery.failed_attempt_id === input.failed_attempt_id);
      const archive = matches[0];
      const proof = state.audit_timeout_recovery;
      const archived = archive?.audit_timeout_recovery;
      const staticKeys = ['prior_worker_record_sha256', 'recovered_job', 'audit_run_id',
        'audit_batch_id', 'model_request_digest', 'failed_model_run_id', 'failed_attempt_id',
        'retry_attempt_id', 'provider_request_digest', 'provider_invocation_digest',
        'retry_provider_timeout_ms', 'retry_lease_ms'];
      if (matches.length !== 1 || proof.reconciliation_record_sha256 !== archive.record_sha256
        || staticKeys.some(key => !isDeepStrictEqual(proof[key], archived[key]))) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_STATE_INVALID');
      }
    }
    let reconciliation;
    if (state?.schema === WORKER_STATE_SCHEMA && state.phase === 'FINALISED'
      && state.job?.ordinary_analysis_job_id === input.ordinary_analysis_job_id
      && state.job.status === 'RUNNING'
      && state.result?.status === 'RECOVERY_REQUIRED'
      && state.result.version === state.job.version + 1
      && isDeepStrictEqual(state.result.outcome,
        { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' })) {
      const execution = verifyExecution(state);
      const prepareRecovery = prepareAuditTimeoutRecovery || prepareAuditTimeoutRecoveryDefault;
      const selected = auditRecoveryDescriptor(await prepareRecovery({ execution,
        failedAttemptId: input.failed_attempt_id, retryProviderTimeoutMs: 600000,
        retryLeaseMs: 660000 }), input.failed_attempt_id);
      const recovered = await store.readJob(input.ordinary_analysis_job_id);
      if (!recovered || recovered.status !== 'RECOVERY_REQUIRED'
        || recovered.version !== state.job.version + 1 || recovered.claim !== null
        || !isDeepStrictEqual(recovered.request, state.job.request)
        || !isDeepStrictEqual(recovered.outcome,
          { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' })
        || !isDeepStrictEqual(state.result, resultFor('RECOVERY_REQUIRED',
          recovered.outcome, recovered))) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_RECONCILIATION_INVALID');
      }
      const proof = { version: PROVIDER_FINALISED_RETRY_PROOF_VERSION,
        kind: 'PROVIDER_FINALISED_RECONCILIATION',
        reconciliation_origin: 'PROVIDER_TIMEOUT_FINALISED',
        prior_worker_record_sha256: state.record_sha256, reconciliation_record_sha256: null,
        recovered_job: clone(recovered), ...selected.descriptor,
        retry_provider_timeout_ms: 600000, retry_lease_ms: 660000,
        retry_claimed_at: null, retry_initial_lease_expires_at: null };
      state = await persist({ ...state, schema: PROVIDER_FINALISED_RETRY_WORKER_STATE_SCHEMA,
        audit_timeout_recovery: proof }, 'FINALISED', { result: clone(state.result) });
      const archive = acknowledgeOwned(state.result);
      reconciliation = { state, archive, selected };
      state = null;
      await afterStage('AUDIT_RETRY_RECONCILED', clone(reconciliation.state));
    }
    if (auditRetryStateSchema(state?.schema)
      && state.phase === 'FINALISED'
      && ['LEASE_RECONCILIATION', 'PROVIDER_FINALISED_RECONCILIATION']
        .includes(state.audit_timeout_recovery.kind)) {
      const recovered = await store.readJob(input.ordinary_analysis_job_id);
      if (!recovered || !isDeepStrictEqual(recovered,
        state.audit_timeout_recovery.recovered_job)
        || !isDeepStrictEqual(state.result, resultFor('RECOVERY_REQUIRED',
          recovered.outcome, recovered))) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_RECONCILIATION_INVALID');
      }
      const archive = acknowledgeOwned(state.result);
      reconciliation = { state, archive };
      state = null;
      await afterStage('AUDIT_RETRY_RECONCILED', clone(reconciliation.state));
    }
    if (state && !auditRetryStateSchema(state.schema)) {
      if (state.phase !== 'RECOVERY_REQUIRED' || !state.job
        || state.job.ordinary_analysis_job_id !== input.ordinary_analysis_job_id
        || state.result?.outcome?.code !== 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN') {
        throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_STATE_INVALID');
      }
      const execution = verifyExecution(state);
      const prepareRecovery = prepareAuditTimeoutRecovery || prepareAuditTimeoutRecoveryDefault;
      const selected = auditRecoveryDescriptor(await prepareRecovery({
        execution, failedAttemptId: input.failed_attempt_id,
        retryProviderTimeoutMs: 600000, retryLeaseMs: 660000 }), input.failed_attempt_id);
      let recovered = await store.readJob(input.ordinary_analysis_job_id);
      if (recovered?.status === 'RUNNING' && recovered.version === state.job.version
        && isDeepStrictEqual(recovered.request, state.job.request)
        && isDeepStrictEqual(recovered.claim, state.job.claim)) {
        recovered = await store.recoverExpiredClaim({
          ordinary_analysis_job_id: input.ordinary_analysis_job_id,
          expected_version: state.job.version, claim_token: state.claim_intent.claim_token });
      }
      if (!recovered || recovered.status !== 'RECOVERY_REQUIRED'
        || recovered.version !== state.job.version + 1 || recovered.claim !== null
        || !isDeepStrictEqual(recovered.request, state.job.request)
        || !isDeepStrictEqual(recovered.outcome, { code: 'ORDINARY_ANALYSIS_LEASE_EXPIRED' })) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_RECONCILIATION_INVALID');
      }
      const proof = { version: AUDIT_RETRY_PROOF_VERSION, kind: 'LEASE_RECONCILIATION',
        prior_worker_record_sha256: state.record_sha256, reconciliation_record_sha256: null,
        recovered_job: clone(recovered), ...selected.descriptor,
        retry_provider_timeout_ms: 600000, retry_lease_ms: 660000,
        retry_claimed_at: null, retry_initial_lease_expires_at: null };
      const result = resultFor('RECOVERY_REQUIRED', recovered.outcome, recovered);
      state = await persist({ ...state, schema: AUDIT_RETRY_WORKER_STATE_SCHEMA,
        audit_timeout_recovery: proof }, 'FINALISED', { result });
      const archive = acknowledgeOwned(result);
      reconciliation = { state, archive, selected };
      state = null;
      await afterStage('AUDIT_RETRY_RECONCILED', clone(reconciliation.state));
    }
    if (!reconciliation) {
      const matches = stateStore.readCompleted().filter(saved =>
        auditRetryStateSchema(saved.schema)
        && ['LEASE_RECONCILIATION', 'PROVIDER_FINALISED_RECONCILIATION']
          .includes(saved.audit_timeout_recovery?.kind)
        && saved.job?.ordinary_analysis_job_id === input.ordinary_analysis_job_id
        && saved.audit_timeout_recovery.failed_attempt_id === input.failed_attempt_id);
      if (matches.length !== 1) throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_STATE_INVALID');
      const saved = matches[0];
      reconciliation = { state: saved,
        archive: `${stateStore.file}.${saved.record_sha256}.completed` };
    }
    const baseProof = reconciliation.state.audit_timeout_recovery;
    if (!state) state = stateStore.read();
    if (!state) {
      if (inspectOwnedSession().total_durable_reserved_calls >= maximum) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_DURABLE_CALL_LIMIT_REACHED');
      }
      const execution = verifyExecution(reconciliation.state);
      const prepareRecovery = prepareAuditTimeoutRecovery || prepareAuditTimeoutRecoveryDefault;
      const selected = auditRecoveryDescriptor(await prepareRecovery({
        execution, failedAttemptId: input.failed_attempt_id,
        retryProviderTimeoutMs: 600000, retryLeaseMs: 660000,
        recoveryProof: baseProof }), input.failed_attempt_id);
      if (!Object.entries(selected.descriptor).every(([key, value]) => baseProof[key] === value)) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_PROOF_INVALID');
      }
      const claimToken = randomUUID();
      const claimedAt = clock();
      const intent = { claim_token: claimToken, provider_timeout_ms: 600000,
        claimed_at: claimedAt,
        lease_expires_at: new Date(Date.parse(claimedAt) + 660000).toISOString() };
      const proof = { ...baseProof, kind: 'AUDIT_RETRY',
        reconciliation_record_sha256: reconciliation.state.record_sha256,
        retry_claimed_at: claimedAt,
        retry_initial_lease_expires_at: intent.lease_expires_at };
      state = await persist({ schema: baseProof.version === PROVIDER_FINALISED_RETRY_PROOF_VERSION
        ? PROVIDER_FINALISED_RETRY_WORKER_STATE_SCHEMA : AUDIT_RETRY_WORKER_STATE_SCHEMA,
        host_id: hostId, worker_id: workerId, provider_timeout_ms: providerTimeoutMs,
        lease_ms: leaseMs, claim_intent: intent, job: clone(baseProof.recovered_job),
        call: null, recovery: null, continuation: null, audit_timeout_recovery: proof,
        result: null }, 'AUDIT_RETRY_CLAIM_INTENT');
    }
    if (state.phase === 'AUDIT_RETRY_CLAIM_INTENT') {
      const fullClaim = { ...state.claim_intent, worker_id: workerId, host_id: hostId };
      const claimRetry = state.audit_timeout_recovery.reconciliation_origin
        === 'PROVIDER_TIMEOUT_FINALISED'
        ? store.claimProviderUncertainAuditRetry : store.claimAuditRetry;
      if (typeof claimRetry !== 'function') {
        throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_UNAVAILABLE');
      }
      const claimed = await claimRetry({
        ordinary_analysis_job_id: input.ordinary_analysis_job_id,
        expected_version: state.audit_timeout_recovery.recovered_job.version,
        expected_request: state.audit_timeout_recovery.recovered_job.request, claim: fullClaim });
      exactClaim(claimed, state.claim_intent, hostId, workerId);
      await afterClaim(clone(claimed));
      state = await persist(state, 'AUDIT_RETRY_CLAIMED', { job: clone(claimed) });
    }
    if (state.phase === 'FINALISED') return clone(state.result);
    if (state.phase === 'RECOVERY_REQUIRED') return clone(state.result);
    if (state.phase === 'RUNNER_RETURNED') {
      return finish(state, state.result.status, state.result.outcome);
    }
    const execution = verifyExecution(state);
    const prepareRecovery = prepareAuditTimeoutRecovery || prepareAuditTimeoutRecoveryDefault;
    const selected = auditRecoveryDescriptor(await prepareRecovery({
      execution, failedAttemptId: input.failed_attempt_id,
      retryProviderTimeoutMs: 600000, retryLeaseMs: 660000,
      recoveryProof: state.audit_timeout_recovery }), input.failed_attempt_id);
    if (!Object.entries(selected.descriptor).every(([key, value]) =>
      state.audit_timeout_recovery[key] === value)) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_PROOF_INVALID');
    }
    if (selected.retry_attempt !== null && state.phase !== 'CALL_RESERVED') {
      throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_STATE_INVALID');
    }
    if (selected.retry_attempt?.state === 'PENDING'
      || selected.retry_attempt?.state === 'TRANSPORT_FAILED') {
      return finish(state, 'RECOVERY_REQUIRED',
        { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' });
    }
    if (selected.batch_already_applied) {
      if (selected.retry_attempt?.state !== 'RECEIVED') {
        throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_STATE_INVALID');
      }
      const saved = readVerifiedStatus(execution);
      const matches = saved.runs.filter(run => run.source_audit?.audit_run_id
        === state.audit_timeout_recovery.audit_run_id);
      if (matches.length !== 1 || matches[0].processed_source_units !== matches[0].total_source_units
        || !['partial', 'ready'].includes(matches[0].source_audit.status)) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_AUDIT_RETRY_PROOF_INVALID');
      }
      const current = matches[0];
      const runResult = current.source_audit.status === 'ready'
        ? { status: 'ready', analysis_status: 'ready', paused: false,
          analysis_run_id: current.analysis_run_id,
          analysis_snapshot_id: current.analysis_snapshot_id,
          completed_source_units: current.processed_source_units,
          total_source_units: current.total_source_units,
          source_audit: { status: 'ready', candidate_source_audit_id:
            current.source_audit.candidate_source_audit_id } }
        : { status: 'partial', analysis_status: 'ready', paused: true,
          analysis_run_id: current.analysis_run_id,
          analysis_snapshot_id: current.analysis_snapshot_id,
          completed_source_units: current.processed_source_units,
          total_source_units: current.total_source_units,
          source_audit: { status: 'partial' } };
      await afterAnalysis(clone(runResult));
      const terminal = runResult.status === 'ready'
        ? { status: 'READY', outcome: { analysis_run_id: runResult.analysis_run_id,
          analysis_snapshot_id: runResult.analysis_snapshot_id,
          candidate_source_audit_id: runResult.source_audit.candidate_source_audit_id,
          completed_source_units: runResult.completed_source_units,
          total_source_units: runResult.total_source_units } }
        : { status: 'PAUSED', outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE',
          completed_source_units: runResult.completed_source_units,
          total_source_units: runResult.total_source_units } };
      state = await persist(state, 'RUNNER_RETURNED', { result: terminal });
      return finish(state, terminal.status, terminal.outcome);
    }
    if (state.phase === 'AUDIT_RETRY_CLAIMED') {
      const versionBeforeAlignment = state.job.version;
      state = await alignRenewedClaim(state);
      if (state.job.version === versionBeforeAlignment) {
        const renewed = await coordinator.renew({
          ordinary_analysis_job_id: state.job.ordinary_analysis_job_id,
          version: state.job.version, claim_token: state.claim_intent.claim_token,
          lease_ms: 660000 });
        await afterRenew(clone(renewed.job));
        state = await persist(state, 'AUDIT_RETRY_CLAIMED', { job: clone(renewed.job),
          claim_intent: { ...state.claim_intent,
            lease_expires_at: renewed.job.claim.lease_expires_at } });
      }
    }
    const controller = new AbortController();
    const delay = Date.parse(state.claim_intent.lease_expires_at) - Date.parse(clock()) - ABORT_MARGIN_MS;
    if (delay <= 0) return localRecovery(state, 'ORDINARY_ANALYSIS_LEASE_EXPIRED');
    const timer = setTimeout(() => controller.abort(), delay);
    let reservedState = state;
    let calls = 0;
    const provider = createProvider({ ...ordinaryAnalysisRuntimeProviderOptions(execution), timeoutMs: 600000,
      journal: selected.journal, signal: controller.signal });
    if (!isDeepStrictEqual(provider.durableInvocationIdentity, execution.durable_invocation_identity)) {
      clearTimeout(timer);
      throw new Error('ORDINARY_ANALYSIS_WORKER_BINDING_DRIFT');
    }
    const guardedProvider = { ...provider };
    for (const key of ['liveCallCount', 'replayCallCount']) {
      if (typeof provider[key] === 'number') {
        Object.defineProperty(guardedProvider, key,
          { enumerable: true, get: () => provider[key] });
      }
    }
    guardedProvider.complete = async request => {
      if (calls >= 1) throw new Error('ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN');
      calls += 1;
      verifyExecution(reservedState);
      if (reservedState.phase !== 'CALL_RESERVED') {
        if (inspectOwnedSession().total_durable_reserved_calls >= maximum) {
          throw new Error('ORDINARY_ANALYSIS_WORKER_DURABLE_CALL_LIMIT_REACHED');
        }
        reservedState = await persist(reservedState, 'CALL_RESERVED', { call: {
          durable_invocation_identity: clone(provider.durableInvocationIdentity), reserved_calls: 1 } });
      }
      const response = await provider.complete(request);
      await ownership(reservedState);
      return response;
    };
    let runResult;
    try {
      runResult = await runAnalysis({ directory: execution.directory,
        expectedCombinedSourceBundleId: state.job.request.binding.combined_source_bundle_id || null,
        extractionProfile: execution.extraction_profile,
        ...(Object.hasOwn(execution, 'extraction_prompt_version')
          ? { extractionPromptVersion: execution.extraction_prompt_version } : {}),
        ...(execution.role_source_selection?.persistent_source_evidence
          ? { persistentSourceEvidence: execution.role_source_selection.persistent_source_evidence } : {}),
        ...(Object.hasOwn(execution,'candidate_proof_processing')?{candidateProofProcessing:execution.candidate_proof_processing}:{}),
        sourceAuditProfile: execution.source_audit_profile, provider: guardedProvider,
        maxModelCalls: 1, sourceAuditRecovery: { journal: selected.journal,
          failed_attempt_id: input.failed_attempt_id }, signal: controller.signal });
    } catch (error) {
      clearTimeout(timer);
      if (/DURABLE_CALL_LIMIT/.test(error.message || '')) throw error;
      if (/BINDING_DRIFT|SOURCE_BINDING_MISMATCH/.test(error.message || '')) {
        return finish(reservedState, 'FAILED', { code: 'ORDINARY_ANALYSIS_BINDING_DRIFT' });
      }
      return finish(reservedState, 'RECOVERY_REQUIRED',
        { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' });
    }
    clearTimeout(timer);
    await afterAnalysis(clone(runResult));
    try { verifyExecution(reservedState); } catch {
      return finish(reservedState, 'FAILED', { code: 'ORDINARY_ANALYSIS_BINDING_DRIFT' });
    }
    let terminal;
    if (runResult.status === 'ready' && runResult.source_audit?.status === 'ready') {
      terminal = { status: 'READY', outcome: { analysis_run_id: runResult.analysis_run_id,
        analysis_snapshot_id: runResult.analysis_snapshot_id,
        candidate_source_audit_id: runResult.source_audit.candidate_source_audit_id,
        completed_source_units: runResult.completed_source_units,
        total_source_units: runResult.total_source_units } };
    } else if (runResult.paused === true) {
      terminal = { status: 'PAUSED', outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE',
        completed_source_units: runResult.completed_source_units,
        total_source_units: runResult.total_source_units } };
    } else terminal = { status: 'RECOVERY_REQUIRED',
      outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' } };
    state = await persist(reservedState, 'RUNNER_RETURNED', { result: terminal });
    return finish(state, terminal.status, terminal.outcome);
  }

  async function recoverTimedOutAudit(input) {
    const owner = stateStore.acquireLock();
    try { return await recoverTimedOutAuditOwned(input); } finally { stateStore.releaseLock(owner); }
  }

  async function canRunWithoutReservationOwned() {
    const current = stateStore.read();
    if (current !== null) {
      return ['PRE_AUDIT_CHECKPOINT_RESERVED', 'RUNNER_RETURNED', 'FINALISED']
        .includes(current.phase);
    }
    if (typeof store.readJobSuccessor === 'function') {
      const failed = stateStore.readCompleted().filter(saved => saved.phase === 'FINALISED'
        && saved.result?.status === 'FAILED' && saved.job !== null).reverse();
      for (const saved of failed) {
        try {
          const parent = await store.readJob(saved.result.ordinary_analysis_job_id);
          const retry = await store.readJobSuccessor(saved.result.ordinary_analysis_job_id);
          if (!parent || !retry || !['QUEUED', 'PAUSED'].includes(retry.status)
            || retry.request.public.retry_of_job_id !== parent.ordinary_analysis_job_id) continue;
          const execution = verifyExecution({ job: retry, call: null });
          const verifiedStatus = readVerifiedStatus(execution);
          const completeRuns = verifiedStatus.runs.filter(run => run.saved_status === 'ready'
            && run.processed_source_units === run.total_source_units
            && run.source_audit?.status !== 'ready');
          if (completeRuns.length !== 1) continue;
          preparePreAuditCheckpoint({ directory: execution.directory, parent, retry,
            binding: retry.request.binding,
            verifiedSourceBundleId: execution.verified_source_bundle_id, verifiedStatus });
          return true;
        } catch {}
      }
    }
    if (typeof store.listHostJobs !== 'function') return false;
    try {
      const statuses = ['QUEUED', 'PAUSED'];
      const pages = await Promise.all(statuses.map(status =>
        store.listHostJobs({ host_id: hostId, status, after_job_id: null, limit: 2 })));
      if (pages.some((page, index) => !exactKeys(page, ['jobs', 'next_after_job_id'])
        || !Array.isArray(page.jobs) || page.jobs.length > 2
        || page.next_after_job_id !== null || page.jobs.some(job => job?.status !== statuses[index]
          || job.request?.binding?.host_id !== hostId))) return false;
      const eligible = pages.flatMap(page => page.jobs);
      if (eligible.length !== 1 || eligible[0]?.status !== 'QUEUED') return false;
      const job = eligible[0];
      assertOrdinaryAnalysisJob(job);
      if (job.request.binding.host_id !== hostId) return false;
      const execution = verifyExecution({ job, call: null });
      const verifiedStatus = readVerifiedStatus(execution);
      const ready = verifiedStatus.writer_lock_present === false
        && !verifiedStatus.runs.some(run => run.saved_status === 'running')
        && verifiedStatus.source_bundle_id === execution.verified_source_bundle_id
        && (verifiedStatus.combined_source_bundle_id || null)
          === (execution.verified_combined_source_bundle_id || null)
        ? verifiedStatus.runs.filter(run => run.saved_status === 'ready'
          && run.processed_source_units === run.total_source_units
          && run.source_audit?.status === 'ready'
          && /^candidate-source-audit:[a-f0-9]{64}$/.test(
            run.source_audit.candidate_source_audit_id || '')) : [];
      if (ready.length !== 1) return false;
      const analysisStore = createFilePhase1AStore({
        directory: path.join(execution.directory, 'analysis'), readOnly: true });
      const saved = analysisStore.getRun(ready[0].analysis_run_id);
      return saved?.status === 'ready'
        && saved.analysis_snapshot_id === ready[0].analysis_snapshot_id
        && isDeepStrictEqual(saved.extraction_profile, execution.extraction_profile);
    } catch {}
    return false;
  }

  function inspectOwnedSession() {
    const current = stateStore.read();
    const completed = stateStore.readCompleted();
    const lifecycles = new Map();
    for (const state of completed) {
      const sameLeaseMargin = state.lease_ms - state.provider_timeout_ms
        === leaseMs - providerTimeoutMs;
      if (state.host_id !== hostId || state.worker_id !== workerId
        || state.provider_timeout_ms > providerTimeoutMs || !sameLeaseMargin) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_ARCHIVE_BINDING_MISMATCH');
      }
      const claimToken = state.claim_intent.claim_token;
      const prior = lifecycles.get(claimToken);
      if (prior && prior.record_sha256 !== state.record_sha256) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_ARCHIVE_CONFLICT');
      }
      lifecycles.set(claimToken, state);
    }
    if (current) {
      if (current.host_id !== hostId || current.worker_id !== workerId
        || current.provider_timeout_ms !== providerTimeoutMs || current.lease_ms !== leaseMs) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_ARCHIVE_BINDING_MISMATCH');
      }
      const claimToken = current.claim_intent.claim_token;
      const prior = lifecycles.get(claimToken);
      if (prior && prior.record_sha256 !== current.record_sha256) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_ARCHIVE_CONFLICT');
      }
      lifecycles.set(claimToken, current);
    }
    const totalReserved = [...lifecycles.values()].reduce((total, state) =>
      total + (state.call?.reserved_calls || 0), 0);
    return {
      phase: current?.phase || null,
      terminal_result: clone(current?.result || null),
      active_record_reserved_call: current?.call?.reserved_calls === 1,
      total_durable_reserved_calls: totalReserved
    };
  }

  async function withExclusiveSession(callback) {
    if (typeof callback !== 'function') {
      throw new Error('ORDINARY_ANALYSIS_WORKER_SESSION_CALLBACK_REQUIRED');
    }
    const owner = stateStore.acquireLock();
    let active = true;
    let retainLock = false;
    let sourceGuardId = null;
    let operationActive = false;
    let inFlight = null;
    function assertActive() {
      if (!active) throw new Error('ORDINARY_ANALYSIS_WORKER_SESSION_CLOSED');
      if (retainLock) throw new Error('ORDINARY_ANALYSIS_WORKER_SOURCE_CAPTURE_QUARANTINED');
      if (operationActive) throw new Error('ORDINARY_ANALYSIS_WORKER_SESSION_OPERATION_ACTIVE');
    }
    function asyncOperation(operation) {
      try { assertActive(); } catch (error) { return Promise.reject(error); }
      operationActive = true;
      inFlight = Promise.resolve().then(operation).finally(() => { operationActive = false; });
      inFlight.catch(() => {});
      return inFlight;
    }
    function syncOperation(operation) {
      assertActive();
      operationActive = true;
      try { return operation(); } finally { operationActive = false; }
    }
    const session = Object.freeze({
      canRunWithoutReservation: () => asyncOperation(canRunWithoutReservationOwned),
      runOneIteration: options => asyncOperation(() => runOwnedIteration(options)),
      acknowledgeFinalised: expected => syncOperation(() => acknowledgeOwned(expected)),
      recoverExpiredHostClaim: () => asyncOperation(recoverExpiredHostClaimOwned),
      beginSourceCapture: () => syncOperation(() => {
        if (sourceGuardId !== null) throw new Error('ORDINARY_ANALYSIS_WORKER_SOURCE_CAPTURE_ACTIVE');
        sourceGuardId = stateStore.beginSourceCapture();
      }),
      completeSourceCapture: () => syncOperation(() => {
        if (sourceGuardId === null) throw new Error('ORDINARY_ANALYSIS_WORKER_SOURCE_CAPTURE_INACTIVE');
        stateStore.completeSourceCapture(sourceGuardId);
        sourceGuardId = null;
      }),
      quarantineSourceCapture: () => syncOperation(() => {
        if (sourceGuardId === null) stateStore.quarantineLock(owner);
        retainLock = true;
      }),
      inspect: () => syncOperation(inspectOwnedSession)
    });
    let value;
    let callbackError = null;
    let callbackFailed = false;
    try { value = await callback(session); } catch (error) { callbackFailed = true; callbackError = error; }
    const detached = operationActive;
    let operationError = null;
    if (detached) {
      active = false;
      try { await inFlight; } catch (error) { operationError = error; }
    }
    try {
      if (callbackFailed) throw callbackError;
      if (detached) {
        const error = new Error('ORDINARY_ANALYSIS_WORKER_SESSION_OPERATION_DETACHED');
        if (operationError) error.cause = operationError;
        throw error;
      }
      return value;
    } finally {
      active = false;
      stateStore.releaseLock(owner);
    }
  }

  return { acknowledgeFinalised, recoverExpiredHostClaim, recoverTimedOutAudit, runOneIteration,
    stateFile: stateStore.file, withExclusiveSession };
}

function ordinaryAnalysisRuntimeProviderOptions(execution) {
  const options = execution.provider_options || {};
  const cli = require('./codex-cli-model-provider');
  if (execution.extraction_profile?.process_contract_version === 'storylines-process-extraction/2.14.0'
    && options.parserVersion !== cli.RESPONSE_PARSER_VERSION_V1_2) throw new Error('ORDINARY_ANALYSIS_PARSER_POLICY_INVALID');
  if (options.parserVersion !== cli.RESPONSE_PARSER_VERSION_V1_2) return options;
  if (![require('./phase2-recent-meeting-occurrence-profile').RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE,
    require('./phase2-dedicated-meeting-owner-profile').DEDICATED_MEETING_OWNER_PROCESS_PROFILE]
    .some(profile => isDeepStrictEqual(execution.extraction_profile, profile))
    || execution.extraction_prompt_version !== '1.5.0'
    || execution.assessment_partition !== 'DEVELOPMENT'
    || Object.hasOwn(options, 'responseParser')) throw new Error('ORDINARY_ANALYSIS_PARSER_POLICY_INVALID');
  return { ...options, responseParser: cli.parseCodexJsonLinesV1_2 };
}

module.exports = { AUDIT_RETRY_WORKER_STATE_SCHEMA, LOCAL_ANALYSIS_RUNNER_VERSION, WORKER_STATE_SCHEMA,
  ordinaryAnalysisRuntimeProviderOptions,
  createOrdinaryAnalysisWorker, ordinaryAnalysisProfileIdentity,
  ordinaryAnalysisProviderSettingsDigest, isHistoricalParserBinding };
