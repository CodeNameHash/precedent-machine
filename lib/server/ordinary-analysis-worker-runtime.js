'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { createClient } = require('@supabase/supabase-js');
const { DISCLOSURE_PROCESS_PROFILE } = require('../storylines/phase2-disclosure-profile');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../storylines/phase1c-candidate-source-audit');
const { createCodexCliModelProvider } = require('../storylines/codex-cli-model-provider');
const { loadLocalSourceBundle } = require('../storylines/local-source-bundle');
const { LOCAL_ANALYSIS_RUNNER_VERSION, ordinaryAnalysisProfileIdentity,
  ordinaryAnalysisProviderSettingsDigest, isHistoricalParserBinding,
  createOrdinaryAnalysisWorker }
  = require('../storylines/ordinary-analysis-worker');
const { createOrdinaryAnalysisSelectionCatalogue }
  = require('./ordinary-analysis-job-runtime');
const { createSupabaseOrdinaryAnalysisJobStore, loadOrdinaryAnalysisJobStoreConfig }
  = require('./ordinary-analysis-job-store');

const SAFE_NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const ROW_KEYS = Object.freeze(['selection_key', 'directory', 'extraction_profile_key',
  'source_audit_profile_key', 'binary_path', 'codex_home', 'model', 'reasoning_effort',
  'max_input_bytes', 'max_stdout_bytes', 'max_stderr_bytes', 'assessment_partition']);
const PROFILE_KEYS = Object.freeze({
  'phase2-disclosure/2.1': DISCLOSURE_PROCESS_PROFILE,
  'phase2-concept-fit/2.1': PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE
});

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
    if (!exactKeys(row, ROW_KEYS) || !SAFE_NAME.test(row.selection_key || '')
      || executions.has(row.selection_key)
      || !['DEVELOPMENT', 'EVALUATION'].includes(row.assessment_partition)
      || row.extraction_profile_key !== 'phase2-disclosure/2.1'
      || row.source_audit_profile_key !== 'phase2-concept-fit/2.1'
      || typeof row.model !== 'string' || !row.model
      || typeof row.reasoning_effort !== 'string'
      || ['max_input_bytes', 'max_stdout_bytes', 'max_stderr_bytes']
        .some(key => !Number.isSafeInteger(row[key]) || row[key] <= 0)) {
      throw new Error('ORDINARY_ANALYSIS_WORKER_EXECUTION_CONFIG_INVALID');
    }
    const directory = exactDirectory(row.directory);
    const binaryPath = exactBinary(row.binary_path);
    const codexHome = exactDirectory(row.codex_home);
    const extractionProfile = PROFILE_KEYS[row.extraction_profile_key];
    const sourceAuditProfile = PROFILE_KEYS[row.source_audit_profile_key];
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
    || typeof worker.withExclusiveSession !== 'function'
    || typeof worker.stateFile !== 'string') {
    throw new Error('ORDINARY_ANALYSIS_WORKER_RUNTIME_INVALID');
  }
  return Object.freeze({
    stateFile: worker.stateFile,
    runOneIteration: worker.runOneIteration.bind(worker),
    acknowledgeFinalised: worker.acknowledgeFinalised.bind(worker),
    recoverExpiredHostClaim: worker.recoverExpiredHostClaim.bind(worker),
    withExclusiveSession: worker.withExclusiveSession.bind(worker)
  });
}

module.exports = { composeOrdinaryAnalysisWorkerCatalogues,
  createOrdinaryAnalysisWorkerExecutionCatalogue, createOrdinaryAnalysisWorkerRuntime };
