'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { modelRequestDigest } = require('./phase1a-model-provider');
const { createFilePhase1AStore } = require('./phase1a-store');
const { createFileCodexCliResponseJournal } = require('./codex-cli-response-journal');
const { RESPONSE_PARSER_VERSION, parseCodexJsonLines } = require('./codex-cli-model-provider');

const JOURNAL_FILE = /^[a-f0-9]{64}\.json$/;
const PRIOR_PARSER_VERSION = 'storylines-codex-cli-jsonl/1.0.0';
const PARSER_COMPATIBILITY_BASIS = 'storylines-codex-cli-parser-compatibility/1.0-to-1.1';
const SAME_PARSER_BASIS = 'storylines-codex-cli-parser-compatibility/same-version';
const APPLIED_CHECKPOINT_VERSION = 'storylines-ordinary-analysis-replay-checkpoint/1.0.0';

function clone(value) { return JSON.parse(JSON.stringify(value)); }

function exactSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return false;
  const { analysis_snapshot_id: snapshotId, ...body } = snapshot;
  return snapshotId === contentId('analysis-snapshot', body);
}

function appliedCheckpointBody(proof, runResult, snapshotId) {
  const ready = runResult.status === 'ready';
  return { version: APPLIED_CHECKPOINT_VERSION, analysis_run_id: proof.analysis_run_id,
    analysis_snapshot_id: snapshotId, completed_source_units: runResult.completed_source_units,
    total_source_units: runResult.total_source_units,
    applied_source_unit_id: proof.failed_source_unit_id,
    producer_model_run_id: proof.model_run_id, state: ready ? 'READY' : 'PAUSED',
    ...(ready ? { candidate_source_audit_id:
      runResult.source_audit.candidate_source_audit_id } : {}) };
}

function exactAppliedCheckpoint(checkpoint) {
  if (!checkpoint || typeof checkpoint !== 'object' || Array.isArray(checkpoint)) return false;
  const { applied_checkpoint_id: checkpointId, ...body } = checkpoint;
  return checkpointId === contentId('ordinary-analysis-replay-checkpoint', body);
}

function extractionIdentity(profile) {
  const contractVersion = profile?.process_contract_version || profile?.contract_version;
  if (typeof profile?.profile_id !== 'string' || typeof profile.version !== 'string'
    || typeof contractVersion !== 'string') throw new Error();
  return { profile_id: profile.profile_id, version: profile.version,
    contract_version: contractVersion,
    digest: contentId('ordinary-analysis-profile', profile).split(':')[1] };
}

function journalRecords(directory) {
  const records = [];
  for (const name of fs.readdirSync(directory).filter(value => JOURNAL_FILE.test(value)).sort()) {
    const file = path.join(directory, name);
    const metadata = fs.lstatSync(file);
    if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > 16 * 1024 * 1024) {
      throw new Error('ORDINARY_ANALYSIS_SAVED_RESPONSE_UNVERIFIED');
    }
    let record;
    try { record = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {
      throw new Error('ORDINARY_ANALYSIS_SAVED_RESPONSE_UNVERIFIED');
    }
    records.push(record);
  }
  return records;
}

function acceptedParser(saved) {
  const acceptedVersions = saved.validations?.filter(row => row.state === 'ACCEPTED'
    && row.result_code === 'ACCEPTED').map(row => row.parser_version) || [];
  if (acceptedVersions.includes(RESPONSE_PARSER_VERSION)) return RESPONSE_PARSER_VERSION;
  if (RESPONSE_PARSER_VERSION === 'storylines-codex-cli-jsonl/1.1.0'
    && acceptedVersions.includes(PRIOR_PARSER_VERSION)) return PRIOR_PARSER_VERSION;
  return null;
}

function verifySavedResponse({ directory, store, run, modelRunId, failedSourceUnitId,
  requestDigest, journalAttemptId, durableInvocationIdentity, describeRequestIdentity } = {}) {
  if (typeof describeRequestIdentity !== 'function') throw new Error();
  const modelRuns = store.listModelRuns(run.analysis_run_id).filter(record =>
    record.model_run_id === modelRunId && record.status === 'COMPLETED'
    && record.request?.source_unit?.source_unit_id === failedSourceUnitId);
  if (modelRuns.length !== 1) throw new Error();
  const modelRun = modelRuns[0];
  const response = modelRun.response;
  if (modelRun.analysis_run_id !== run.analysis_run_id
    || modelRun.purpose !== 'source-unit-extraction'
    || modelRun.request?.purpose !== modelRun.purpose
    || modelRun.prompt_template_digest !== modelRun.request?.prompt_template?.digest
    || modelRun.extraction_profile_version !== run.extraction_profile?.version
    || modelRun.extraction_profile_version !== modelRun.request?.extraction_profile?.version
    || modelRun.source_unit_digest !== modelRun.request?.source_unit?.text_sha256
    || response?.provider !== 'codex-cli'
    || response.model !== durableInvocationIdentity?.requested_model
    || typeof response.parameters?.output_contract_version !== 'string'
    || typeof response.parameters?.output_contract_digest !== 'string') throw new Error();
  if (modelRun.request_digest !== modelRequestDigest(modelRun.request)
    || modelRun.response_digest !== contentId('model-response', response)) throw new Error();
  const stableRecord = { analysis_run_id: modelRun.analysis_run_id,
    purpose: modelRun.purpose, request_digest: modelRun.request_digest,
    response_digest: modelRun.response_digest,
    prompt_template_digest: modelRun.prompt_template_digest,
    extraction_profile_version: modelRun.extraction_profile_version,
    source_unit_digest: modelRun.source_unit_digest, status: modelRun.status,
    response: clone(modelRun.response) };
  if (modelRun.model_run_id !== contentId('model-run', stableRecord)) throw new Error();
  const described = describeRequestIdentity(clone(modelRun.request));
  const expectedInvocation = { ...clone(durableInvocationIdentity),
    output_contract_version: response.parameters.output_contract_version,
    output_contract_digest: response.parameters.output_contract_digest };
  if (!described || typeof described.request_digest !== 'string'
    || !/^[a-f0-9]{64}$/.test(described.request_digest)
    || (requestDigest !== undefined && described.request_digest !== requestDigest)
    || !isDeepStrictEqual(described.provider_invocation, expectedInvocation)) throw new Error();
  const journalDirectory = path.join(directory, 'cli-responses');
  const journalMetadata = fs.lstatSync(journalDirectory);
  if (!journalMetadata.isDirectory() || journalMetadata.isSymbolicLink()) throw new Error();
  const journal = createFileCodexCliResponseJournal({ directory: journalDirectory });
  const attemptIds = journalAttemptId === undefined
    ? journalRecords(journalDirectory).filter(record => record?.state === 'RECEIVED'
      && record.request_digest === described.request_digest
      && isDeepStrictEqual(record.provider_invocation, described.provider_invocation))
      .map(record => record.attempt_id)
    : [journalAttemptId];
  const matches = [];
  for (const attemptId of attemptIds) {
    const saved = journal.readReceivedAttempt({ attempt_id: attemptId,
      request_digest: described.request_digest,
      provider_invocation: described.provider_invocation });
    const priorParserVersion = acceptedParser(saved);
    if (priorParserVersion === null
      || saved.response.exit_code !== 0 || saved.response.final_response_state !== 'PRESENT') continue;
    const parsed = parseCodexJsonLines(saved.response.stdout, {
      nativeFinalState: saved.response.final_response_state,
      nativeFinalResponse: saved.response.final_response, nativeFinalRequired: true });
    if (isDeepStrictEqual(parsed.output, response.output)
      && isDeepStrictEqual(parsed.usage, response.usage)
      && isDeepStrictEqual(parsed.diagnostics || null, response.diagnostics || null)) {
      matches.push({ attempt_id: saved.attempt_id, request_digest: described.request_digest,
        prior_parser_version: priorParserVersion,
        compatibility_basis: priorParserVersion === RESPONSE_PARSER_VERSION
          ? SAME_PARSER_BASIS : PARSER_COMPATIBILITY_BASIS });
    }
  }
  if (matches.length !== 1) throw new Error();
  return { model_run: modelRun, ...matches[0] };
}

function prepareSavedResponseRecovery({ directory, sourceBundleId,
  extractionProfileIdentity, durableInvocationIdentity, describeRequestIdentity } = {}) {
  try {
    const store = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true });
    const runs = store.listRuns().filter(run => run.source_bundle_id === sourceBundleId
      && run.extraction_profile_id === extractionProfileIdentity.profile_id
      && isDeepStrictEqual(extractionIdentity(run.extraction_profile), extractionProfileIdentity)
      && run.failed_source_unit_ids?.length === 1
      && run.completed_source_unit_ids?.length < run.ordered_section?.source_unit_ids?.length);
    if (runs.length !== 1) throw new Error();
    const run = runs[0];
    const failedSourceUnitId = run.failed_source_unit_ids[0];
    if (run.ordered_section.source_unit_ids[run.completed_source_unit_ids.length]
      !== failedSourceUnitId) throw new Error();
    const modelRuns = store.listModelRuns(run.analysis_run_id).filter(record =>
      record.status === 'COMPLETED'
      && record.request?.source_unit?.source_unit_id === failedSourceUnitId);
    if (modelRuns.length !== 1) throw new Error();
    const modelRun = modelRuns[0];
    const verified = verifySavedResponse({ directory, store, run,
      modelRunId: modelRun.model_run_id, failedSourceUnitId,
      durableInvocationIdentity, describeRequestIdentity });
    return Object.freeze({ analysis_run_id: run.analysis_run_id,
      analysis_snapshot_id: run.analysis_snapshot_id,
      completed_source_units: run.completed_source_unit_ids.length,
      failed_source_unit_id: failedSourceUnitId, model_run_id: modelRun.model_run_id,
      request_digest: verified.request_digest,
      prior_parser_version: verified.prior_parser_version,
      target_parser_version: RESPONSE_PARSER_VERSION,
      compatibility_basis: verified.compatibility_basis,
      journal_attempt_id: verified.attempt_id });
  } catch (error) {
    const failure = new Error('ORDINARY_ANALYSIS_SAVED_RESPONSE_UNVERIFIED');
    failure.cause = error;
    throw failure;
  }
}

function verifySavedResponseRecoveryProof({ directory, proof,
  durableInvocationIdentity, describeRequestIdentity } = {}) {
  try {
    const store = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true });
    const run = store.getRun(proof.analysis_run_id);
    if (!run) throw new Error();
    const verified = verifySavedResponse({ directory, store, run,
      modelRunId: proof.model_run_id, failedSourceUnitId: proof.failed_source_unit_id,
      requestDigest: proof.request_digest, journalAttemptId: proof.journal_attempt_id,
      durableInvocationIdentity, describeRequestIdentity });
    if (verified.prior_parser_version !== proof.prior_parser_version
      || proof.target_parser_version !== RESPONSE_PARSER_VERSION
      || verified.compatibility_basis !== proof.compatibility_basis) throw new Error();
    const baseSnapshot = store.getSnapshot(proof.analysis_snapshot_id);
    if (!exactSnapshot(baseSnapshot)
      || baseSnapshot.analysis_run_id !== proof.analysis_run_id) throw new Error();
    return Object.freeze({ store, run });
  } catch (error) {
    const failure = new Error('ORDINARY_ANALYSIS_SAVED_RESPONSE_UNVERIFIED');
    failure.cause = error;
    throw failure;
  }
}

function createSavedResponseAppliedCheckpoint(options = {}) {
  const { directory, proof, runResult } = options;
  verifyAppliedSavedResponse(options);
  const store = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true });
  const run = store.getRun(proof.analysis_run_id);
  const body = appliedCheckpointBody(proof, runResult, run.analysis_snapshot_id);
  return Object.freeze({ applied_checkpoint_id:
    contentId('ordinary-analysis-replay-checkpoint', body), ...body });
}

function verifySavedResponseAppliedCheckpoint({ directory, proof, checkpoint } = {}) {
  try {
    if (!exactAppliedCheckpoint(checkpoint)
      || checkpoint.version !== APPLIED_CHECKPOINT_VERSION
      || checkpoint.analysis_run_id !== proof.analysis_run_id
      || checkpoint.completed_source_units !== proof.completed_source_units + 1
      || checkpoint.applied_source_unit_id !== proof.failed_source_unit_id
      || checkpoint.producer_model_run_id !== proof.model_run_id
      || !['PAUSED', 'READY'].includes(checkpoint.state)) throw new Error();
    const store = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true });
    const run = store.getRun(proof.analysis_run_id);
    const snapshot = store.getSnapshot(checkpoint.analysis_snapshot_id);
    const processed = snapshot?.execution_coverage?.processed_source_unit_ids;
    const coverage = snapshot?.coverage_records?.filter(record =>
      record.source_unit_id === proof.failed_source_unit_id) || [];
    const currentSnapshot = run && store.getSnapshot(run.analysis_snapshot_id);
    const currentProcessed = currentSnapshot?.execution_coverage?.processed_source_unit_ids;
    const currentSnapshotCoverage = currentSnapshot?.coverage_records?.filter(record =>
      record.source_unit_id === proof.failed_source_unit_id) || [];
    const currentCoverage = run?.unit_results?.[proof.failed_source_unit_id]?.coverage_record;
    if (!run || checkpoint.total_source_units !== run.ordered_section.source_unit_ids.length
      || !exactSnapshot(snapshot) || snapshot.analysis_run_id !== proof.analysis_run_id
      || !Array.isArray(processed) || processed.length !== checkpoint.completed_source_units
      || processed[proof.completed_source_units] !== proof.failed_source_unit_id
      || coverage.length !== 1 || coverage[0].model_run_id !== proof.model_run_id
      || run.completed_source_unit_ids.length < processed.length
      || !isDeepStrictEqual(run.completed_source_unit_ids.slice(0, processed.length), processed)
      || !isDeepStrictEqual(currentCoverage, coverage[0])
      || !exactSnapshot(currentSnapshot)
      || currentSnapshot.analysis_run_id !== proof.analysis_run_id
      || !Array.isArray(currentProcessed)
      || !isDeepStrictEqual(currentProcessed, run.completed_source_unit_ids)
      || currentSnapshotCoverage.length !== 1
      || !isDeepStrictEqual(currentSnapshotCoverage[0], coverage[0])
      || (checkpoint.state === 'READY')
        !== Object.hasOwn(checkpoint, 'candidate_source_audit_id')) throw new Error();
    return true;
  } catch (error) {
    const failure = new Error('ORDINARY_ANALYSIS_SAVED_RESPONSE_UNVERIFIED');
    failure.cause = error;
    throw failure;
  }
}

function inspectSavedResponseRecovery({ directory, proof,
  durableInvocationIdentity, describeRequestIdentity, readStatus, sourceAuditProfile } = {}) {
  try {
    const { store, run } = verifySavedResponseRecoveryProof({ directory, proof,
      durableInvocationIdentity, describeRequestIdentity });
    if (run.analysis_snapshot_id === proof.analysis_snapshot_id
      && run.completed_source_unit_ids.length === proof.completed_source_units
      && run.failed_source_unit_ids.length === 1
      && run.failed_source_unit_ids[0] === proof.failed_source_unit_id) {
      return Object.freeze({ state: 'PENDING' });
    }
    if (run.analysis_snapshot_id === proof.analysis_snapshot_id
      || run.completed_source_unit_ids.length !== proof.completed_source_units + 1
      || run.completed_source_unit_ids.at(-1) !== proof.failed_source_unit_id
      || run.failed_source_unit_ids.some(sourceUnitId => sourceUnitId === proof.failed_source_unit_id
        || sourceUnitId !== run.ordered_section.source_unit_ids[run.completed_source_unit_ids.length])
      || !Object.hasOwn(run.unit_results, proof.failed_source_unit_id)) throw new Error();
    const coverage = run.unit_results[proof.failed_source_unit_id]?.coverage_record;
    const snapshot = store.getSnapshot(run.analysis_snapshot_id);
    const snapshotCoverage = snapshot?.coverage_records?.filter(record =>
      record.source_unit_id === proof.failed_source_unit_id) || [];
    if (coverage?.model_run_id !== proof.model_run_id
      || !exactSnapshot(snapshot) || snapshot.analysis_run_id !== proof.analysis_run_id
      || snapshotCoverage.length !== 1
      || snapshotCoverage[0].model_run_id !== proof.model_run_id
      || !isDeepStrictEqual(snapshotCoverage[0], coverage)) throw new Error();
    const runResult = { analysis_run_id: run.analysis_run_id,
      completed_source_units: run.completed_source_unit_ids.length,
      total_source_units: run.ordered_section.source_unit_ids.length };
    if (run.completed_source_unit_ids.length === run.ordered_section.source_unit_ids.length
      && typeof readStatus === 'function') {
      const status = readStatus({ directory, sourceAuditProfile });
      const matching = status.runs?.filter(row => row.analysis_run_id === run.analysis_run_id) || [];
      const ready = matching.length === 1 && matching[0].saved_status === 'ready'
        && matching[0].analysis_snapshot_id === run.analysis_snapshot_id
        && matching[0].processed_source_units === runResult.completed_source_units
        && matching[0].total_source_units === runResult.total_source_units
        && matching[0].source_audit?.status === 'ready'
        && /^candidate-source-audit:[a-f0-9]{64}$/.test(
          matching[0].source_audit.candidate_source_audit_id || '');
      if (ready) Object.assign(runResult, { status: 'ready', analysis_status: 'ready',
        analysis_snapshot_id: run.analysis_snapshot_id,
        source_audit: clone(matching[0].source_audit) });
    }
    if (runResult.status !== 'ready') runResult.paused = true;
    return Object.freeze({ state: 'APPLIED', run_result: runResult });
  } catch (error) {
    const failure = new Error('ORDINARY_ANALYSIS_SAVED_RESPONSE_UNVERIFIED');
    failure.cause = error;
    throw failure;
  }
}

function verifyAppliedSavedResponse({ directory, proof, runResult,
  durableInvocationIdentity, describeRequestIdentity, readStatus, sourceAuditProfile } = {}) {
  try {
    const inspected = inspectSavedResponseRecovery({ directory, proof,
      durableInvocationIdentity, describeRequestIdentity, readStatus, sourceAuditProfile });
    if (inspected.state !== 'APPLIED'
      || runResult?.analysis_run_id !== inspected.run_result.analysis_run_id
      || runResult.completed_source_units !== inspected.run_result.completed_source_units
      || runResult.total_source_units !== inspected.run_result.total_source_units
      || (inspected.run_result.status === 'ready'
        ? runResult.status !== 'ready' || runResult.analysis_status !== 'ready'
          || runResult.analysis_snapshot_id !== inspected.run_result.analysis_snapshot_id
          || runResult.source_audit?.status !== 'ready'
          || runResult.source_audit.candidate_source_audit_id
            !== inspected.run_result.source_audit.candidate_source_audit_id
        : runResult.paused !== true)) throw new Error();
    return true;
  } catch (error) {
    const failure = new Error('ORDINARY_ANALYSIS_SAVED_RESPONSE_UNVERIFIED');
    failure.cause = error;
    throw failure;
  }
}

module.exports = { inspectSavedResponseRecovery, prepareSavedResponseRecovery,
  verifyAppliedSavedResponse, verifySavedResponseRecoveryProof,
  createSavedResponseAppliedCheckpoint, verifySavedResponseAppliedCheckpoint };
