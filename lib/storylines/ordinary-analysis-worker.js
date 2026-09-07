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
const { loadLocalSourceBundle } = require('./local-source-bundle');
const { readLocalStorylineStatus, runLocalStorylineAnalysis }
  = require('./local-analysis-runner');
const { getProcessProfileDefinition } = require('./process-profile-runtime');
const { assertCandidateSourceAuditProfile, assertCandidateSourceAuditSnapshotProfile }
  = require('./phase1c-candidate-source-audit');
const { RESPONSE_PARSER_VERSION, createCodexCliModelProvider, createCodexCliTransport }
  = require('./codex-cli-model-provider');
const { createFileCodexCliResponseJournal } = require('./codex-cli-response-journal');
const { createSavedResponseAppliedCheckpoint, inspectSavedResponseRecovery,
  prepareSavedResponseRecovery, verifyAppliedSavedResponse,
  verifySavedResponseAppliedCheckpoint, verifySavedResponseRecoveryProof }
  = require('./ordinary-analysis-saved-response-recovery');
const { prepareCompletedExtractionCheckpoint, verifyAppliedCompletedExtractionCheckpoint,
  verifyCompletedExtractionCheckpoint }
  = require('./ordinary-analysis-pre-audit-checkpoint');

const LEGACY_WORKER_STATE_SCHEMA = 'storylines-ordinary-analysis-worker-state/1.0.0';
const PRIOR_WORKER_STATE_SCHEMA = 'storylines-ordinary-analysis-worker-state/1.1.0';
const WORKER_STATE_SCHEMA = 'storylines-ordinary-analysis-worker-state/1.2.0';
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
    && checkpoint.version === 'storylines-ordinary-analysis-pre-audit-checkpoint/1.0.0'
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

function assertWorkerState(state) {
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
    const owner = crypto.randomUUID();
    let descriptor;
    try { descriptor = fs.openSync(lockFile, 'wx', 0o600); } catch (error) {
      if (error.code === 'EEXIST') throw new Error('ORDINARY_ANALYSIS_WORKER_LOCK_ACTIVE');
      throw error;
    }
    try {
      fs.writeFileSync(descriptor, JSON.stringify({ owner, pid: process.pid }), 'utf8');
      fs.fsyncSync(descriptor);
    } finally { fs.closeSync(descriptor); }
    const parent = fs.openSync(parentDirectory, 'r');
    try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
    return owner;
  }
  function releaseLock(owner) {
    const metadata = fs.lstatSync(lockFile);
    if (metadata.isSymbolicLink() || !metadata.isFile() || (metadata.mode & 0o077) !== 0
      || metadata.size > 1024) throw new Error('ORDINARY_ANALYSIS_WORKER_LOCK_UNSAFE');
    const saved = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    if (saved.owner !== owner || saved.pid !== process.pid) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_LOCK_OWNERSHIP_MISMATCH');
    }
    fs.unlinkSync(lockFile);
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
  return { file, acquireLock, read, readCompleted, releaseLock, write };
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
    const bundle = loadLocalSourceBundle({ directory: execution.directory }).bundle;
    const binding = state.job.request.binding;
    const hasAssessmentPartition = Object.hasOwn(execution, 'assessment_partition');
    if (hasAssessmentPartition
      && !['DEVELOPMENT', 'EVALUATION'].includes(execution.assessment_partition)) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_BINDING_DRIFT');
    }
    const expected = { host_id: hostId, source_bundle_id: bundle.bundle_id,
      extraction_profile_identity: ordinaryAnalysisProfileIdentity(execution.extraction_profile),
      source_audit_profile_identity: ordinaryAnalysisProfileIdentity(execution.source_audit_profile),
      runner_version: execution.runner_version,
      provider_settings_digest: ordinaryAnalysisProviderSettingsDigest(
        execution.durable_invocation_identity, execution.provider_options),
      ...(hasAssessmentPartition
        ? { assessment_partition: execution.assessment_partition } : {}) };
    const currentBinding = isDeepStrictEqual(binding, expected);
    const recoveryCompatibleBinding = Boolean(state.job.request.public.retry_of_job_id)
      && isHistoricalParserBinding(binding.provider_settings_digest,
        execution.durable_invocation_identity, execution.provider_options)
      && isDeepStrictEqual({ ...binding, provider_settings_digest: expected.provider_settings_digest }, expected);
    if (!currentBinding && !recoveryCompatibleBinding) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_BINDING_DRIFT');
    }
    if (state.call && !isDeepStrictEqual(state.call.durable_invocation_identity,
      execution.durable_invocation_identity)) throw new Error('ORDINARY_ANALYSIS_WORKER_BINDING_DRIFT');
    return { ...execution, verified_source_bundle_id: bundle.bundle_id };
  }

  async function runOwnedIteration(options) {
    const maxTotalReservedCalls = reservedCallLimit(options);
    let state = stateStore.read();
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
          const verifiedStatus = readStatus({ directory: execution.directory,
            sourceAuditProfile: execution.source_audit_profile });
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
          const verifiedStatus = readStatus({ directory: execution.directory,
            sourceAuditProfile: execution.source_audit_profile });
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
          const provider = createProvider({ ...(execution.provider_options || {}),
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
        const verifiedStatus = readStatus({ directory: execution.directory,
          sourceAuditProfile: execution.source_audit_profile });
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
      status = readStatus({ directory: execution.directory,
        sourceAuditProfile: execution.source_audit_profile });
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
      provider = createProvider({ ...(execution.provider_options || {}),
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
        extractionProfile: execution.extraction_profile,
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
      return finish(reservedState, 'FAILED', { code: 'ORDINARY_ANALYSIS_RUN_FAILED' });
    }
    clearTimeout(timer);
    await afterAnalysis(clone(runResult));
    if (preReservationError) throw preReservationError;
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
        const saved = readStatus({ directory: execution.directory,
          sourceAuditProfile: execution.source_audit_profile });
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

  async function canRunWithoutReservationOwned() {
    const current = stateStore.read();
    if (current !== null) {
      return ['PRE_AUDIT_CHECKPOINT_RESERVED', 'RUNNER_RETURNED', 'FINALISED']
        .includes(current.phase);
    }
    if (typeof store.readJobSuccessor !== 'function') return false;
    const failed = stateStore.readCompleted().filter(saved => saved.phase === 'FINALISED'
      && saved.result?.status === 'FAILED' && saved.job !== null).reverse();
    for (const saved of failed) {
      try {
        const parent = await store.readJob(saved.result.ordinary_analysis_job_id);
        const retry = await store.readJobSuccessor(saved.result.ordinary_analysis_job_id);
        if (!parent || !retry || !['QUEUED', 'PAUSED'].includes(retry.status)
          || retry.request.public.retry_of_job_id !== parent.ordinary_analysis_job_id) continue;
        const execution = verifyExecution({ job: retry, call: null });
        const verifiedStatus = readStatus({ directory: execution.directory,
          sourceAuditProfile: execution.source_audit_profile });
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
    return false;
  }

  function inspectOwnedSession() {
    const current = stateStore.read();
    const completed = stateStore.readCompleted();
    const lifecycles = new Map();
    for (const state of [...completed, ...(current ? [current] : [])]) {
      if (state.host_id !== hostId || state.worker_id !== workerId
        || state.provider_timeout_ms !== providerTimeoutMs || state.lease_ms !== leaseMs) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_ARCHIVE_BINDING_MISMATCH');
      }
      const claimToken = state.claim_intent.claim_token;
      const prior = lifecycles.get(claimToken);
      if (prior && prior.record_sha256 !== state.record_sha256) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_ARCHIVE_CONFLICT');
      }
      lifecycles.set(claimToken, state);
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
      quarantineSourceCapture: () => syncOperation(() => { retainLock = true; }),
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
      if (!retainLock) stateStore.releaseLock(owner);
    }
  }

  return { acknowledgeFinalised, recoverExpiredHostClaim, runOneIteration,
    stateFile: stateStore.file, withExclusiveSession };
}

module.exports = { LOCAL_ANALYSIS_RUNNER_VERSION, WORKER_STATE_SCHEMA,
  createOrdinaryAnalysisWorker, ordinaryAnalysisProfileIdentity,
  ordinaryAnalysisProviderSettingsDigest, isHistoricalParserBinding };
