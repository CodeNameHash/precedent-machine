'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { createClient } = require('@supabase/supabase-js');
const { createCodexCliModelProvider } = require('../storylines/codex-cli-model-provider');
const { loadLocalSourceBundle } = require('../storylines/local-source-bundle');
const { readOrdinaryAnalysisSourceBinding } = require('../storylines/ordinary-analysis-source-binding');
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
const { candidateSourceAuditRenderedPromptByteCount, readCandidateSourceAuditResult,
  validateCandidateSourceAuditRecoveryLineage }
  = require('../storylines/phase1c-candidate-source-audit-runner');
const { planCandidateSourceAuditBatches }
  = require('../storylines/phase1c-candidate-source-audit');
const { deriveCandidateSourceAuditOutput }
  = require('../storylines/phase1c-candidate-source-audit-format');
const { createFilePhase1AStore } = require('../storylines/phase1a-analysis');
const { createFileCodexCliResponseJournal }
  = require('../storylines/codex-cli-response-journal');
const { modelRequestDigest } = require('../storylines/phase1a-model-provider');
const { contentId } = require('../storylines/phase0-analysis');
const { createAuditRecoveryTerminalisationProof, validateAuditRecoveryTerminalisation }
  = require('../storylines/ordinary-analysis-audit-recovery-terminalisation');
const { createCompletedAuditRetryReconciliationProof,
  validateCompletedAuditRetryReconciliationProof,
  validateCompletedAuditRetryReconciliation }
  = require('../storylines/ordinary-analysis-completed-audit-retry-reconciliation');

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
  try {
    validateCandidateSourceAuditRecoveryLineage({ run, store: auditStore });
  } catch {
    throw new Error('ORDINARY_ANALYSIS_AUDIT_RECOVERY_TERMINALISATION_EVIDENCE_INVALID');
  }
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
    || !Array.isArray(run.recovery_lineage)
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

function writePrivateJsonOnce(file, value) {
  const bytes = Buffer.from(`${JSON.stringify(value)}\n`, 'utf8');
  const temporary = `${file}.tmp.${process.pid}.${crypto.randomUUID()}`;
  let descriptor;
  let temporaryExists = false;
  try {
    descriptor = fs.openSync(temporary, 'wx', 0o600);
    temporaryExists = true;
    fs.writeFileSync(descriptor, bytes);
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    try { fs.linkSync(temporary, file); } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const saved = readPrivateJson(file);
      if (!isDeepStrictEqual(saved.value, value)) {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_CONFLICT');
      }
    }
    fs.unlinkSync(temporary);
    temporaryExists = false;
    const directory = fs.openSync(path.dirname(file), fs.constants.O_RDONLY);
    try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    if (temporaryExists) {
      try { fs.unlinkSync(temporary); } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }
}

function readSealedPrivateJson(file, maximum) {
  const opened = readPrivateJson(file, maximum);
  const { record_sha256: recordSha256, ...body } = opened.value || {};
  if (!/^[a-f0-9]{64}$/.test(recordSha256 || '') || recordSha256 !== sha256(body)) {
    throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID');
  }
  return opened;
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
      sourceAuditProfileKey: row?.source_audit_profile_key,
      assessmentPartition: row?.assessment_partition
    });
    const selectedPrompt = Object.hasOwn(row || {}, 'extraction_prompt_version');
    const selectedRole = Object.hasOwn(row || {}, 'role_source_selection');
    const processing = Object.hasOwn(row || {}, 'candidate_proof_processing');
    const recent = ['storylines-process-extraction/2.13.0', 'storylines-process-extraction/2.14.0'].includes(resolvedProfiles?.extractionProfile?.process_contract_version);
    if (!exactKeys(row, [...ROW_KEYS, ...(selectedPrompt ? ['extraction_prompt_version'] : []),
      ...(selectedRole ? ['role_source_selection'] : []),...(processing?['candidate_proof_processing']:[])])
      || (recent && !processing)
      || (processing && (!selectedRole || row.assessment_partition!=='DEVELOPMENT' || row.extraction_prompt_version!==(recent ? '1.5.0' : '1.4.0')
        || (!recent && resolvedProfiles?.extractionProfile?.process_contract_version!=='storylines-process-extraction/2.10.0')
        || !exactKeys(row.candidate_proof_processing,['version','mode'])
        || row.candidate_proof_processing.version!=='reported-occurrence-candidate-disposition/1'
        || row.candidate_proof_processing.mode!=='DEVELOPMENT'))
      || (selectedPrompt && !(recent ? ['1.5.0'] : resolvedProfiles?.extractionProfile?.process_contract_version === 'storylines-process-extraction/2.10.0'
        ? ['1.4.0'] : ['1.2.0', '1.3.0']).includes(row.extraction_prompt_version))
      || !SAFE_NAME.test(row.selection_key || '')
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
    if (['storylines-process-extraction/2.9.0', 'storylines-process-extraction/2.10.0', 'storylines-process-extraction/2.13.0', 'storylines-process-extraction/2.14.0'].includes(extractionProfile.process_contract_version) !== selectedRole) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_EXECUTION_CONFIG_INVALID');
    }
    const roleSelection = selectedRole
      ? require('../storylines/ordinary-role-source-selection').verifyOrdinaryRoleSourceSelection({
        directory, extractionProfile, extractionPromptVersion: row.extraction_prompt_version,
        assessmentPartition: row.assessment_partition, selection: row.role_source_selection }) : null;
    const providerOptions = {
      model: row.model,
      reasoningEffort: row.reasoning_effort,
      binaryPath,
      parentEnv: { CODEX_HOME: codexHome },
      maxInputBytes: row.max_input_bytes,
      maxStdoutBytes: row.max_stdout_bytes,
      maxStderrBytes: row.max_stderr_bytes,
      ...(extractionProfile.process_contract_version === 'storylines-process-extraction/2.14.0'
        ? { parserVersion: 'storylines-codex-cli-jsonl/1.2.0' } : {})
    };
    let durableInvocationIdentity;
    try {
      durableInvocationIdentity = createCodexCliModelProvider(providerOptions).durableInvocationIdentity;
    } catch {
      throw new Error('ORDINARY_ANALYSIS_WORKER_EXECUTION_CONFIG_INVALID');
    }
    let sourceBinding;
    try { sourceBinding = readOrdinaryAnalysisSourceBinding(directory); } catch {
      throw new Error('ORDINARY_ANALYSIS_WORKER_EXECUTION_CONFIG_INVALID');
    }
    const execution = { directory, extraction_profile: clone(extractionProfile),
      source_audit_profile: clone(sourceAuditProfile), runner_version: LOCAL_ANALYSIS_RUNNER_VERSION,
      durable_invocation_identity: clone(durableInvocationIdentity), provider_options: providerOptions,
      assessment_partition: row.assessment_partition,
      ...(selectedPrompt ? { extraction_prompt_version: row.extraction_prompt_version } : {}),
      ...(processing?{candidate_proof_processing:clone(row.candidate_proof_processing)}:{}),
      ...(selectedRole ? { role_source_selection: roleSelection.binding } : {}) };
    const binding = { host_id: hostId, ...sourceBinding,
      extraction_profile_identity: ordinaryAnalysisProfileIdentity(extractionProfile),
      source_audit_profile_identity: ordinaryAnalysisProfileIdentity(sourceAuditProfile),
      runner_version: LOCAL_ANALYSIS_RUNNER_VERSION,
      provider_settings_digest: ordinaryAnalysisProviderSettingsDigest(
        durableInvocationIdentity, providerOptions),
      assessment_partition: row.assessment_partition,
      ...(selectedPrompt ? { extraction_prompt_version: row.extraction_prompt_version } : {}),
      ...(processing?{candidate_proof_processing:clone(row.candidate_proof_processing)}:{}),
      ...(selectedRole ? { role_source_selection: roleSelection.binding } : {}) };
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
  async function reconcileCompletedAuditRetry(input) {
    if (!exactKeys(input, ['ordinary_analysis_job_id', 'original_attempt_id',
      'retry_attempt_id', 'expected_job_version', 'expected_durable_reserved_calls'])
      || !JOB_ID.test(input.ordinary_analysis_job_id || '')
      || !ATTEMPT_ID.test(input.original_attempt_id || '')
      || !ATTEMPT_ID.test(input.retry_attempt_id || '')
      || input.original_attempt_id === input.retry_attempt_id
      || !Number.isSafeInteger(input.expected_job_version) || input.expected_job_version < 1
      || !Number.isSafeInteger(input.expected_durable_reserved_calls)
      || input.expected_durable_reserved_calls < 1
      || typeof store.reconcileCompletedAuditRetry !== 'function') {
      throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID');
    }
    return worker.withExclusiveSession(async session => {
      const stateFile = worker.stateFile;
      const suffix = input.ordinary_analysis_job_id.slice('ordinary-analysis-job:'.length);
      const sidecarPrefix = `ordinary-analysis-completed-audit-retry-reconciliation.${suffix}.`;
      const sidecars = fs.readdirSync(path.dirname(stateFile))
        .filter(name => name.startsWith(sidecarPrefix) && name.endsWith('.json'))
        .map(name => {
          const openedSidecar = readSealedPrivateJson(path.join(path.dirname(stateFile), name));
          const value = openedSidecar.value;
          if (value.schema
            !== 'storylines-ordinary-analysis-completed-audit-retry-reconciliation-intent/1.0.0') {
            throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_CONFLICT');
          }
          let savedProof;
          try { savedProof = validateCompletedAuditRetryReconciliationProof(value.proof); } catch {
            throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_CONFLICT');
          }
          if (name !== `${sidecarPrefix}${savedProof.reconciliation_proof_id.split(':')[1]}.json`) {
            throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_CONFLICT');
          }
          return { name, opened: openedSidecar };
        })
        .filter(row => row.opened.value.proof.expected_job_version
          === input.expected_job_version);
      if (sidecars.length > 1) {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_CONFLICT');
      }
      if (sidecars.length === 1
        && (sidecars[0].opened.value.proof.original_attempt_id !== input.original_attempt_id
          || sidecars[0].opened.value.proof.retry_attempt_id !== input.retry_attempt_id)) {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_CONFLICT');
      }
      let opened;
      let active = false;
      let unrelatedActiveBytes = null;
      const activeOpened = fs.existsSync(stateFile) ? readSealedPrivateJson(stateFile) : null;
      const activeRecovery = activeOpened?.value?.audit_timeout_recovery;
      const activeIsTarget = activeOpened?.value?.job?.ordinary_analysis_job_id
          === input.ordinary_analysis_job_id
        && activeOpened.value.result?.version === input.expected_job_version
        && activeRecovery?.failed_attempt_id === input.original_attempt_id
        && activeRecovery?.retry_attempt_id === input.retry_attempt_id;
      if (activeIsTarget) {
        opened = activeOpened;
        active = true;
      } else if (sidecars.length === 1) {
        const saved = sidecars[0].opened.value;
        const archive = `${stateFile}.${saved.proof?.original_worker_record_sha256}.completed`;
        if (!fs.existsSync(archive)) {
          throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID');
        }
        opened = readSealedPrivateJson(archive);
        unrelatedActiveBytes = activeOpened?.bytes || null;
      } else {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID');
      }
      const state = opened.value;
      const recovery = state?.audit_timeout_recovery;
      if (state?.schema !== 'storylines-ordinary-analysis-worker-state/1.4.0'
        || state.phase !== 'FINALISED' || state.job?.status !== 'RUNNING'
        || state.job.ordinary_analysis_job_id !== input.ordinary_analysis_job_id
        || state.result?.status !== 'RECOVERY_REQUIRED'
        || state.result.version !== input.expected_job_version
        || state.result.version !== state.job.version + 1
        || !isDeepStrictEqual(state.result.outcome,
          { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' })
        || recovery?.version
          !== 'storylines-ordinary-analysis-audit-timeout-recovery/1.1.0'
        || recovery.kind !== 'AUDIT_RETRY'
        || recovery.reconciliation_origin !== 'PROVIDER_TIMEOUT_FINALISED'
        || recovery.failed_attempt_id !== input.original_attempt_id
        || recovery.retry_attempt_id !== input.retry_attempt_id
        || state.call?.reserved_calls !== 1) {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID');
      }
      const inspection = session.inspect();
      if (active && inspection.total_durable_reserved_calls
        !== input.expected_durable_reserved_calls) {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID');
      }
      const execution = executionCatalogue.resolve(state.job.request.public.selection_key);
      if (!execution || !isDeepStrictEqual(executionCatalogue.bindingFor(
        state.job.request.public.selection_key), state.job.request.binding)) {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID');
      }
      const auditStore = createFileCandidateSourceAuditStore({
        directory: path.join(execution.directory, 'analysis'), readOnly: true });
      const run = auditStore.getRun(recovery.audit_run_id);
      const models = auditStore.listModelRuns(recovery.audit_run_id);
      const failed = models.filter(row => row.model_run_id === recovery.failed_model_run_id
        && row.status === 'FAILED' && row.audit_batch_id === recovery.audit_batch_id
        && row.request_digest === recovery.model_request_digest);
      const completed = models.filter(row => row.status === 'COMPLETED'
        && row.audit_batch_id === recovery.audit_batch_id
        && row.request_digest === recovery.model_request_digest);
      const reservations = (run?.recovery_lineage || []).filter(row => row.state === 'RESERVED'
        && row.failed_provider_attempt_id === input.original_attempt_id
        && row.retry_attempt_id === input.retry_attempt_id);
      const completions = (run?.recovery_lineage || []).filter(row => row.state === 'COMPLETED'
        && row.retry_attempt_id === input.retry_attempt_id);
      const reservationIndex = (run?.recovery_lineage || []).indexOf(reservations[0]);
      const reservation = run?.recovery_lineage?.[reservationIndex];
      const completion = run?.recovery_lineage?.[reservationIndex + 1];
      const { recovery_event_id: reservationEventId, ...reservationBody } = reservation || {};
      const { recovery_event_id: completionEventId, ...completionBody } = completion || {};
      const runBinding = run && { contract_version: run.contract_version,
        base_analysis_snapshot_id: run.base_analysis_snapshot_id,
        base_analysis_snapshot_digest: run.base_analysis_snapshot_digest,
        profile: run.profile, prompt: run.prompt, target_scope: run.target_scope };
      const runIdentity = run && { idempotency_key: run.idempotency_key, ...runBinding,
        binding_digest: run.binding_digest };
      const { model_run_id: omittedFailedModelId, ...failedModelBody } = failed[0] || {};
      const { model_run_id: omittedCompletedModelId, ...completedModelBody } = completed[0] || {};
      const recoveryIdentity = reservation && Object.fromEntries(Object.entries(reservationBody)
        .filter(([key]) => !['recovery_id', 'state', 'reserved_at'].includes(key)));
      if (run?.status !== 'partial' || run.failure !== null
        || run.base_analysis_snapshot_id !== completed[0]?.request?.base_analysis_snapshot_id
        || !run.completed_batch_ids.includes(recovery.audit_batch_id)
        || run.completed_batch_ids.length < 1
        || run.completed_batch_ids.length >= run.batch_ids.length
        || !isDeepStrictEqual(run.completed_batch_ids,
          run.batch_ids.slice(0, run.completed_batch_ids.length))
        || failed.length !== 1 || failed[0].error_code !== 'SOURCE_AUDIT_PROVIDER_CALL_FAILED'
        || completed.length !== 1 || reservations.length !== 1 || completions.length !== 1
        || reservationIndex < 0
        || run.version !== reservation.failed_run_version + 2
        || run.binding_digest !== contentId('candidate-source-audit-run-binding', runBinding)
        || run.audit_run_id !== contentId('candidate-source-audit-run', runIdentity)
        || failed[0].request_digest !== modelRequestDigest(failed[0].request)
        || completed[0].request_digest !== modelRequestDigest(completed[0].request)
        || failed[0].model_run_id !== contentId('candidate-source-audit-model-run',
          failedModelBody)
        || completed[0].model_run_id !== contentId('candidate-source-audit-model-run',
          completedModelBody)
        || !isDeepStrictEqual(completed[0].raw_response?.output,
          run.batch_outputs[recovery.audit_batch_id])
        || !run.batch_output_derivations?.[recovery.audit_batch_id]
        || completion?.state !== 'COMPLETED'
        || completion.recovery_id !== reservation.recovery_id
        || completion.retry_attempt_id !== input.retry_attempt_id
        || reservation.audit_run_id !== run.audit_run_id
        || reservation.audit_batch_id !== recovery.audit_batch_id
        || reservation.model_request_digest !== recovery.model_request_digest
        || reservation.failed_model_run_id !== recovery.failed_model_run_id
        || reservation.provider_request_digest !== recovery.provider_request_digest
        || reservation.provider_invocation_digest !== recovery.provider_invocation_digest
        || reservation.recovery_id !== contentId('candidate-source-audit-recovery',
          recoveryIdentity)
        || reservationEventId !== contentId('candidate-source-audit-recovery-event',
          reservationBody)
        || completionEventId !== contentId('candidate-source-audit-recovery-event',
          completionBody)) {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID');
      }
      const journalDirectory = path.join(execution.directory, 'cli-responses');
      const attemptFile = attemptId => path.join(journalDirectory,
        `${attemptId.slice('codex-cli-attempt:'.length)}.json`);
      const original = readSealedPrivateJson(attemptFile(input.original_attempt_id),
        3 * 1024 * 1024);
      const retry = readSealedPrivateJson(attemptFile(input.retry_attempt_id), 3 * 1024 * 1024);
      if (original.value.state !== 'TRANSPORT_FAILED'
        || original.value.transport_failure?.failure_code !== 'CODEX_CLI_TIMEOUT'
        || original.value.transport_failure.exit_signal !== 'SIGTERM'
        || original.value.transport_failure.final_response_state !== 'MISSING'
        || original.value.transport_failure.final_response !== null
        || original.value.response !== null
        || !isDeepStrictEqual(original.value.validations, [])
        || retry.value.state !== 'RECEIVED'
        || retry.value.retry_of_attempt_id !== input.original_attempt_id
        || original.value.provider_invocation_digest !== recovery.provider_invocation_digest
        || retry.value.provider_invocation_digest !== recovery.provider_invocation_digest) {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID');
      }
      const fileJournal = createFileCodexCliResponseJournal({ directory: journalDirectory,
        retryFailedAttemptId: input.original_attempt_id });
      const parserVersion = 'storylines-codex-cli-jsonl/1.1.0';
      const acceptedValidation = { parser_version: parserVersion,
        state: 'ACCEPTED', result_code: 'ACCEPTED' };
      if (!isDeepStrictEqual(retry.value.validations, [acceptedValidation])) {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID');
      }
      const journal = {
        inspectExplicitRetry: inputValue => fileJournal.inspectExplicitRetry(inputValue),
        readReceivedAttempt: inputValue => fileJournal.readReceivedAttempt(inputValue),
        prepareAttempt() { throw new Error('ZERO_CALL_RECONCILIATION_ONLY'); },
        recordReceived() { throw new Error('ZERO_CALL_RECONCILIATION_ONLY'); },
        recordTransportFailure() { throw new Error('ZERO_CALL_RECONCILIATION_ONLY'); },
        recordValidation(value) {
          if (!isDeepStrictEqual(value, { attempt_id: input.retry_attempt_id,
            ...acceptedValidation })) throw new Error('ZERO_CALL_RECONCILIATION_ONLY');
          return undefined;
        }
      };
      const aborted = new AbortController();
      aborted.abort();
      const provider = createCodexCliModelProvider({ ...(execution.provider_options || {}), journal,
        signal: aborted.signal });
      if (!isDeepStrictEqual(provider.durableInvocationIdentity,
        execution.durable_invocation_identity)
        || provider.responseParserVersion !== parserVersion) {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID');
      }
      const described = provider.describeRequestIdentity(completed[0].request);
      const inspected = journal.inspectExplicitRetry(described);
      if (!isDeepStrictEqual(inspected.parent, original.value)
        || !isDeepStrictEqual(inspected.retry_attempt, retry.value)
        || inspected.retry_attempt_id !== input.retry_attempt_id
        || described.request_digest !== recovery.provider_request_digest
        || inspected.parent.provider_invocation_digest !== recovery.provider_invocation_digest) {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID');
      }
      let replayed;
      try {
        replayed = await provider.revalidateSavedResponse(completed[0].request, {
          request_digest: recovery.provider_request_digest,
          journal_attempt_id: input.retry_attempt_id, journal_configured: true });
      } catch {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID');
      }
      const savedComparable = clone(completed[0].raw_response);
      const replayedComparable = clone(replayed);
      delete savedComparable.codex_cli_response_reference;
      delete replayedComparable.codex_cli_response_reference;
      if (!isDeepStrictEqual(savedComparable, replayedComparable)) {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID');
      }
      const bundle = loadLocalSourceBundle({ directory: execution.directory }).bundle;
      const analysisStore = createFilePhase1AStore({
        directory: path.join(execution.directory, 'analysis'), readOnly: true });
      const snapshot = analysisStore.getSnapshot(run.base_analysis_snapshot_id);
      const analysisRuns = analysisStore.listRuns().filter(row => row.status === 'ready'
        && row.analysis_snapshot_id === run.base_analysis_snapshot_id);
      const { analysis_snapshot_id: omittedSnapshotId, ...snapshotBody } = snapshot || {};
      if (analysisRuns.length !== 1
        || snapshot?.analysis_snapshot_id !== contentId('analysis-snapshot', snapshotBody)
        || analysisRuns[0].completed_source_unit_ids?.length
          !== bundle.ordered_section.source_unit_ids.length
        || !isDeepStrictEqual(analysisRuns[0].completed_source_unit_ids,
          bundle.ordered_section.source_unit_ids)) {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID');
      }
      let auditRead;
      try {
        auditRead = readCandidateSourceAuditResult({ analysis_snapshot: snapshot,
          store: auditStore, idempotency_key: run.idempotency_key, profile: run.profile });
      } catch {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID');
      }
      if (auditRead?.audit_run_id !== run.audit_run_id || auditRead.status !== 'partial'
        || auditRead.completed_batch_count !== run.completed_batch_ids.length
        || auditRead.total_batch_count !== run.batch_ids.length) {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID');
      }
      let derived;
      try {
        const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
          target_candidate_ids: snapshot.candidates.map(row => row.candidate_id),
          profile: run.profile, rendered_prompt_byte_count: batch =>
            candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot,
              profile: run.profile, batch }) });
        const batch = batches.find(row => row.audit_batch_id === recovery.audit_batch_id);
        if (!batch) throw new Error('MISSING_BATCH');
        derived = deriveCandidateSourceAuditOutput({ batch,
          raw_output: completed[0].raw_response.output,
          output_contract_version: completed[0].parameters.output_contract_version,
          output_contract_digest: completed[0].parameters.output_contract_digest });
      } catch {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID');
      }
      if (!isDeepStrictEqual(derived.output, run.batch_outputs[recovery.audit_batch_id])
        || !isDeepStrictEqual(derived.receipt,
          run.batch_output_derivations[recovery.audit_batch_id])) {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID');
      }
      const profileIdentity = ordinaryAnalysisProfileIdentity(run.profile);
      if (!isDeepStrictEqual(profileIdentity,
        state.job.request.binding.source_audit_profile_identity)) {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID');
      }
      const proof = createCompletedAuditRetryReconciliationProof({
        ordinary_analysis_job_id: input.ordinary_analysis_job_id,
        expected_job_version: input.expected_job_version,
        expected_job_request: state.job.request, expected_host_id: state.host_id,
        original_worker_record_sha256: state.record_sha256,
        original_worker_file_sha256: opened.file_sha256,
        audit_run_id: run.audit_run_id,
        base_analysis_snapshot_id: run.base_analysis_snapshot_id,
        base_analysis_snapshot_digest: run.base_analysis_snapshot_digest
          .replace(/^candidate-source-audit-base-snapshot:/, ''),
        audit_profile_identity: profileIdentity, audit_batch_id: recovery.audit_batch_id,
        failed_model_run_id: failed[0].model_run_id,
        completed_model_run_id: completed[0].model_run_id,
        model_request_digest: recovery.model_request_digest,
        provider_request_digest: recovery.provider_request_digest,
        provider_invocation_digest: recovery.provider_invocation_digest,
        original_attempt_id: input.original_attempt_id,
        original_attempt_record_sha256: original.value.record_sha256,
        retry_attempt_id: input.retry_attempt_id,
        retry_attempt_record_sha256: retry.value.record_sha256,
        accepted_retry_validation_digest: sha256(retry.value.validations),
        recovery_reservation_event_id: reservation.recovery_event_id,
        recovery_completion_event_id: completion.recovery_event_id,
        completed_batch_ids_digest: sha256(run.completed_batch_ids),
        completed_batch_count: run.completed_batch_ids.length,
        total_batch_count: run.batch_ids.length,
        completed_source_units: bundle.ordered_section.source_unit_ids.length,
        total_source_units: bundle.ordered_section.source_unit_ids.length,
        expected_durable_reserved_calls: input.expected_durable_reserved_calls
      });
      const sidecar = path.join(path.dirname(stateFile),
        `${sidecarPrefix}${proof.reconciliation_proof_id.split(':')[1]}.json`);
      const sidecarBody = { schema:
        'storylines-ordinary-analysis-completed-audit-retry-reconciliation-intent/1.0.0', proof };
      const sealedSidecar = { ...sidecarBody, record_sha256: sha256(sidecarBody) };
      if (sidecars.length === 1 && (sidecars[0].name !== path.basename(sidecar)
        || !isDeepStrictEqual(sidecars[0].opened.value, sealedSidecar))) {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_CONFLICT');
      }
      writePrivateJsonOnce(sidecar, sealedSidecar);
      const pair = validateCompletedAuditRetryReconciliation(
        await store.reconcileCompletedAuditRetry(proof));
      if (!isDeepStrictEqual(pair.reconciliation.proof, proof)) {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_INVALID');
      }
      const archive = `${stateFile}.${state.record_sha256}.completed`;
      if (active) session.acknowledgeFinalised(state.result);
      if (!fs.existsSync(archive)
        || !readPrivateJson(archive).bytes.equals(opened.bytes)) {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_STATE_CHANGED');
      }
      if (unrelatedActiveBytes !== null
        && !readPrivateJson(stateFile).bytes.equals(unrelatedActiveBytes)) {
        throw new Error('ORDINARY_ANALYSIS_COMPLETED_AUDIT_RETRY_RECONCILIATION_STATE_CHANGED');
      }
      return pair;
    });
  }
  return Object.freeze({
    stateFile: worker.stateFile,
    runOneIteration: worker.runOneIteration.bind(worker),
    acknowledgeFinalised: worker.acknowledgeFinalised.bind(worker),
    recoverExpiredHostClaim: worker.recoverExpiredHostClaim.bind(worker),
    recoverTimedOutAudit: worker.recoverTimedOutAudit.bind(worker),
    reconcileCompletedAuditRetry,
    failExhaustedAuditRecovery,
    withExclusiveSession: worker.withExclusiveSession.bind(worker)
  });
}

module.exports = { composeOrdinaryAnalysisWorkerCatalogues,
  createOrdinaryAnalysisWorkerExecutionCatalogue, createOrdinaryAnalysisWorkerRuntime };
