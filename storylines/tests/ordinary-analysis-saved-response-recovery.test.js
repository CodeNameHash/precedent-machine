'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { createFileCodexCliResponseJournal }
  = require('../lib/storylines/codex-cli-response-journal');
const { RESPONSE_PARSER_VERSION, parseCodexJsonLines }
  = require('../lib/storylines/codex-cli-model-provider');
const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
const { readLocalStorylineStatus, runLocalStorylineAnalysis }
  = require('../lib/storylines/local-analysis-runner');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { createBackgroundSourceFixture }
  = require('./helpers/background-section-structure-fixture');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createLocalSourceBundle, saveLocalSourceBundle }
  = require('../lib/storylines/local-source-bundle');
const { createSavedResponseAppliedCheckpoint, inspectSavedResponseRecovery,
  prepareSavedResponseRecovery, verifyAppliedSavedResponse,
  verifySavedResponseAppliedCheckpoint }
  = require('../lib/storylines/ordinary-analysis-saved-response-recovery');

const runId = `analysis-run:${'1'.repeat(64)}`;
const oldSnapshotBody = { analysis_run_id: runId, coverage_records: [] };
const oldSnapshotId = contentId('analysis-snapshot', oldSnapshotBody);
const unitIds = [`source-unit:${'4'.repeat(64)}`, `source-unit:${'5'.repeat(64)}`];
const bundleId = `local-source-bundle:${'6'.repeat(64)}`;
const profileDefinition = { profile_id: 'phase2-process', version: '2.1.0',
  process_contract_version: 'test-process/1.0.0' };
const profile = { profile_id: profileDefinition.profile_id, version: profileDefinition.version,
  contract_version: profileDefinition.process_contract_version,
  digest: contentId('ordinary-analysis-profile', profileDefinition).split(':')[1] };
const invocation = { identity_version: 'test-invocation/1.0.0', provider: 'codex-cli',
  requested_model: 'test-model' };
const outputContract = { output_contract_version: 'test-output/1.0.0',
  output_contract_digest: '7'.repeat(64) };
const describeFixtureIdentity = () => ({ request_digest: '9'.repeat(64),
  provider_invocation: { ...invocation, ...outputContract } });
const output = { candidates: [], unresolved_references: [],
  proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };

function responseLines(selectedOutput = output) {
  return [{ type: 'thread.started', thread_id: 'thread-test' }, { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(selectedOutput) } },
    { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0,
      cache_write_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 } }]
    .map(JSON.stringify).join('\n');
}

function fixture(t, state = 'RECEIVED', selectedOutput = output,
  parserVersion = 'storylines-codex-cli-jsonl/1.0.0', orderedUnitIds = unitIds) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-saved-recovery-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const analysisDirectory = path.join(directory, 'analysis');
  const store = createFilePhase1AStore({ directory: analysisDirectory, format: 'legacy-v1' });
  store.putRun({ analysis_run_id: runId, source_bundle_id: bundleId,
    extraction_profile_id: profile.profile_id, extraction_profile: profileDefinition,
    status: 'partial', ordered_section: { source_unit_ids: orderedUnitIds },
    completed_source_unit_ids: [unitIds[0]], failed_source_unit_ids: [unitIds[1]],
    unit_results: { [unitIds[0]]: {} }, analysis_snapshot_id: oldSnapshotId });
  store.putSnapshot({ analysis_snapshot_id: oldSnapshotId, ...oldSnapshotBody });
  const stdout = responseLines(selectedOutput);
  const parsed = parseCodexJsonLines(stdout, { nativeFinalState: 'PRESENT',
    nativeFinalResponse: JSON.stringify(selectedOutput), nativeFinalRequired: true });
  const request = { purpose: 'source-unit-extraction',
    extraction_profile: { version: profileDefinition.version },
    prompt_template: { digest: 'prompt-test' },
    source_unit: { source_unit_id: unitIds[1], text_sha256: 'source-test' } };
  request.request_digest = modelRequestDigest(request);
  const response = { provider: 'codex-cli', model: invocation.requested_model,
    parameters: outputContract, output: parsed.output, usage: parsed.usage };
  const stableModelRun = { analysis_run_id: runId, purpose: 'source-unit-extraction',
    request_digest: request.request_digest, response_digest: contentId('model-response', response),
    prompt_template_digest: 'prompt-test', extraction_profile_version: profileDefinition.version,
    source_unit_digest: 'source-test', status: 'COMPLETED', response };
  const modelRunId = contentId('model-run', stableModelRun);
  store.putModelRun({ model_run_id: modelRunId, ...stableModelRun, request,
    started_at_ms: 1, completed_at_ms: 2, elapsed_ms: 1, cost_usd: null });
  const journal = createFileCodexCliResponseJournal({ directory: path.join(directory, 'cli-responses') });
  const providerInvocation = { ...invocation, ...outputContract };
  const attempt = journal.prepareAttempt({ request_digest: '9'.repeat(64), provider_invocation: providerInvocation });
  if (state === 'RECEIVED') {
    journal.recordReceived({ attempt_id: attempt.attempt_id, stdout,
      final_response: JSON.stringify(selectedOutput), final_response_state: 'PRESENT',
      exit_code: 0, exit_signal: null, exit_classification: null });
    journal.recordValidation({ attempt_id: attempt.attempt_id, parser_version: parserVersion,
      state: 'ACCEPTED', result_code: 'ACCEPTED' });
  } else if (state === 'TRANSPORT_FAILED') {
    journal.recordTransportFailure({ attempt_id: attempt.attempt_id,
      failure_code: 'CODEX_CLI_TRANSPORT_FAILED' });
  }
  return { directory, store, modelRunId };
}

test('recovery proof requires one exact completed model and accepted received native attempt', t => {
  const saved = fixture(t);
  const proof = prepareSavedResponseRecovery({ directory: saved.directory,
    sourceBundleId: bundleId, extractionProfileIdentity: profile,
    durableInvocationIdentity: invocation, describeRequestIdentity: describeFixtureIdentity });
  assert.equal(proof.analysis_run_id, runId);
  assert.equal(proof.failed_source_unit_id, unitIds[1]);
  assert.equal(proof.compatibility_basis,
    'storylines-codex-cli-parser-compatibility/1.0-to-1.1');
  const current = fixture(t, 'RECEIVED', output, RESPONSE_PARSER_VERSION);
  const currentProof = prepareSavedResponseRecovery({ directory: current.directory,
    sourceBundleId: bundleId, extractionProfileIdentity: profile,
    durableInvocationIdentity: invocation, describeRequestIdentity: describeFixtureIdentity });
  assert.equal(currentProof.prior_parser_version, RESPONSE_PARSER_VERSION);
  assert.equal(currentProof.target_parser_version, RESPONSE_PARSER_VERSION);
  assert.equal(currentProof.compatibility_basis,
    'storylines-codex-cli-parser-compatibility/same-version');
  for (const state of ['PENDING', 'TRANSPORT_FAILED']) {
    const invalid = fixture(t, state);
    assert.throws(() => prepareSavedResponseRecovery({ directory: invalid.directory,
      sourceBundleId: bundleId, extractionProfileIdentity: profile,
      durableInvocationIdentity: invocation,
      describeRequestIdentity: describeFixtureIdentity }), /SAVED_RESPONSE_UNVERIFIED/);
  }
  for (const parserVersion of ['storylines-codex-cli-jsonl/1.2.0', 'custom-parser/1.0.0']) {
    const incompatible = fixture(t, 'RECEIVED', output, parserVersion);
    assert.throws(() => prepareSavedResponseRecovery({ directory: incompatible.directory,
      sourceBundleId: bundleId, extractionProfileIdentity: profile,
      durableInvocationIdentity: invocation,
      describeRequestIdentity: describeFixtureIdentity }), /SAVED_RESPONSE_UNVERIFIED/);
  }
  assert.throws(() => prepareSavedResponseRecovery({ directory: saved.directory,
    sourceBundleId: bundleId, extractionProfileIdentity: profile,
    durableInvocationIdentity: invocation,
    describeRequestIdentity: () => ({ ...describeFixtureIdentity(),
      request_digest: 'a'.repeat(64) }) }), /SAVED_RESPONSE_UNVERIFIED/);
  assert.throws(() => prepareSavedResponseRecovery({ directory: saved.directory,
    sourceBundleId: bundleId, extractionProfileIdentity: profile,
    durableInvocationIdentity: invocation,
    describeRequestIdentity: () => ({ ...describeFixtureIdentity(),
      provider_invocation: { ...describeFixtureIdentity().provider_invocation,
        requested_model: 'changed-model' } }) }), /SAVED_RESPONSE_UNVERIFIED/);
  const mismatch = fixture(t);
  const file = path.join(mismatch.directory, 'analysis', 'phase1a-analysis.json');
  const changed = JSON.parse(fs.readFileSync(file, 'utf8'));
  changed.model_runs[changed.model_run_order[0]].response.output.proposed_coverage.state = 'PARTIAL';
  fs.writeFileSync(file, `${JSON.stringify(changed)}\n`);
  assert.throws(() => prepareSavedResponseRecovery({ directory: mismatch.directory,
    sourceBundleId: bundleId, extractionProfileIdentity: profile,
    durableInvocationIdentity: invocation,
    describeRequestIdentity: describeFixtureIdentity }), /SAVED_RESPONSE_UNVERIFIED/);
  const resigned = fixture(t);
  const resignedFile = path.join(resigned.directory, 'analysis', 'phase1a-analysis.json');
  const resignedState = JSON.parse(fs.readFileSync(resignedFile, 'utf8'));
  const resignedRun = resignedState.model_runs[resignedState.model_run_order[0]];
  resignedRun.response.output.proposed_coverage.state = 'PARTIAL';
  resignedRun.response_digest = contentId('model-response', resignedRun.response);
  fs.writeFileSync(resignedFile, `${JSON.stringify(resignedState)}\n`);
  assert.throws(() => prepareSavedResponseRecovery({ directory: resigned.directory,
    sourceBundleId: bundleId, extractionProfileIdentity: profile,
    durableInvocationIdentity: invocation,
    describeRequestIdentity: describeFixtureIdentity }), /SAVED_RESPONSE_UNVERIFIED/);
  const metadata = fixture(t);
  const metadataFile = path.join(metadata.directory, 'analysis', 'phase1a-analysis.json');
  const metadataState = JSON.parse(fs.readFileSync(metadataFile, 'utf8'));
  const oldModelId = metadataState.model_run_order[0];
  const changedModel = metadataState.model_runs[oldModelId];
  changedModel.purpose = 'section-reconciliation';
  changedModel.request.purpose = changedModel.purpose;
  changedModel.request.request_digest = modelRequestDigest(changedModel.request);
  changedModel.request_digest = changedModel.request.request_digest;
  const stableChanged = { analysis_run_id: changedModel.analysis_run_id,
    purpose: changedModel.purpose, request_digest: changedModel.request_digest,
    response_digest: changedModel.response_digest,
    prompt_template_digest: changedModel.prompt_template_digest,
    extraction_profile_version: changedModel.extraction_profile_version,
    source_unit_digest: changedModel.source_unit_digest, status: changedModel.status,
    response: changedModel.response };
  changedModel.model_run_id = contentId('model-run', stableChanged);
  delete metadataState.model_runs[oldModelId];
  metadataState.model_runs[changedModel.model_run_id] = changedModel;
  metadataState.model_run_order[0] = changedModel.model_run_id;
  fs.writeFileSync(metadataFile, `${JSON.stringify(metadataState)}\n`);
  assert.throws(() => prepareSavedResponseRecovery({ directory: metadata.directory,
    sourceBundleId: bundleId, extractionProfileIdentity: profile,
    durableInvocationIdentity: invocation,
    describeRequestIdentity: describeFixtureIdentity }), /SAVED_RESPONSE_UNVERIFIED/);
  const changedProfile = fixture(t);
  const profileFile = path.join(changedProfile.directory, 'analysis', 'phase1a-analysis.json');
  const profileState = JSON.parse(fs.readFileSync(profileFile, 'utf8'));
  profileState.runs[runId].extraction_profile.changed = true;
  fs.writeFileSync(profileFile, `${JSON.stringify(profileState)}\n`);
  assert.throws(() => prepareSavedResponseRecovery({ directory: changedProfile.directory,
    sourceBundleId: bundleId, extractionProfileIdentity: profile,
    durableInvocationIdentity: invocation,
    describeRequestIdentity: describeFixtureIdentity }), /SAVED_RESPONSE_UNVERIFIED/);
});

test('post-replay proof rejects fabricated run progress and accepts one durable applied unit', t => {
  const saved = fixture(t);
  const proof = prepareSavedResponseRecovery({ directory: saved.directory,
    sourceBundleId: bundleId, extractionProfileIdentity: profile,
    durableInvocationIdentity: invocation, describeRequestIdentity: describeFixtureIdentity });
  assert.throws(() => verifyAppliedSavedResponse({ directory: saved.directory, proof,
    runResult: { analysis_run_id: `analysis-run:${'a'.repeat(64)}`, paused: true,
      completed_source_units: 2 }, durableInvocationIdentity: invocation,
    describeRequestIdentity: describeFixtureIdentity }), /SAVED_RESPONSE_UNVERIFIED/);
  const coverageRecord = { source_unit_id: unitIds[1],
    model_run_id: saved.modelRunId };
  const newSnapshotBody = { analysis_run_id: runId, coverage_records: [coverageRecord],
    execution_coverage: { processed_source_unit_ids: unitIds } };
  const newSnapshotId = contentId('analysis-snapshot', newSnapshotBody);
  saved.store.putSnapshot({ analysis_snapshot_id: newSnapshotId, ...newSnapshotBody });
  saved.store.updateRun(runId, 'partial', { completed_source_unit_ids: unitIds,
    failed_source_unit_ids: [], unit_results: { [unitIds[0]]: {},
      [unitIds[1]]: { coverage_record: coverageRecord } },
    analysis_snapshot_id: newSnapshotId });
  assert.equal(verifyAppliedSavedResponse({ directory: saved.directory, proof,
    runResult: { analysis_run_id: runId, paused: true, completed_source_units: 2,
      total_source_units: 2 }, durableInvocationIdentity: invocation,
    describeRequestIdentity: describeFixtureIdentity }), true);
});

test('final-unit replay accepts only the exact saved READY projection', t => {
  const saved = fixture(t);
  const proof = prepareSavedResponseRecovery({ directory: saved.directory,
    sourceBundleId: bundleId, extractionProfileIdentity: profile,
    durableInvocationIdentity: invocation, describeRequestIdentity: describeFixtureIdentity });
  const coverageRecord = { source_unit_id: unitIds[1], model_run_id: saved.modelRunId };
  const snapshotBody = { analysis_run_id: runId, coverage_records: [coverageRecord],
    execution_coverage: { processed_source_unit_ids: unitIds } };
  const snapshotId = contentId('analysis-snapshot', snapshotBody);
  saved.store.putSnapshot({ analysis_snapshot_id: snapshotId, ...snapshotBody });
  saved.store.updateRun(runId, 'partial', { completed_source_unit_ids: unitIds,
    failed_source_unit_ids: [], unit_results: { [unitIds[0]]: {},
      [unitIds[1]]: { coverage_record: coverageRecord } }, analysis_snapshot_id: snapshotId });
  const auditId = `candidate-source-audit:${'a'.repeat(64)}`;
  const readStatus = () => ({ runs: [{ analysis_run_id: runId, saved_status: 'ready',
    analysis_snapshot_id: snapshotId, processed_source_units: 2, total_source_units: 2,
    source_audit: { status: 'ready', candidate_source_audit_id: auditId } }] });
  const runResult = { status: 'ready', analysis_status: 'ready', analysis_run_id: runId,
    analysis_snapshot_id: snapshotId, completed_source_units: 2, total_source_units: 2,
    source_audit: { status: 'ready', candidate_source_audit_id: auditId } };
  assert.equal(verifyAppliedSavedResponse({ directory: saved.directory, proof, runResult,
    durableInvocationIdentity: invocation, describeRequestIdentity: describeFixtureIdentity,
    readStatus, sourceAuditProfile: {} }), true);
  assert.throws(() => verifyAppliedSavedResponse({ directory: saved.directory, proof,
    runResult: { ...runResult, source_audit: { ...runResult.source_audit,
      candidate_source_audit_id: `candidate-source-audit:${'b'.repeat(64)}` } },
    durableInvocationIdentity: invocation, describeRequestIdentity: describeFixtureIdentity,
    readStatus, sourceAuditProfile: {} }), /SAVED_RESPONSE_UNVERIFIED/);
});

test('applied checkpoint accepts later exact progress and rejects false or reverted progress', t => {
  const thirdUnit = `source-unit:${'c'.repeat(64)}`;
  const saved = fixture(t, 'RECEIVED', output,
    'storylines-codex-cli-jsonl/1.0.0', [...unitIds, thirdUnit]);
  const proof = prepareSavedResponseRecovery({ directory: saved.directory,
    sourceBundleId: bundleId, extractionProfileIdentity: profile,
    durableInvocationIdentity: invocation, describeRequestIdentity: describeFixtureIdentity });
  const coverageRecord = { source_unit_id: unitIds[1], model_run_id: saved.modelRunId };
  const appliedBody = { analysis_run_id: runId, coverage_records: [coverageRecord],
    execution_coverage: { processed_source_unit_ids: unitIds } };
  const appliedId = contentId('analysis-snapshot', appliedBody);
  saved.store.putSnapshot({ analysis_snapshot_id: appliedId, ...appliedBody });
  saved.store.updateRun(runId, 'partial', { completed_source_unit_ids: unitIds,
    failed_source_unit_ids: [thirdUnit], unit_results: { [unitIds[0]]: {},
      [unitIds[1]]: { coverage_record: coverageRecord } }, analysis_snapshot_id: appliedId });
  const options = { directory: saved.directory, proof,
    runResult: { analysis_run_id: runId, paused: true,
      completed_source_units: 2, total_source_units: 3 },
    durableInvocationIdentity: invocation, describeRequestIdentity: describeFixtureIdentity };
  const checkpoint = createSavedResponseAppliedCheckpoint(options);
  assert.equal(verifySavedResponseAppliedCheckpoint({ directory: saved.directory,
    proof, checkpoint }), true);
  const laterCoverage = { source_unit_id: thirdUnit, model_run_id: `model-run:${'d'.repeat(64)}` };
  const laterBody = { analysis_run_id: runId, coverage_records: [coverageRecord, laterCoverage],
    execution_coverage: { processed_source_unit_ids: [...unitIds, thirdUnit] } };
  const laterId = contentId('analysis-snapshot', laterBody);
  saved.store.putSnapshot({ analysis_snapshot_id: laterId, ...laterBody });
  saved.store.updateRun(runId, 'partial', { completed_source_unit_ids: [...unitIds, thirdUnit],
    failed_source_unit_ids: [], unit_results: { [unitIds[0]]: {},
      [unitIds[1]]: { coverage_record: coverageRecord },
      [thirdUnit]: { coverage_record: laterCoverage } }, analysis_snapshot_id: laterId });
  assert.equal(verifySavedResponseAppliedCheckpoint({ directory: saved.directory,
    proof, checkpoint }), true);
  const falseBody = { ...checkpoint, completed_source_units: 3 };
  delete falseBody.applied_checkpoint_id;
  const falseCheckpoint = { applied_checkpoint_id:
    contentId('ordinary-analysis-replay-checkpoint', falseBody), ...falseBody };
  assert.throws(() => verifySavedResponseAppliedCheckpoint({ directory: saved.directory,
    proof, checkpoint: falseCheckpoint }), /SAVED_RESPONSE_UNVERIFIED/);
  const omittedBody = { ...laterBody, coverage_records: [laterCoverage] };
  const omittedId = contentId('analysis-snapshot', omittedBody);
  saved.store.putSnapshot({ analysis_snapshot_id: omittedId, ...omittedBody });
  saved.store.updateRun(runId, 'partial', { analysis_snapshot_id: omittedId });
  assert.throws(() => verifySavedResponseAppliedCheckpoint({ directory: saved.directory,
    proof, checkpoint }), /SAVED_RESPONSE_UNVERIFIED/);
  saved.store.updateRun(runId, 'partial', { completed_source_unit_ids: [unitIds[0]],
    failed_source_unit_ids: [unitIds[1]], unit_results: { [unitIds[0]]: {} },
    analysis_snapshot_id: oldSnapshotId });
  assert.throws(() => verifySavedResponseAppliedCheckpoint({ directory: saved.directory,
    proof, checkpoint }), /SAVED_RESPONSE_UNVERIFIED/);
});

test('cold inspection requires the exact native journal record', t => {
  for (const change of ['missing', 'corrupt']) {
    const saved = fixture(t);
    const proof = prepareSavedResponseRecovery({ directory: saved.directory,
      sourceBundleId: bundleId, extractionProfileIdentity: profile,
      durableInvocationIdentity: invocation, describeRequestIdentity: describeFixtureIdentity });
    const journalDirectory = path.join(saved.directory, 'cli-responses');
    const journalFile = path.join(journalDirectory,
      fs.readdirSync(journalDirectory).find(name => name.endsWith('.json')));
    if (change === 'missing') fs.unlinkSync(journalFile);
    else fs.writeFileSync(journalFile, '{invalid\n');
    assert.throws(() => inspectSavedResponseRecovery({ directory: saved.directory, proof,
      durableInvocationIdentity: invocation,
      describeRequestIdentity: describeFixtureIdentity }), /SAVED_RESPONSE_UNVERIFIED/);
  }
});

test('applied inspection requires the exact producer and snapshot run binding', t => {
  for (const change of ['producer', 'snapshot', 'coverage']) {
    const saved = fixture(t);
    const proof = prepareSavedResponseRecovery({ directory: saved.directory,
      sourceBundleId: bundleId, extractionProfileIdentity: profile,
      durableInvocationIdentity: invocation, describeRequestIdentity: describeFixtureIdentity });
    const coverageRecord = { source_unit_id: unitIds[1],
      model_run_id: change === 'producer' ? `model-run:${'a'.repeat(64)}` : proof.model_run_id };
    const newSnapshotBody = {
      analysis_run_id: change === 'snapshot' ? `analysis-run:${'b'.repeat(64)}` : runId,
      coverage_records: [change === 'coverage' ? { ...coverageRecord, changed: true } : coverageRecord],
      execution_coverage: { processed_source_unit_ids: unitIds } };
    const newSnapshotId = contentId('analysis-snapshot', newSnapshotBody);
    saved.store.putSnapshot({ analysis_snapshot_id: newSnapshotId, ...newSnapshotBody });
    saved.store.updateRun(runId, 'partial', { completed_source_unit_ids: unitIds,
      failed_source_unit_ids: [], unit_results: { [unitIds[0]]: {},
        [unitIds[1]]: { coverage_record: coverageRecord } }, analysis_snapshot_id: newSnapshotId });
    assert.throws(() => inspectSavedResponseRecovery({ directory: saved.directory, proof,
      durableInvocationIdentity: invocation,
      describeRequestIdentity: describeFixtureIdentity }), /SAVED_RESPONSE_UNVERIFIED/);
  }
});

test('inspection rejects a changed snapshot body under its old domain id', t => {
  const saved = fixture(t);
  const proof = prepareSavedResponseRecovery({ directory: saved.directory,
    sourceBundleId: bundleId, extractionProfileIdentity: profile,
    durableInvocationIdentity: invocation, describeRequestIdentity: describeFixtureIdentity });
  const file = path.join(saved.directory, 'analysis', 'phase1a-analysis.json');
  const changed = JSON.parse(fs.readFileSync(file, 'utf8'));
  changed.snapshots[proof.analysis_snapshot_id].coverage_records = [{ changed: true }];
  fs.writeFileSync(file, `${JSON.stringify(changed)}\n`);
  assert.throws(() => inspectSavedResponseRecovery({ directory: saved.directory, proof,
    durableInvocationIdentity: invocation,
    describeRequestIdentity: describeFixtureIdentity }), /SAVED_RESPONSE_UNVERIFIED/);
});

test('real local runner applies one exact saved received response with zero provider calls', async t => {
  const source = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(source);
  const bundle = createLocalSourceBundle({ transactionId: source.transactionId,
    admissionSetId: source.admissionSetId, packageDocument: [...source.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-real-recovery-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle });
  createFilePhase1AStore({ directory: path.join(directory, 'analysis'), format: 'legacy-v1' });
  const journal = createFileCodexCliResponseJournal({ directory: path.join(directory, 'cli-responses') });
  const options = { binaryPath: '/bin/false', model: 'test-model',
    transportIdentity: 'recovery-test-transport/1.0.0',
    nativeFinalReaderIdentity: 'recovery-test-final/1.0.0', journal,
    transport: async () => ({ exitCode: 0, exitSignal: null,
      stdout: responseLines(), stderr: '' }),
    nativeFinalReader: async () => ({ state: 'PRESENT', text: JSON.stringify(output) }) };
  const originalProvider = createCodexCliModelProvider({ ...options,
    parserVersion: 'storylines-codex-cli-jsonl/1.0.0' });
  const first = await runLocalStorylineAnalysis({ directory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
    provider: originalProvider, maxModelCalls: 1 });
  const stateFile = path.join(directory, 'analysis', 'phase1a-analysis.json');
  const firstState = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const second = await runLocalStorylineAnalysis({ directory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
    provider: originalProvider, maxModelCalls: 1 });
  assert.equal(second.completed_source_units, first.completed_source_units + 1);
  const secondState = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const run = structuredClone(firstState.runs[first.analysis_run_id]);
  const failedUnitId = run.ordered_section.source_unit_ids[run.completed_source_unit_ids.length];
  run.status = 'partial';
  run.failed_source_unit_ids = [failedUnitId];
  run.failure = { stage: 'source-unit-extraction', source_unit_id: failedUnitId,
    message: 'CONTEXT_FIELD_SUPPORT_INVALID' };
  secondState.runs[first.analysis_run_id] = run;
  fs.writeFileSync(stateFile, `${JSON.stringify(secondState)}\n`);
  const restored = createFilePhase1AStore({ directory: path.join(directory, 'analysis'),
    readOnly: true });
  assert.equal(restored.listModelRuns(first.analysis_run_id).filter(record =>
    record.status === 'COMPLETED'
      && record.request?.source_unit?.source_unit_id === failedUnitId).length, 1);
  const profileIdentity = { profile_id: DISCLOSURE_PROCESS_PROFILE.profile_id,
    version: DISCLOSURE_PROCESS_PROFILE.version,
    contract_version: DISCLOSURE_PROCESS_PROFILE.process_contract_version,
    digest: contentId('ordinary-analysis-profile', DISCLOSURE_PROCESS_PROFILE).split(':')[1] };
  const provider = createCodexCliModelProvider(options);
  const proof = prepareSavedResponseRecovery({ directory, sourceBundleId: bundle.bundle_id,
    extractionProfileIdentity: profileIdentity,
    durableInvocationIdentity: provider.durableInvocationIdentity,
    describeRequestIdentity: provider.describeRequestIdentity });
  const abort = new AbortController(); abort.abort();
  let calls = 0;
  const result = await runLocalStorylineAnalysis({ directory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
    provider: { async complete() { calls += 1; throw new Error('MUST_NOT_RUN'); } },
    maxModelCalls: 1, signal: abort.signal });
  assert.equal(calls, 0);
  const applied = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true });
  const appliedRun = applied.getRun(proof.analysis_run_id);
  assert.equal(result.analysis_run_id, proof.analysis_run_id);
  assert.equal(result.paused, true);
  assert.equal(result.completed_source_units, proof.completed_source_units + 1);
  assert.notEqual(appliedRun.analysis_snapshot_id, proof.analysis_snapshot_id);
  assert.equal(appliedRun.completed_source_unit_ids.length, proof.completed_source_units + 1);
  assert.equal(appliedRun.completed_source_unit_ids.at(-1), proof.failed_source_unit_id);
  assert.ok(!appliedRun.failed_source_unit_ids.includes(proof.failed_source_unit_id));
  assert.ok(Object.hasOwn(appliedRun.unit_results, proof.failed_source_unit_id));
  assert.ok(applied.getSnapshot(appliedRun.analysis_snapshot_id),
    JSON.stringify({ result, proof, appliedRun }));
  assert.equal(verifyAppliedSavedResponse({ directory, proof, runResult: result,
    durableInvocationIdentity: provider.durableInvocationIdentity,
    describeRequestIdentity: provider.describeRequestIdentity }), true);
});

test('real final-unit replay reopens the exact saved READY audit with zero calls', async t => {
  const source = await createBackgroundSourceFixture({ html: `<!doctype html><html><body>
    <p><b><a name="background"></a>Background of the Merger</b></p>
    <p>The board met.</p>
    <p><b><i><a name="recommendation"></a>Recommendation of the Board</i></b></p>
  </body></html>` });
  const section = buildBackgroundSection(source);
  assert.equal(section.source_units.length, 1);
  const bundle = createLocalSourceBundle({ transactionId: source.transactionId,
    admissionSetId: source.admissionSetId, packageDocument: [...source.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const directory = fs.realpathSync(fs.mkdtempSync(
    path.join(os.tmpdir(), 'ordinary-final-unit-recovery-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle });
  createFilePhase1AStore({ directory: path.join(directory, 'analysis'), format: 'legacy-v1' });
  const journal = createFileCodexCliResponseJournal({ directory: path.join(directory, 'cli-responses') });
  const options = { binaryPath: '/bin/false', model: 'test-model',
    transportIdentity: 'recovery-final-transport/1.0.0',
    nativeFinalReaderIdentity: 'recovery-final-reader/1.0.0', journal,
    transport: async () => ({ exitCode: 0, exitSignal: null,
      stdout: responseLines(), stderr: '' }),
    nativeFinalReader: async () => ({ state: 'PRESENT', text: JSON.stringify(output) }) };
  const oldProvider = createCodexCliModelProvider({ ...options,
    parserVersion: 'storylines-codex-cli-jsonl/1.0.0' });
  const baseAbort = new AbortController(); baseAbort.abort();
  const base = await runLocalStorylineAnalysis({ directory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
    provider: oldProvider, maxModelCalls: 1, signal: baseAbort.signal });
  const file = path.join(directory, 'analysis', 'phase1a-analysis.json');
  const baseState = JSON.parse(fs.readFileSync(file));
  const ready = await runLocalStorylineAnalysis({ directory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
    provider: oldProvider, maxModelCalls: 1 });
  assert.equal(ready.status, 'ready');
  const readyState = JSON.parse(fs.readFileSync(file));
  const restoredRun = structuredClone(baseState.runs[base.analysis_run_id]);
  restoredRun.status = 'partial';
  restoredRun.failed_source_unit_ids = [section.source_units[0].source_unit_id];
  restoredRun.failure = { stage: 'source-unit-extraction',
    source_unit_id: section.source_units[0].source_unit_id,
    message: 'CONTEXT_FIELD_SUPPORT_INVALID' };
  readyState.runs[base.analysis_run_id] = restoredRun;
  fs.writeFileSync(file, `${JSON.stringify(readyState)}\n`);
  const currentProvider = createCodexCliModelProvider(options);
  const profileIdentity = { profile_id: DISCLOSURE_PROCESS_PROFILE.profile_id,
    version: DISCLOSURE_PROCESS_PROFILE.version,
    contract_version: DISCLOSURE_PROCESS_PROFILE.process_contract_version,
    digest: contentId('ordinary-analysis-profile', DISCLOSURE_PROCESS_PROFILE).split(':')[1] };
  const proof = prepareSavedResponseRecovery({ directory, sourceBundleId: bundle.bundle_id,
    extractionProfileIdentity: profileIdentity,
    durableInvocationIdentity: currentProvider.durableInvocationIdentity,
    describeRequestIdentity: currentProvider.describeRequestIdentity });
  let calls = 0;
  const abort = new AbortController(); abort.abort();
  const replayed = await runLocalStorylineAnalysis({ directory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
    provider: { async complete() { calls += 1; throw new Error('MUST_NOT_RUN'); } },
    maxModelCalls: 1, signal: abort.signal });
  assert.equal(calls, 0);
  assert.equal(replayed.status, 'ready');
  assert.equal(verifyAppliedSavedResponse({ directory, proof, runResult: replayed,
    durableInvocationIdentity: currentProvider.durableInvocationIdentity,
    describeRequestIdentity: currentProvider.describeRequestIdentity,
    readStatus: readLocalStorylineStatus,
    sourceAuditProfile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE }), true);
});
