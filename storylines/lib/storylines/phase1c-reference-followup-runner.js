const crypto = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { CONTRACT_VERSION, CONTRACT_VERSION_V1_1, REFERENCE_FOLLOWUP_PROFILE_V1_1,
  runProcessReferenceFollowup } = require('./phase1c-reference-followup');
const { REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_DIGEST, REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_VERSION,
  REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_DIGEST_V1_1,
  REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_VERSION_V1_1 }
  = require('./codex-cli-model-provider');

const RUNNER_VERSION = 'storylines-process-reference-followup-runner/1.0.0';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function contractIdentity(profile) {
  if (profile == null) return { contractVersion: CONTRACT_VERSION,
    outputVersion: REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_VERSION,
    outputDigest: REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_DIGEST };
  if (!isDeepStrictEqual(profile, REFERENCE_FOLLOWUP_PROFILE_V1_1)) {
    throw new Error('REFERENCE_FOLLOWUP_PROFILE_INVALID');
  }
  return { contractVersion: CONTRACT_VERSION_V1_1,
    outputVersion: REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_VERSION_V1_1,
    outputDigest: REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_DIGEST_V1_1 };
}

function intendedProviderIdentity(provider, identity) {
  if (!provider || typeof provider.complete !== 'function'
    || typeof provider.provider !== 'string' || provider.provider.length === 0
    || typeof provider.model !== 'string' || provider.model.length === 0
    || !provider.parameters || typeof provider.parameters !== 'object'
    || Array.isArray(provider.parameters)) {
    throw new TypeError('REFERENCE_FOLLOWUP_PROVIDER_IDENTITY_REQUIRED');
  }
  return { provider: provider.provider, model: provider.model, parameters: {
    ...clone(provider.parameters),
    output_contract_version: identity.outputVersion,
    output_contract_digest: identity.outputDigest
  }, durable_invocation_identity: provider.durableInvocationIdentity
    ? clone(provider.durableInvocationIdentity) : null };
}

function binding(snapshot, sourceAudit, limits, providerIdentity, profile, repairTargets) {
  const identity = contractIdentity(profile);
  return {
    runner_version: RUNNER_VERSION,
    contract_version: identity.contractVersion,
    provider_output_contract_version: identity.outputVersion,
    provider_output_contract_digest: identity.outputDigest,
    base_analysis_snapshot_id: snapshot?.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('process-reference-followup-base-snapshot', snapshot),
    candidate_source_audit_id: sourceAudit?.candidate_source_audit_id || null,
    candidate_source_audit_digest: sourceAudit
      ? contentId('process-reference-followup-source-audit', sourceAudit) : null,
    limits: clone(limits), provider_identity: clone(providerIdentity),
    ...(profile == null ? {} : { reference_followup_profile: clone(profile),
      repair_targets: clone(repairTargets) })
  };
}

function sameBinding(run, expected) {
  return run.runner_version === expected.runner_version
    && run.contract_version === expected.contract_version
    && run.provider_output_contract_version === expected.provider_output_contract_version
    && run.provider_output_contract_digest === expected.provider_output_contract_digest
    && run.base_analysis_snapshot_id === expected.base_analysis_snapshot_id
    && run.base_analysis_snapshot_digest === expected.base_analysis_snapshot_digest
    && run.candidate_source_audit_id === expected.candidate_source_audit_id
    && run.candidate_source_audit_digest === expected.candidate_source_audit_digest
    && JSON.stringify(run.limits) === JSON.stringify(expected.limits)
    && JSON.stringify(run.provider_identity) === JSON.stringify(expected.provider_identity)
    && isDeepStrictEqual(run.reference_followup_profile, expected.reference_followup_profile)
    && isDeepStrictEqual(run.repair_targets, expected.repair_targets);
}

function requestDigest(request) {
  return contentId('process-reference-followup-request', request);
}

function safeFailureCode(error) {
  const message = error?.message || '';
  return /^(REFERENCE_FOLLOWUP|CODEX_CLI|MODEL)_[A-Z0-9_:]+$/.test(message)
    ? message : 'REFERENCE_FOLLOWUP_PROVIDER_CALL_FAILED';
}

function providerFailureReference(error) {
  const reference = error?.codex_cli_failure_reference;
  if (!reference || Object.keys(reference).sort().join(',')
      !== 'journal_attempt_id,journal_configured,request_digest'
    || !/^[a-f0-9]{64}$/.test(reference.request_digest)
    || (reference.journal_attempt_id != null
      && !/^codex-cli-attempt:[a-f0-9]{64}$/.test(reference.journal_attempt_id))
    || typeof reference.journal_configured !== 'boolean'
    || reference.journal_configured !== Boolean(reference.journal_attempt_id)) return null;
  return clone(reference);
}

function providerResponseReference(response) {
  const reference = response?.codex_cli_response_reference;
  if (!reference || Object.keys(reference).sort().join(',')
      !== 'journal_attempt_id,journal_configured,request_digest'
    || !/^[a-f0-9]{64}$/.test(reference.request_digest)
    || (reference.journal_attempt_id != null
      && !/^codex-cli-attempt:[a-f0-9]{64}$/.test(reference.journal_attempt_id))
    || typeof reference.journal_configured !== 'boolean'
    || reference.journal_configured !== Boolean(reference.journal_attempt_id)) return null;
  return clone(reference);
}

function modelRecord({ run, request, response, received = false, status, errorCode,
  failureReference = null, startedAt, endedAt }) {
  const responseObject = response && typeof response === 'object' && !Array.isArray(response) ? response : null;
  const body = { reference_followup_run_id: run.reference_followup_run_id,
    followup_batch_id: request.followup_batch_id, request_digest: requestDigest(request),
    request: clone(request), status,
    ...(received ? { raw_response: clone(response),
      response_digest: contentId('process-reference-followup-provider-response', response) } : {}),
    ...(errorCode ? { error_code: errorCode } : {}),
    ...(failureReference ? { provider_failure_reference: clone(failureReference) } : {}),
    ...(providerResponseReference(response)
      ? { provider_response_reference: providerResponseReference(response) } : {}),
    provider: responseObject?.provider || run.provider_identity.provider,
    model: responseObject?.model || run.provider_identity.model,
    parameters: clone(responseObject?.parameters || run.provider_identity.parameters),
    usage: clone(responseObject?.usage || null),
    started_at: startedAt, ended_at: endedAt };
  return { model_run_id: contentId('process-reference-followup-provider-model-run', body), ...body };
}

function assertProviderEnvelope(response, intendedIdentity) {
  const usage = response?.usage;
  const reportedCost = Number.isFinite(usage?.cost_usd) && usage.cost_usd >= 0;
  const unreportedCost = usage?.cost_usd === null && usage.cost_basis === 'NOT_REPORTED_BY_CLI';
  if (typeof response?.provider !== 'string' || response.provider.length === 0
    || typeof response?.model !== 'string' || response.model.length === 0
    || response.provider !== intendedIdentity.provider || response.model !== intendedIdentity.model
    || !response.parameters || Array.isArray(response.parameters)
    || response.parameters.output_contract_version !== intendedIdentity.parameters.output_contract_version
    || response.parameters.output_contract_digest !== intendedIdentity.parameters.output_contract_digest
    || contentId('process-reference-followup-provider-parameters', response.parameters)
      !== contentId('process-reference-followup-provider-parameters', intendedIdentity.parameters)
    || (intendedIdentity.provider === 'codex-cli'
      && providerResponseReference(response)?.journal_configured !== true)
    || !Number.isFinite(usage?.input_tokens) || usage.input_tokens < 0
    || !Number.isFinite(usage?.output_tokens) || usage.output_tokens < 0
    || (!reportedCost && !unreportedCost)) {
    throw new Error('REFERENCE_FOLLOWUP_PROVIDER_ENVELOPE_INVALID');
  }
}

function assertStoredModelRecord(record) {
  const { model_run_id: id, ...body } = record;
  if (id !== contentId('process-reference-followup-provider-model-run', body)
    || requestDigest(record.request) !== record.request_digest
    || record.request?.followup_batch_id !== record.followup_batch_id
    || !['RECEIVED', 'TRANSPORT_FAILED'].includes(record.status)
    || (record.status === 'RECEIVED') !== Object.hasOwn(record, 'raw_response')
    || (record.status === 'RECEIVED' && record.response_digest
      !== contentId('process-reference-followup-provider-response', record.raw_response))
    || (record.provider_failure_reference && !providerFailureReference({
      codex_cli_failure_reference: record.provider_failure_reference }))
    || (record.status === 'RECEIVED' && record.provider === 'codex-cli'
      && (!record.provider_response_reference
        || JSON.stringify(record.provider_response_reference)
        !== JSON.stringify(providerResponseReference(record.raw_response))))) {
    throw new Error('REFERENCE_FOLLOWUP_STORED_MODEL_RUN_INVALID');
  }
}

function resultFor(run, store) {
  const bundle = run.process_reference_followup_id
    ? store.getBundle(run.process_reference_followup_id) : null;
  return { status: run.status, reference_followup_run_id: run.reference_followup_run_id,
    ...(run.pause_reason ? { pause_reason: run.pause_reason } : {}),
    ...(run.failure ? { failure: clone(run.failure) } : {}), bundle: bundle ? clone(bundle) : null };
}

function validateStoredRun(run, expected, store) {
  if (!sameBinding(run, expected) || !Number.isSafeInteger(run.version) || run.version < 0
    || !['queued', 'partial', 'ready', 'failed'].includes(run.status)
    || typeof run.terminal !== 'boolean' || !Array.isArray(run.model_run_ids)
    || new Set(run.model_run_ids).size !== run.model_run_ids.length
    || !run.claims || typeof run.claims !== 'object' || Array.isArray(run.claims)
    || Object.entries(run.claims).some(([digest, claim]) => claim?.request_digest !== digest
      || typeof claim.followup_batch_id !== 'string' || typeof claim.claim_id !== 'string'
      || typeof claim.claimed_at !== 'string')) {
    throw new Error('REFERENCE_FOLLOWUP_STORED_RUN_INVALID');
  }
  const records = store.listModelRuns(run.reference_followup_run_id);
  records.forEach(assertStoredModelRecord);
  const savedIds = records.map(row => row.model_run_id);
  const prefixValid = JSON.stringify(savedIds.slice(0, run.model_run_ids.length))
    === JSON.stringify(run.model_run_ids);
  const orphan = savedIds.length === run.model_run_ids.length + 1
    ? records.at(-1) : null;
  if (!prefixValid || savedIds.length > run.model_run_ids.length + 1
    || (orphan && (run.terminal || !run.claims[orphan.request_digest]
      || run.claims[orphan.request_digest].followup_batch_id !== orphan.followup_batch_id))
    || (run.terminal !== Boolean(run.process_reference_followup_id))
    || (run.status === 'failed' && !run.failure)) {
    throw new Error('REFERENCE_FOLLOWUP_STORED_RUN_INVALID');
  }
  let invalidEnvelope = null;
  if (!(run.status === 'failed'
    && run.failure?.code === 'REFERENCE_FOLLOWUP_PROVIDER_ENVELOPE_INVALID')) {
    records.slice(0, run.model_run_ids.length).filter(row => row.status === 'RECEIVED')
      .forEach(row => {
        try { assertProviderEnvelope(row.raw_response, run.provider_identity); } catch (error) {
          const claim = run.claims[row.request_digest];
          const recoverable = error.message === 'REFERENCE_FOLLOWUP_PROVIDER_ENVELOPE_INVALID'
            && !run.terminal && ['queued', 'partial'].includes(run.status)
            && row.model_run_id === run.model_run_ids.at(-1)
            && claim?.followup_batch_id === row.followup_batch_id;
          if (!recoverable || invalidEnvelope) throw error;
          invalidEnvelope = row;
        }
      });
  }
  if (run.process_reference_followup_id) {
    const bundle = store.getBundle(run.process_reference_followup_id);
    if (!bundle || bundle.process_reference_followup_id !== run.process_reference_followup_id
      || bundle.process_reference_followup_id !== contentId('process-reference-followup',
        Object.fromEntries(Object.entries(bundle).filter(([key]) => key !== 'process_reference_followup_id')))
      || bundle.base_analysis_snapshot_id !== run.base_analysis_snapshot_id
      || !['ready', 'partial'].includes(bundle.status) || run.status !== bundle.status) {
      throw new Error('REFERENCE_FOLLOWUP_STORED_BUNDLE_INVALID');
    }
  }
  return { records, orphan, invalidEnvelope };
}

async function revalidateStoredResponse(provider, record, request) {
  if (record.provider !== 'codex-cli') return clone(record.raw_response);
  if (record.provider_response_reference?.journal_configured !== true
    || typeof provider?.revalidateSavedResponse !== 'function') {
    throw new Error('REFERENCE_FOLLOWUP_DURABLE_JOURNAL_REQUIRED');
  }
  const revalidated = await provider.revalidateSavedResponse(clone(request),
    clone(record.provider_response_reference));
  if (JSON.stringify(revalidated) !== JSON.stringify(record.raw_response)) {
    throw new Error('REFERENCE_FOLLOWUP_SAVED_RESPONSE_MISMATCH');
  }
  return clone(revalidated);
}

async function reconstructStoredBundle({ snapshot, sourceAudit, idempotencyKey, limits,
  run, records, store, provider, profile, repairTargets }) {
  const used = new Set();
  const replay = { complete: async request => {
    const digest = requestDigest(request);
    const matches = records.filter(row => row.request_digest === digest && row.status === 'RECEIVED');
    if (matches.length !== 1 || JSON.stringify(matches[0].request) !== JSON.stringify(request)) {
      throw new Error('REFERENCE_FOLLOWUP_STORED_MODEL_RUN_INVALID');
    }
    used.add(matches[0].model_run_id);
    return revalidateStoredResponse(provider, matches[0], request);
  } };
  const result = await runProcessReferenceFollowup({ analysis_snapshot: snapshot,
    candidate_source_audit: sourceAudit, provider: replay, idempotency_key: idempotencyKey, limits,
    ...(profile == null ? {} : { reference_followup_profile: profile, repair_targets: repairTargets }) });
  const bundle = store.getBundle(run.process_reference_followup_id);
  if (result.status !== run.status || JSON.stringify(result.bundle) !== JSON.stringify(bundle)
    || records.some(row => row.status === 'RECEIVED' && !used.has(row.model_run_id))) {
    throw new Error('REFERENCE_FOLLOWUP_STORED_BUNDLE_INVALID');
  }
  return bundle;
}

async function revalidateStoredFailure({ snapshot, sourceAudit, idempotencyKey, limits,
  run, records, provider, profile, repairTargets }) {
  const received = records.filter(row => row.status === 'RECEIVED');
  if (received.length === 0) return;
  const checked = new Map();
  for (const record of received) {
    const response = await revalidateStoredResponse(provider, record, record.request);
    try { assertProviderEnvelope(response, run.provider_identity); } catch (error) {
      if (error.message !== run.failure?.code || received.length !== 1
        || run.failure.request_digest !== record.request_digest
        || run.failure.followup_batch_id !== record.followup_batch_id) {
        throw new Error('REFERENCE_FOLLOWUP_STORED_FAILURE_INVALID');
      }
      return;
    }
    checked.set(record.request_digest, { record, response });
  }
  const used = new Set();
  let failingRecord = null;
  const replay = { complete: async request => {
    const saved = checked.get(requestDigest(request));
    if (!saved || JSON.stringify(saved.record.request) !== JSON.stringify(request)
      || used.has(saved.record.model_run_id)) {
      throw new Error('REFERENCE_FOLLOWUP_STORED_MODEL_RUN_INVALID');
    }
    used.add(saved.record.model_run_id);
    failingRecord = saved.record;
    return clone(saved.response);
  } };
  let reproduced = null;
  try {
    await runProcessReferenceFollowup({ analysis_snapshot: snapshot,
      candidate_source_audit: sourceAudit, provider: replay,
      idempotency_key: idempotencyKey, limits,
      ...(profile == null ? {} : { reference_followup_profile: profile, repair_targets: repairTargets }) });
  } catch (error) { reproduced = safeFailureCode(error); }
  if (!reproduced || reproduced !== run.failure?.code || !failingRecord
    || run.failure.request_digest !== failingRecord.request_digest
    || run.failure.followup_batch_id !== failingRecord.followup_batch_id
    || used.size !== received.length) {
    throw new Error('REFERENCE_FOLLOWUP_STORED_FAILURE_INVALID');
  }
}

function readProcessReferenceFollowupStatus({ analysis_snapshot: snapshot,
  candidate_source_audit: sourceAudit = null, store, idempotency_key: idempotencyKey, limits = {},
  reference_followup_profile: profile = null, repair_targets: repairTargets }) {
  if (!store || typeof store.findRunByIdempotencyKey !== 'function') {
    throw new TypeError('REFERENCE_FOLLOWUP_STORE_REQUIRED');
  }
  const run = store.findRunByIdempotencyKey(idempotencyKey);
  if (!run) return null;
  const expected = binding(snapshot, sourceAudit, limits, run.provider_identity, profile, repairTargets);
  const expectedId = contentId('process-reference-followup-run', { idempotency_key: idempotencyKey, ...expected });
  if (run.reference_followup_run_id !== expectedId || run.idempotency_key !== idempotencyKey) {
    throw new Error('REFERENCE_FOLLOWUP_STORED_RUN_INVALID');
  }
  const validated = validateStoredRun(run, expected, store);
  return { status: run.status, reference_followup_run_id: run.reference_followup_run_id,
    terminal: run.terminal, process_reference_followup_id: run.process_reference_followup_id,
    model_run_count: validated.records.length,
    ...(validated.orphan ? { pause_reason: validated.orphan.status === 'RECEIVED'
      ? 'SAVED_RESPONSE_AWAITING_RECOVERY' : 'SAVED_FAILURE_AWAITING_RECOVERY' }
      : ['queued', 'partial'].includes(run.status) && Object.keys(run.claims).length > 0
        ? { pause_reason: 'REQUEST_OWNERSHIP_UNRESOLVED' }
        : run.pause_reason ? { pause_reason: run.pause_reason } : {}),
    ...(run.failure ? { failure: clone(run.failure) } : {}) };
}

class RunnerPause extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

class SavedFailure extends Error {}

async function runDurableProcessReferenceFollowup({ analysis_snapshot: snapshot,
  candidate_source_audit: sourceAudit = null, provider, store, idempotency_key: idempotencyKey,
  limits = {}, max_model_calls: maxModelCalls = Number.POSITIVE_INFINITY,
  should_pause: shouldPause = null, signal = null, clock = () => new Date().toISOString(),
  reference_followup_profile: profile = null, repair_targets: repairTargets }) {
  if (!store || typeof store.findRunByIdempotencyKey !== 'function') {
    throw new TypeError('REFERENCE_FOLLOWUP_STORE_REQUIRED');
  }
  if (typeof idempotencyKey !== 'string' || idempotencyKey.length === 0) {
    throw new TypeError('REFERENCE_FOLLOWUP_IDEMPOTENCY_KEY_REQUIRED');
  }
  if ((!Number.isSafeInteger(maxModelCalls) || maxModelCalls < 0)
    && maxModelCalls !== Number.POSITIVE_INFINITY) {
    throw new TypeError('REFERENCE_FOLLOWUP_MODEL_CALL_BUDGET_INVALID');
  }
  const identity = contractIdentity(profile);
  const expected = binding(snapshot, sourceAudit, limits, intendedProviderIdentity(provider, identity),
    profile, repairTargets);
  let run = store.findRunByIdempotencyKey(idempotencyKey);
  if (run && !sameBinding(run, expected)) throw new Error('REFERENCE_FOLLOWUP_RUN_IDEMPOTENCY_CONFLICT');
  let validated = run ? validateStoredRun(run, expected, store) : { records: [], orphan: null };
  if (run && validated.orphan) {
    let invalidEnvelope = false;
    if (validated.orphan.status === 'RECEIVED') {
      try { assertProviderEnvelope(validated.orphan.raw_response, run.provider_identity); } catch (error) {
        if (error.message !== 'REFERENCE_FOLLOWUP_PROVIDER_ENVELOPE_INVALID') throw error;
        invalidEnvelope = true;
      }
    }
    run = store.updateRun(run.reference_followup_run_id, run.version, {
      model_run_ids: [...run.model_run_ids, validated.orphan.model_run_id],
      ...(validated.orphan.status === 'TRANSPORT_FAILED' || invalidEnvelope
        ? { status: 'failed', pause_reason: null,
          failure: { code: invalidEnvelope ? 'REFERENCE_FOLLOWUP_PROVIDER_ENVELOPE_INVALID'
            : validated.orphan.error_code,
          request_digest: validated.orphan.request_digest,
          followup_batch_id: validated.orphan.followup_batch_id } } : {}),
      updated_at: clock()
    });
    validated = validateStoredRun(run, expected, store);
  }
  if (run && validated.invalidEnvelope) {
    run = store.updateRun(run.reference_followup_run_id, run.version, { status: 'failed', pause_reason: null,
      failure: { code: 'REFERENCE_FOLLOWUP_PROVIDER_ENVELOPE_INVALID',
        request_digest: validated.invalidEnvelope.request_digest,
        followup_batch_id: validated.invalidEnvelope.followup_batch_id }, updated_at: clock()
    });
    validated = validateStoredRun(run, expected, store);
  }
  if (run?.terminal) {
    await reconstructStoredBundle({ snapshot, sourceAudit, idempotencyKey, limits,
      run, records: validated.records, store, provider, profile, repairTargets });
    return resultFor(run, store);
  }
  if (run?.status === 'failed') {
    await revalidateStoredFailure({ snapshot, sourceAudit, idempotencyKey, limits,
      run, records: validated.records, provider, profile, repairTargets });
    return resultFor(run, store);
  }

  const probe = new RunnerPause('PLAN_READY');
  let noWorkResult = null;
  try {
    noWorkResult = await runProcessReferenceFollowup({ analysis_snapshot: snapshot,
      candidate_source_audit: sourceAudit, idempotency_key: idempotencyKey, limits,
      ...(profile == null ? {} : { reference_followup_profile: profile, repair_targets: repairTargets }),
      provider: { complete: async () => { throw probe; } } });
  } catch (error) {
    if (error !== probe) throw error;
  }
  if (!run) {
    const body = { idempotency_key: idempotencyKey, ...expected };
    run = { reference_followup_run_id: contentId('process-reference-followup-run', body), ...body,
      version: 0, status: 'queued', terminal: false, model_run_ids: [], claims: {},
      process_reference_followup_id: null, pause_reason: null, failure: null,
      created_at: clock(), updated_at: clock() };
    store.putRun(run);
  }
  if (noWorkResult) {
    store.putBundle(noWorkResult.bundle);
    run = store.updateRun(run.reference_followup_run_id, run.version, { status: noWorkResult.status,
      terminal: true, process_reference_followup_id: noWorkResult.bundle.process_reference_followup_id,
      pause_reason: null, updated_at: clock() });
    return resultFor(run, store);
  }

  let calls = 0;
  let currentRequestDigest = null;
  let currentBatchId = null;
  const durableProvider = { complete: async request => {
    currentRequestDigest = requestDigest(request);
    currentBatchId = request.followup_batch_id;
    const saved = store.listModelRuns(run.reference_followup_run_id)
      .filter(row => row.request_digest === currentRequestDigest);
    saved.forEach(assertStoredModelRecord);
    if (saved.length > 1) throw new Error('REFERENCE_FOLLOWUP_STORED_MODEL_RUN_INVALID');
    if (saved[0]?.status === 'RECEIVED') {
      return revalidateStoredResponse(provider, saved[0], request);
    }
    if (saved[0]?.status === 'TRANSPORT_FAILED') throw new SavedFailure(saved[0].error_code);
    if (signal?.aborted || calls >= maxModelCalls
      || (shouldPause && await shouldPause({ phase: 'BEFORE_MODEL_CALL',
        reference_followup_run: clone(run), request: clone(request), model_calls: calls }))) {
      throw new RunnerPause(signal?.aborted ? 'ABORTED' : calls >= maxModelCalls
        ? 'MODEL_CALL_BUDGET_REACHED' : 'PAUSE_REQUESTED');
    }
    const existingClaim = run.claims[currentRequestDigest];
    if (existingClaim) throw new RunnerPause('REQUEST_OWNERSHIP_UNRESOLVED');
    const claim = { claim_id: `process-reference-followup-claim:${crypto.randomUUID()}`,
      request_digest: currentRequestDigest, followup_batch_id: currentBatchId, claimed_at: clock() };
    try {
      run = store.updateRun(run.reference_followup_run_id, run.version, {
        status: 'partial', claims: { ...run.claims, [currentRequestDigest]: claim }, updated_at: clock()
      });
    } catch (error) {
      if (!String(error.message).startsWith('REFERENCE_FOLLOWUP_RUN_VERSION_CONFLICT:')) throw error;
      run = store.getRun(run.reference_followup_run_id);
      throw new RunnerPause('CONCURRENT_PROGRESS');
    }
    const startedAt = clock();
    let response;
    try {
      calls += 1;
      response = await provider.complete(clone(request));
    } catch (error) {
      const record = modelRecord({ run, request, status: 'TRANSPORT_FAILED',
        errorCode: safeFailureCode(error), failureReference: providerFailureReference(error),
        startedAt, endedAt: clock() });
      store.putModelRun(record);
      run = store.updateRun(run.reference_followup_run_id, run.version, { status: 'failed',
        model_run_ids: [...run.model_run_ids, record.model_run_id], pause_reason: null,
        failure: { code: record.error_code, request_digest: currentRequestDigest,
          followup_batch_id: currentBatchId }, updated_at: clock() });
      throw new SavedFailure(record.error_code);
    }
    try {
      clone(response);
    } catch {
      const code = 'REFERENCE_FOLLOWUP_PROVIDER_RESPONSE_NOT_SERIALISABLE';
      const record = modelRecord({ run, request, status: 'TRANSPORT_FAILED', errorCode: code,
        startedAt, endedAt: clock() });
      store.putModelRun(record);
      run = store.updateRun(run.reference_followup_run_id, run.version, { status: 'failed',
        model_run_ids: [...run.model_run_ids, record.model_run_id], pause_reason: null,
        failure: { code, request_digest: currentRequestDigest,
          followup_batch_id: currentBatchId }, updated_at: clock() });
      throw new SavedFailure(code);
    }
    const record = modelRecord({ run, request, response, received: true, status: 'RECEIVED',
      startedAt, endedAt: clock() });
    store.putModelRun(record);
    run = store.updateRun(run.reference_followup_run_id, run.version, {
      model_run_ids: [...run.model_run_ids, record.model_run_id], updated_at: clock()
    });
    assertProviderEnvelope(response, run.provider_identity);
    if (shouldPause && await shouldPause({ phase: 'AFTER_RESPONSE_SAVED',
      reference_followup_run: clone(run), request: clone(request), model_calls: calls })) {
      throw new RunnerPause('PAUSE_AFTER_RESPONSE_SAVED');
    }
    return clone(response);
  } };

  let result;
  try {
    result = await runProcessReferenceFollowup({ analysis_snapshot: snapshot,
      candidate_source_audit: sourceAudit, provider: durableProvider,
      idempotency_key: idempotencyKey, limits,
      ...(profile == null ? {} : { reference_followup_profile: profile, repair_targets: repairTargets }) });
  } catch (error) {
    if (error instanceof RunnerPause) {
      run = store.updateRun(run.reference_followup_run_id, run.version, { status: 'partial',
        pause_reason: error.reason, updated_at: clock() });
      return resultFor(run, store);
    }
    if (error instanceof SavedFailure) return resultFor(run, store);
    const code = safeFailureCode(error);
    run = store.updateRun(run.reference_followup_run_id, run.version, { status: 'failed', pause_reason: null,
      failure: { code, request_digest: currentRequestDigest, followup_batch_id: currentBatchId },
      updated_at: clock() });
    return resultFor(run, store);
  }
  store.putBundle(result.bundle);
  run = store.updateRun(run.reference_followup_run_id, run.version, { status: result.status, terminal: true,
    process_reference_followup_id: result.bundle.process_reference_followup_id,
    pause_reason: null, failure: null, claims: {}, updated_at: clock() });
  return resultFor(run, store);
}

module.exports = { RUNNER_VERSION, readProcessReferenceFollowupStatus,
  runDurableProcessReferenceFollowup };
