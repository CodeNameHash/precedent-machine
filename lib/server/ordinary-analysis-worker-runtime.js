'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { createClient } = require('@supabase/supabase-js');
const { createCodexCliModelProvider } = require('../storylines/codex-cli-model-provider');
const { loadLocalSourceBundle } = require('../storylines/local-source-bundle');
const { LOCAL_ANALYSIS_RUNNER_VERSION, ordinaryAnalysisProfileIdentity,
  ordinaryAnalysisProviderSettingsDigest, isHistoricalParserBinding,
  createOrdinaryAnalysisWorker }
  = require('../storylines/ordinary-analysis-worker');
const { createOrdinaryAnalysisSelectionCatalogue }
  = require('./ordinary-analysis-job-runtime');
const { resolveOrdinaryAnalysisProfiles }
  = require('./ordinary-analysis-profile-resolver');
const { createSupabaseOrdinaryAnalysisJobStore, loadOrdinaryAnalysisJobStoreConfig }
  = require('./ordinary-analysis-job-store');
const { createFileCandidateSourceAuditStore }
  = require('../storylines/phase1c-candidate-source-audit-store');
const { createFileCodexCliResponseJournal }
  = require('../storylines/codex-cli-response-journal');
const { modelRequestDigest } = require('../storylines/phase1a-model-provider');
const { contentId } = require('../storylines/phase0-analysis');
const { createAuditRecoveryTerminalisationProof, validateAuditRecoveryTerminalisation }
  = require('../storylines/ordinary-analysis-audit-recovery-terminalisation');

const SAFE_NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const ROW_KEYS = Object.freeze(['selection_key', 'directory', 'extraction_profile_key',
  'source_audit_profile_key', 'binary_path', 'codex_home', 'model', 'reasoning_effort',
  'max_input_bytes', 'max_stdout_bytes', 'max_stderr_bytes', 'assessment_partition']);
const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const ATTEMPT_ID = /^codex-cli-attempt:[a-f0-9]{64}$/;
const STATE_LIMIT = 512 * 1024;

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}

function sha256(value) {
  return crypto.createHash('sha256').update(Buffer.isBuffer(value) ? value
    : typeof value === 'string' ? value : JSON.stringify(stable(value))).digest('hex');
}

function readPrivateJson(file, maximum = STATE_LIMIT) {
  const before = fs.lstatSync(file);
  if (!before.isFile() || before.isSymbolicLink() || (before.mode & 0o077) !== 0
    || before.size < 2 || before.size > maximum) {
    throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_EVIDENCE_INVALID');
  }
  const descriptor = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW
    | fs.constants.O_NONBLOCK);
  try {
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino
      || opened.size !== before.size || opened.mode !== before.mode) {
      throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_EVIDENCE_INVALID');
    }
    const bytes = Buffer.alloc(opened.size + 1);
    const count = fs.readSync(descriptor, bytes, 0, bytes.length, 0);
    const closedOver = fs.fstatSync(descriptor);
    const after = fs.lstatSync(file);
    if (count !== opened.size || after.dev !== before.dev || after.ino !== before.ino
      || after.size !== before.size || after.mode !== before.mode
      || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs
      || closedOver.dev !== opened.dev || closedOver.ino !== opened.ino
      || closedOver.size !== opened.size || closedOver.mode !== opened.mode
      || closedOver.mtimeMs !== opened.mtimeMs || closedOver.ctimeMs !== opened.ctimeMs) {
      throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_EVIDENCE_INVALID');
    }
    const selected = bytes.subarray(0, count);
    let value;
    try { value = JSON.parse(selected.toString('utf8')); } catch {
      throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_EVIDENCE_INVALID');
    }
    if (!Buffer.from(`${JSON.stringify(value)}\n`, 'utf8').equals(selected)) {
      throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_EVIDENCE_INVALID');
    }
    return { value, file_sha256: sha256(selected), bytes: selected };
  } finally { fs.closeSync(descriptor); }
}

function journalAttempt(record, fileSha256, retry = false) {
  const failure = record?.transport_failure;
  if (record?.state !== 'TRANSPORT_FAILED' || failure?.failure_code !== 'CODEX_CLI_TIMEOUT'
    || failure.exit_signal !== 'SIGTERM' || failure.final_response_state !== 'MISSING'
    || failure.final_response !== null || record.response !== null
    || !Array.isArray(record.validations) || record.validations.length !== 0
    || !/^[a-f0-9]{64}$/.test(record.record_sha256 || '')) {
    throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_EVIDENCE_INVALID');
  }
  return { attempt_id: record.attempt_id,
    ...(retry ? { retry_of_attempt_id: record.retry_of_attempt_id } : {}),
    journal_record_sha256: record.record_sha256, journal_file_sha256: fileSha256,
    state: record.state, failure_code: failure.failure_code, exit_signal: failure.exit_signal,
    final_response_state: failure.final_response_state };
}

function stateRecord(file, expectedJobId) {
  const opened = readPrivateJson(file);
  const state = opened.value;
  const { record_sha256: recordSha256, ...body } = state || {};
  if (!['storylines-ordinary-analysis-worker-state/1.3.0',
    'storylines-ordinary-analysis-worker-state/1.4.0'].includes(state?.schema)
    || state.phase !== 'FINALISED' || state.job?.ordinary_analysis_job_id !== expectedJobId
    || state.job.status !== 'RUNNING' || state.result?.ordinary_analysis_job_id !== expectedJobId
    || state.result.status !== 'RECOVERY_REQUIRED'
    || state.result.version !== state.job.version + 1
    || !isDeepStrictEqual(state.result.outcome,
      { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' })
    || !/^[a-f0-9]{64}$/.test(recordSha256 || '') || recordSha256 !== sha256(body)
    || state.audit_timeout_recovery?.kind !== 'AUDIT_RETRY'
    || (state.schema === 'storylines-ordinary-analysis-worker-state/1.3.0'
      && (state.audit_timeout_recovery.version
        !== 'storylines-ordinary-analysis-audit-timeout-recovery/1.0.0'
        || Object.hasOwn(state.audit_timeout_recovery, 'reconciliation_origin')))
    || (state.schema === 'storylines-ordinary-analysis-worker-state/1.4.0'
      && (state.audit_timeout_recovery.version
        !== 'storylines-ordinary-analysis-audit-timeout-recovery/1.1.0'
        || state.audit_timeout_recovery.reconciliation_origin
          !== 'PROVIDER_TIMEOUT_FINALISED'))) {
    throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_EVIDENCE_INVALID');
  }
  return { state, file, file_sha256: opened.file_sha256 };
}

function selectedStateRecord(stateFile, input) {
  const directory = path.dirname(stateFile);
  const active = fs.existsSync(stateFile) ? readPrivateJson(stateFile).value : null;
  const matches = value => value?.job?.ordinary_analysis_job_id === input.ordinary_analysis_job_id
    && value.result?.version === input.expected_job_version
    && value.audit_timeout_recovery?.kind === 'AUDIT_RETRY'
    && value.audit_timeout_recovery.failed_attempt_id === input.original_attempt_id
    && value.audit_timeout_recovery.retry_attempt_id === input.retry_attempt_id;
  const activeIsTarget = matches(active);
  const archivePattern = /^ordinary-analysis-worker-state\.json\.([a-f0-9]{64})\.completed$/;
  const archives = fs.readdirSync(directory).filter(name => archivePattern.test(name)).map(name => {
    const file = path.join(directory, name);
    const raw = readPrivateJson(file);
    return { file, raw, name, match: archivePattern.exec(name) };
  }).filter(row => matches(row.raw.value));
  if ((activeIsTarget ? 1 : 0) + archives.length !== 1) {
    throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_EVIDENCE_INVALID');
  }
  const selected = activeIsTarget
    ? stateRecord(stateFile, input.ordinary_analysis_job_id)
    : stateRecord(archives[0].file, input.ordinary_analysis_job_id);
  if (!activeIsTarget && archives[0].match[1] !== selected.state.record_sha256) {
    throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_EVIDENCE_INVALID');
  }
  return { ...selected, active: activeIsTarget,
    unrelated_active_bytes: !activeIsTarget && fs.existsSync(stateFile)
      ? readPrivateJson(stateFile).bytes : null };
}

function prepareTerminalisationProof({ stateFile, executionCatalogue, sessionState, input }) {
  const selected = selectedStateRecord(stateFile, input);
  const state = selected.state;
  if (state.result.version !== input.expected_job_version
    || state.audit_timeout_recovery.failed_attempt_id !== input.original_attempt_id
    || state.audit_timeout_recovery.retry_attempt_id !== input.retry_attempt_id
    || (selected.active && (sessionState.phase !== 'FINALISED'
      || sessionState.total_durable_reserved_calls !== input.expected_durable_reserved_calls
      || !isDeepStrictEqual(sessionState.terminal_result, state.result)))) {
    throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_EVIDENCE_INVALID');
  }
  const execution = executionCatalogue.resolve(state.job.request.public.selection_key);
  const bound = executionCatalogue.bindingFor(state.job.request.public.selection_key);
  if (!execution || typeof execution.directory !== 'string' || !path.isAbsolute(execution.directory)
    || !isDeepStrictEqual(bound, state.job.request.binding)) {
    throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_EVIDENCE_INVALID');
  }
  const recovery = state.audit_timeout_recovery;
  const auditStore = createFileCandidateSourceAuditStore({
    directory: path.join(execution.directory, 'analysis'), readOnly: true });
  const run = auditStore.getRun(recovery.audit_run_id);
  const models = auditStore.listModelRuns(recovery.audit_run_id);
  const failed = models.filter(row => row.model_run_id === recovery.failed_model_run_id
    && row.status === 'FAILED' && row.audit_batch_id === recovery.audit_batch_id
    && row.request_digest === recovery.model_request_digest
    && row.error_code === 'SOURCE_AUDIT_PROVIDER_CALL_FAILED');
  const reserved = (run?.recovery_lineage || []).filter(row => row.state === 'RESERVED'
    && row.audit_run_id === recovery.audit_run_id
    && row.audit_batch_id === recovery.audit_batch_id
    && row.model_request_digest === recovery.model_request_digest
    && row.failed_model_run_id === recovery.failed_model_run_id
    && row.failed_provider_attempt_id === input.original_attempt_id
    && row.retry_attempt_id === input.retry_attempt_id
    && row.provider_request_digest === recovery.provider_request_digest
    && row.provider_invocation_digest === recovery.provider_invocation_digest);
  const runBinding = run && { contract_version: run.contract_version,
    base_analysis_snapshot_id: run.base_analysis_snapshot_id,
    base_analysis_snapshot_digest: run.base_analysis_snapshot_digest,
    profile: run.profile, prompt: run.prompt, target_scope: run.target_scope };
  const runIdentity = run && { idempotency_key: run.idempotency_key, ...runBinding,
    binding_digest: run.binding_digest };
  const selectedModel = failed[0];
  const { model_run_id: omittedModelId, ...modelBody } = selectedModel || {};
  const reservation = reserved[0];
  const { recovery_event_id: omittedEventId, ...reservationBody } = reservation || {};
  const recoveryIdentity = reservation && Object.fromEntries(Object.entries(reservationBody)
    .filter(([key]) => !['recovery_id', 'state', 'reserved_at'].includes(key)));
  if (run?.status !== 'failed' || run.failure?.code !== 'SOURCE_AUDIT_PROVIDER_CALL_FAILED'
    || run.failure?.audit_batch_id !== recovery.audit_batch_id
    || run.failure?.request_digest !== recovery.model_request_digest || failed.length !== 1
    || models.filter(row => row.audit_batch_id === recovery.audit_batch_id).length !== 1
    || models.some(row => row.status === 'COMPLETED'
      && row.audit_batch_id === recovery.audit_batch_id)
    || !Array.isArray(run.recovery_lineage) || run.recovery_lineage.length !== 1
    || reserved.length !== 1
    || !Number.isSafeInteger(reservation?.failed_run_version)
    || run.version !== reservation.failed_run_version + 1
    || (run.recovery_lineage || []).some(row => row.state === 'COMPLETED'
      && row.retry_attempt_id === input.retry_attempt_id)
    || !isDeepStrictEqual(ordinaryAnalysisProfileIdentity(run.profile),
      state.job.request.binding.source_audit_profile_identity)
    || run.binding_digest !== contentId('candidate-source-audit-run-binding', runBinding)
    || run.audit_run_id !== contentId('candidate-source-audit-run', runIdentity)
    || selectedModel.request_digest !== modelRequestDigest(selectedModel.request)
    || selectedModel.model_run_id !== contentId('candidate-source-audit-model-run', modelBody)
    || reservation.schema !== 'storylines-candidate-source-audit-recovery/1.0.0'
    || reservation.recovery_id !== contentId('candidate-source-audit-recovery', recoveryIdentity)
    || reservation.recovery_event_id
      !== contentId('candidate-source-audit-recovery-event', reservationBody)) {
    throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_EVIDENCE_INVALID');
  }
  const journalDirectory = path.join(execution.directory, 'cli-responses');
  const attemptFile = attemptId => path.join(journalDirectory,
    `${attemptId.slice('codex-cli-attempt:'.length)}.json`);
  const originalFile = readPrivateJson(attemptFile(input.original_attempt_id), 3 * 1024 * 1024);
  const journal = createFileCodexCliResponseJournal({ directory: journalDirectory,
    retryFailedAttemptId: input.original_attempt_id });
  const inspected = journal.inspectExplicitRetry({ request_digest: recovery.provider_request_digest,
    provider_invocation: originalFile.value.provider_invocation });
  if (inspected.parent.attempt_id !== input.original_attempt_id
    || inspected.retry_attempt_id !== input.retry_attempt_id || inspected.retry_attempt == null
    || inspected.parent.provider_invocation_digest !== recovery.provider_invocation_digest
    || inspected.retry_attempt.provider_invocation_digest !== recovery.provider_invocation_digest) {
    throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_EVIDENCE_INVALID');
  }
  const retryFile = readPrivateJson(attemptFile(input.retry_attempt_id), 3 * 1024 * 1024);
  if (!isDeepStrictEqual(inspected.parent, originalFile.value)
    || !isDeepStrictEqual(inspected.retry_attempt, retryFile.value)) {
    throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_EVIDENCE_INVALID');
  }
  const proof = createAuditRecoveryTerminalisationProof({
    ordinary_analysis_job_id: input.ordinary_analysis_job_id,
    expected_job_version: input.expected_job_version,
    expected_job_request: state.job.request, expected_host_id: state.host_id,
    original_worker_state_record_sha256: state.record_sha256,
    original_worker_state_file_sha256: selected.file_sha256,
    audit_run_id: recovery.audit_run_id, audit_batch_id: recovery.audit_batch_id,
    failed_model_run_id: recovery.failed_model_run_id,
    model_request_digest: recovery.model_request_digest,
    provider_request_digest: recovery.provider_request_digest,
    provider_invocation_digest: recovery.provider_invocation_digest,
    original_attempt: journalAttempt(inspected.parent, originalFile.file_sha256),
    retry_attempt: journalAttempt(inspected.retry_attempt, retryFile.file_sha256, true),
    exhausted_durable_reserved_calls: input.expected_durable_reserved_calls
  });
  return { proof, selected };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function exactDirectory(value, privateDirectory = false) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || path.resolve(value) !== value) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_EXECUTION_CONFIG_INVALID');
  }
  let metadata;
  try { metadata = fs.lstatSync(value); } catch {
    throw new Error('ORDINARY_ANALYSIS_WORKER_EXECUTION_CONFIG_INVALID');
  }
  if (!metadata.isDirectory() || metadata.isSymbolicLink() || fs.realpathSync(value) !== value
    || (privateDirectory && (metadata.mode & 0o077) !== 0)) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_EXECUTION_CONFIG_INVALID');
  }
  return value;
}

function exactBinary(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || path.resolve(value) !== value) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_EXECUTION_CONFIG_INVALID');
  }
  let metadata;
  try { metadata = fs.statSync(value); } catch {
    throw new Error('ORDINARY_ANALYSIS_WORKER_EXECUTION_CONFIG_INVALID');
  }
  if (!metadata.isFile() || (metadata.mode & 0o111) === 0) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_EXECUTION_CONFIG_INVALID');
  }
  return value;
}

function createOrdinaryAnalysisWorkerExecutionCatalogue(serialised, { hostId } = {}) {
  if (!SAFE_NAME.test(hostId || '')) throw new Error('ORDINARY_ANALYSIS_WORKER_EXECUTION_CONFIG_INVALID');
  let rows;
  try { rows = JSON.parse(serialised); } catch {
    throw new Error('ORDINARY_ANALYSIS_WORKER_EXECUTION_CONFIG_INVALID');
  }
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > 100) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_EXECUTION_CONFIG_INVALID');
  }
  const executions = new Map();
  const bindings = new Map();
  for (const row of rows) {
    const resolvedProfiles = resolveOrdinaryAnalysisProfiles({
      extractionProfileKey: row?.extraction_profile_key,
      sourceAuditProfileKey: row?.source_audit_profile_key
    });
    if (!exactKeys(row, ROW_KEYS) || !SAFE_NAME.test(row.selection_key || '')
      || executions.has(row.selection_key)
      || !['DEVELOPMENT', 'EVALUATION'].includes(row.assessment_partition)
      || resolvedProfiles === null
      || typeof row.model !== 'string' || !row.model
      || typeof row.reasoning_effort !== 'string'
      || ['max_input_bytes', 'max_stdout_bytes', 'max_stderr_bytes']
        .some(key => !Number.isSafeInteger(row[key]) || row[key] <= 0)) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_EXECUTION_CONFIG_INVALID');
    }
    const directory = exactDirectory(row.directory);
    const binaryPath = exactBinary(row.binary_path);
    const codexHome = exactDirectory(row.codex_home);
    const { extractionProfile, sourceAuditProfile } = resolvedProfiles;
    const providerOptions = {
      model: row.model,
      reasoningEffort: row.reasoning_effort,
      binaryPath,
      parentEnv: { CODEX_HOME: codexHome },
      maxInputBytes: row.max_input_bytes,
      maxStdoutBytes: row.max_stdout_bytes,
      maxStderrBytes: row.max_stderr_bytes
    };
    let durableInvocationIdentity;
    try {
      durableInvocationIdentity = createCodexCliModelProvider(providerOptions).durableInvocationIdentity;
    } catch {
      throw new Error('ORDINARY_ANALYSIS_WORKER_EXECUTION_CONFIG_INVALID');
    }
    let bundle;
    try { bundle = loadLocalSourceBundle({ directory }).bundle; } catch {
      throw new Error('ORDINARY_ANALYSIS_WORKER_EXECUTION_CONFIG_INVALID');
    }
    const execution = { directory, extraction_profile: clone(extractionProfile),
      source_audit_profile: clone(sourceAuditProfile), runner_version: LOCAL_ANALYSIS_RUNNER_VERSION,
      durable_invocation_identity: clone(durableInvocationIdentity), provider_options: providerOptions,
      assessment_partition: row.assessment_partition };
    const binding = { host_id: hostId, source_bundle_id: bundle.bundle_id,
      extraction_profile_identity: ordinaryAnalysisProfileIdentity(extractionProfile),
      source_audit_profile_identity: ordinaryAnalysisProfileIdentity(sourceAuditProfile),
      runner_version: LOCAL_ANALYSIS_RUNNER_VERSION,
      provider_settings_digest: ordinaryAnalysisProviderSettingsDigest(
        durableInvocationIdentity, providerOptions),
      assessment_partition: row.assessment_partition };
    executions.set(row.selection_key, execution);
    bindings.set(row.selection_key, binding);
  }
  return Object.freeze({
    resolve(selectionKey) {
      return executions.has(selectionKey) ? clone(executions.get(selectionKey)) : null;
    },
    bindingFor(selectionKey) {
      return bindings.has(selectionKey) ? clone(bindings.get(selectionKey)) : null;
    },
    assertSelectionCatalogue(selectionCatalogue) {
      if (!selectionCatalogue || typeof selectionCatalogue.resolve !== 'function'
        || typeof selectionCatalogue.listSelections !== 'function') {
        throw new Error('ORDINARY_ANALYSIS_WORKER_SELECTION_BINDING_MISMATCH');
      }
      const selectedKeys = selectionCatalogue.listSelections().map(row => row.selection_key).sort();
      if (!isDeepStrictEqual(selectedKeys, [...bindings.keys()].sort())) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_SELECTION_BINDING_MISMATCH');
      }
      for (const [selectionKey, binding] of bindings) {
        const selected = selectionCatalogue.resolve(selectionKey);
        const execution = executions.get(selectionKey);
        const compatible = selected
          && isHistoricalParserBinding(selected.provider_settings_digest,
            execution.durable_invocation_identity, execution.provider_options)
          && isDeepStrictEqual({ ...selected,
            provider_settings_digest: binding.provider_settings_digest }, binding);
        if (!isDeepStrictEqual(selected, binding) && !compatible) {
          throw new Error('ORDINARY_ANALYSIS_WORKER_SELECTION_BINDING_MISMATCH');
        }
      }
      return selectionCatalogue;
    }
  });
}

function positiveInteger(value) {
  if (!/^[1-9][0-9]*$/.test(value || '')) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_RUNTIME_CONFIG_INVALID');
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new Error('ORDINARY_ANALYSIS_WORKER_RUNTIME_CONFIG_INVALID');
  return number;
}

function previewClient(url, serviceKey, options) {
  return createClient(url, serviceKey, options);
}

function composeOrdinaryAnalysisWorkerCatalogues({ staticSelectionCatalogue,
  staticExecutionCatalogue, dynamicSelectionCatalogue, dynamicExecutionCatalogue } = {}) {
  const catalogues = [staticSelectionCatalogue, dynamicSelectionCatalogue];
  const executions = [staticExecutionCatalogue, dynamicExecutionCatalogue];
  if (catalogues.some(value => !value || typeof value.resolve !== 'function'
    || typeof value.listSelections !== 'function')
    || executions.some(value => !value || typeof value.resolve !== 'function'
      || typeof value.bindingFor !== 'function'
      || typeof value.assertSelectionCatalogue !== 'function')) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_SELECTION_BINDING_MISMATCH');
  }
  function rows() {
    const left = staticSelectionCatalogue.listSelections();
    const right = dynamicSelectionCatalogue.listSelections();
    if (!Array.isArray(left) || !Array.isArray(right)) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_SELECTION_BINDING_MISMATCH');
    }
    const combined = [...left, ...right];
    const keys = combined.map(row => row?.selection_key);
    if (keys.some(key => typeof key !== 'string') || new Set(keys).size !== keys.length
      || left.some(row => /^intake\//.test(row.selection_key))
      || right.some(row => !/^intake\/[a-f0-9]{64}$/.test(row.selection_key))) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_SELECTION_BINDING_MISMATCH');
    }
    return clone(combined);
  }
  function dynamic(key) { return typeof key === 'string' && key.startsWith('intake/'); }
  const selectionCatalogue = Object.freeze({
    resolve: key => (dynamic(key) ? dynamicSelectionCatalogue : staticSelectionCatalogue)
      .resolve(key),
    listSelections: rows
  });
  const executionCatalogue = Object.freeze({
    resolve: key => (dynamic(key) ? dynamicExecutionCatalogue : staticExecutionCatalogue)
      .resolve(key),
    bindingFor: key => (dynamic(key) ? dynamicExecutionCatalogue : staticExecutionCatalogue)
      .bindingFor(key),
    assertSelectionCatalogue(value) {
      if (value !== selectionCatalogue) {
        throw new Error('ORDINARY_ANALYSIS_WORKER_SELECTION_BINDING_MISMATCH');
      }
      rows();
      staticExecutionCatalogue.assertSelectionCatalogue(staticSelectionCatalogue);
      dynamicExecutionCatalogue.assertSelectionCatalogue(dynamicSelectionCatalogue);
      return value;
    }
  });
  executionCatalogue.assertSelectionCatalogue(selectionCatalogue);
  return Object.freeze({ selectionCatalogue, executionCatalogue });
}

function createOrdinaryAnalysisWorkerRuntime(options = {}) {
  if (Object.hasOwn(options, 'client')) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_RUNTIME_CONFIG_INVALID');
  }
  const { env = process.env, clientFactory = previewClient,
    workerFactory = createOrdinaryAnalysisWorker, clock,
    additionalSelectionCatalogue, additionalExecutionCatalogue } = options;
  if (typeof window !== 'undefined') throw new Error('ORDINARY_ANALYSIS_WORKER_RUNTIME_SERVER_ONLY');
  if (typeof clientFactory !== 'function' || typeof workerFactory !== 'function') {
    throw new Error('ORDINARY_ANALYSIS_WORKER_RUNTIME_CONFIG_INVALID');
  }
  const hostId = env.STORYLINES_ANALYSIS_WORKER_HOST_ID;
  const workerId = env.STORYLINES_ANALYSIS_WORKER_ID;
  if (!SAFE_NAME.test(hostId || '') || !SAFE_NAME.test(workerId || '')) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_RUNTIME_CONFIG_INVALID');
  }
  const stateDirectory = exactDirectory(env.STORYLINES_ANALYSIS_WORKER_STATE_DIR, true);
  const providerTimeoutMs = positiveInteger(env.STORYLINES_ANALYSIS_WORKER_PROVIDER_TIMEOUT_MS);
  const leaseMs = positiveInteger(env.STORYLINES_ANALYSIS_WORKER_LEASE_MS);
  const config = loadOrdinaryAnalysisJobStoreConfig(env);
  let selectionCatalogue;
  try {
    selectionCatalogue = createOrdinaryAnalysisSelectionCatalogue(
      env.STORYLINES_ANALYSIS_SELECTIONS_JSON);
  } catch {
    throw new Error('ORDINARY_ANALYSIS_WORKER_SELECTION_BINDING_MISMATCH');
  }
  let executionCatalogue = createOrdinaryAnalysisWorkerExecutionCatalogue(
    env.STORYLINES_ANALYSIS_WORKER_EXECUTIONS_JSON, { hostId });
  const hasAdditional = additionalSelectionCatalogue !== undefined
    || additionalExecutionCatalogue !== undefined;
  if (hasAdditional) {
    if (additionalSelectionCatalogue === undefined || additionalExecutionCatalogue === undefined) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_SELECTION_BINDING_MISMATCH');
    }
    ({ selectionCatalogue, executionCatalogue } = composeOrdinaryAnalysisWorkerCatalogues({
      staticSelectionCatalogue: selectionCatalogue, staticExecutionCatalogue: executionCatalogue,
      dynamicSelectionCatalogue: additionalSelectionCatalogue,
      dynamicExecutionCatalogue: additionalExecutionCatalogue
    }));
  }
  executionCatalogue.assertSelectionCatalogue(selectionCatalogue);
  const database = clientFactory(config.url, config.serviceKey,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const store = createSupabaseOrdinaryAnalysisJobStore({ client: database });
  const worker = workerFactory({ store, catalogue: selectionCatalogue, executionCatalogue,
    hostId, workerId, providerTimeoutMs, leaseMs, stateDirectory, ...(clock ? { clock } : {}) });
  if (!worker || typeof worker.runOneIteration !== 'function'
    || typeof worker.acknowledgeFinalised !== 'function'
    || typeof worker.recoverExpiredHostClaim !== 'function'
    || typeof worker.recoverTimedOutAudit !== 'function'
    || typeof worker.withExclusiveSession !== 'function'
    || typeof worker.stateFile !== 'string') {
    throw new Error('ORDINARY_ANALYSIS_WORKER_RUNTIME_INVALID');
  }
  async function failExhaustedAuditRecovery(input) {
    if (!exactKeys(input, ['ordinary_analysis_job_id', 'original_attempt_id',
      'retry_attempt_id', 'expected_job_version', 'expected_durable_reserved_calls'])
      || !JOB_ID.test(input.ordinary_analysis_job_id || '')
      || !ATTEMPT_ID.test(input.original_attempt_id || '')
      || !ATTEMPT_ID.test(input.retry_attempt_id || '')
      || input.original_attempt_id === input.retry_attempt_id
      || !Number.isSafeInteger(input.expected_job_version) || input.expected_job_version < 1
      || !Number.isSafeInteger(input.expected_durable_reserved_calls)
      || input.expected_durable_reserved_calls < 1
      || typeof store.failExhaustedAuditRecovery !== 'function') {
      throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_INPUT_INVALID');
    }
    return worker.withExclusiveSession(async session => {
      const sessionState = session.inspect();
      const { proof, selected } = prepareTerminalisationProof({ stateFile: worker.stateFile,
        executionCatalogue, sessionState, input });
      if (!selected.active) {
        let existing;
        try { existing = await store.readJob(input.ordinary_analysis_job_id); } catch (error) {
          const wrapped = new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_FAILED');
          wrapped.cause = error;
          throw wrapped;
        }
        if (existing?.status !== 'FAILED' || existing.version !== input.expected_job_version + 1
          || existing.claim !== null
          || !isDeepStrictEqual(existing.request, selected.state.job.request)
          || !isDeepStrictEqual(existing.outcome,
            { code: 'ORDINARY_ANALYSIS_AUDIT_RECOVERY_EXHAUSTED' })) {
          throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_STATE_INVALID');
        }
      }
      let pair;
      try { pair = validateAuditRecoveryTerminalisation(
        await store.failExhaustedAuditRecovery({ proof })); }
      catch (error) {
        const wrapped = new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_FAILED');
        wrapped.cause = error;
        throw wrapped;
      }
      if (!isDeepStrictEqual(pair.terminalisation.proof, proof)) {
        throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_RESULT_INVALID');
      }
      const expectedArchive = `${worker.stateFile}.${selected.state.record_sha256}.completed`;
      if (selected.active) {
        const archived = session.acknowledgeFinalised(selected.state.result);
        if (archived !== expectedArchive) {
          throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_ARCHIVE_INVALID');
        }
      }
      if (!fs.existsSync(expectedArchive)) {
        throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_ARCHIVE_INVALID');
      }
      const archived = stateRecord(expectedArchive, input.ordinary_analysis_job_id);
      if (archived.state.record_sha256 !== selected.state.record_sha256
        || archived.file_sha256 !== selected.file_sha256) {
        throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_ARCHIVE_INVALID');
      }
      if (selected.unrelated_active_bytes !== null) {
        const current = readPrivateJson(worker.stateFile).bytes;
        if (!current.equals(selected.unrelated_active_bytes)) {
          throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_STATE_CHANGED');
        }
      }
      const directory = fs.openSync(path.dirname(worker.stateFile), fs.constants.O_RDONLY);
      try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
      return pair;
    });
  }
  return Object.freeze({
    stateFile: worker.stateFile,
    runOneIteration: worker.runOneIteration.bind(worker),
    acknowledgeFinalised: worker.acknowledgeFinalised.bind(worker),
    recoverExpiredHostClaim: worker.recoverExpiredHostClaim.bind(worker),
    recoverTimedOutAudit: worker.recoverTimedOutAudit.bind(worker),
    failExhaustedAuditRecovery,
    withExclusiveSession: worker.withExclusiveSession.bind(worker)
  });
}

module.exports = { composeOrdinaryAnalysisWorkerCatalogues,
  createOrdinaryAnalysisWorkerExecutionCatalogue, createOrdinaryAnalysisWorkerRuntime };
