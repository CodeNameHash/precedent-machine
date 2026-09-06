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

const WORKER_STATE_SCHEMA = 'storylines-ordinary-analysis-worker-state/1.0.0';
const LOCAL_ANALYSIS_RUNNER_VERSION = 'storylines-local-analysis-runner/1.0.0';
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

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function validTerminal(result) {
  if (!exactKeys(result, ['status', 'outcome', 'ordinary_analysis_job_id', 'version'])) return false;
  if (result.status === 'IDLE') return result.outcome === null
    && result.ordinary_analysis_job_id === null && result.version === null;
  try { assertOrdinaryAnalysisOutcome(result.status, result.outcome); } catch { return false; }
  return /^ordinary-analysis-job:[a-f0-9]{64}$/.test(result.ordinary_analysis_job_id || '')
    && Number.isSafeInteger(result.version) && result.version >= 2;
}

function assertWorkerState(state) {
  if (!exactKeys(state, ['schema', 'host_id', 'worker_id', 'provider_timeout_ms', 'lease_ms',
    'phase', 'claim_intent', 'job', 'call', 'result', 'record_sha256'])
    || state.schema !== WORKER_STATE_SCHEMA
    || typeof state.host_id !== 'string' || !state.host_id
    || typeof state.worker_id !== 'string' || !state.worker_id
    || !Number.isSafeInteger(state.provider_timeout_ms) || state.provider_timeout_ms <= 0
    || !Number.isSafeInteger(state.lease_ms)
    || state.lease_ms <= state.provider_timeout_ms + ABORT_MARGIN_MS
    || !['CLAIM_INTENT', 'CLAIMED', 'CALL_RESERVED', 'RUNNER_RETURNED', 'FINALISED',
      'RECOVERY_REQUIRED'].includes(state.phase)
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
  const valid = state.phase === 'CLAIM_INTENT'
    ? state.job === null && state.call === null && state.result === null
    : state.phase === 'CLAIMED'
      ? state.job?.status === 'RUNNING' && state.call === null && state.result === null
      : state.phase === 'CALL_RESERVED'
        ? state.job?.status === 'RUNNING' && callValid && state.result === null
        : state.phase === 'RUNNER_RETURNED'
          ? state.job?.status === 'RUNNING' && (state.call === null || callValid)
            && validTerminal({ ...state.result, ordinary_analysis_job_id: state.job.ordinary_analysis_job_id,
              version: state.job.version + 1 })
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
    const contents = `${JSON.stringify(seal(state))}\n`;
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
    created_at: job.created_at, updated_at: job.updated_at, outcome: clone(job.outcome) };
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

function resultFor(status, outcome, job = null) {
  return { status, outcome: clone(outcome), ordinary_analysis_job_id: job?.ordinary_analysis_job_id || null,
    version: job?.version ?? null };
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
  afterRenew = async () => {}, readStatus = readLocalStorylineStatus } = {}) {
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

  async function finish(state, status, outcome) {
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
    const result = resultFor(finished.status, finished.outcome, finished);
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
    if (!isDeepStrictEqual(binding, expected)) throw new Error('ORDINARY_ANALYSIS_WORKER_BINDING_DRIFT');
    if (state.call && !isDeepStrictEqual(state.call.durable_invocation_identity,
      execution.durable_invocation_identity)) throw new Error('ORDINARY_ANALYSIS_WORKER_BINDING_DRIFT');
    return execution;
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
      return clone(state.result);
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
        job: null, call: null, result: null }, 'CLAIM_INTENT');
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
    if (state.phase === 'RUNNER_RETURNED') return finish(state, state.result.status, state.result.outcome);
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
    let transportCalls = 0;
    let baseJournal;
    try {
      baseJournal = createFileCodexCliResponseJournal({
        directory: path.join(execution.directory, 'cli-responses') });
    } catch {
      return finish(state, 'RECOVERY_REQUIRED', { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' });
    }
    const replayOnly = state.phase === 'CALL_RESERVED';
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
    const delay = Date.parse(state.claim_intent.lease_expires_at) - Date.parse(clock()) - ABORT_MARGIN_MS;
    if (delay <= 0) return localRecovery(state, 'ORDINARY_ANALYSIS_LEASE_EXPIRED');
    const timer = setTimeout(() => controller.abort(), delay);
    let reservedState = state;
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
    if (preReservationError) throw preReservationError;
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
  ordinaryAnalysisProviderSettingsDigest };
