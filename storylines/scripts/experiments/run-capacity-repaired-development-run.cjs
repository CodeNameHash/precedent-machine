'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const engine = require('../../lib/storylines/phase1a-analysis');
const recovery = require('../../lib/storylines/source-capacity-recovery-controller');
const { EXPANDED_CONTEXT_PROCESS_PROFILE: profile } = require('../../lib/storylines/phase2-expanded-context-profile');
const normal = require('./run-normal-development-run.cjs');
const parentDriver = require('./run-capacity-development-run.cjs');
const { prepareRepairedCapacityContinuation } = require('../../lib/storylines/source-capacity-repaired-continuation');
const { saveExclusive, buildArgs } = require('./run-metsera-output-pilot.cjs');
const { loadLocalSourceBundle } = require('../../lib/storylines/local-source-bundle');
const { createCodexCliModelProvider, createCodexCliTransport, parseCodexJsonLinesV1_2,
  RESPONSE_PARSER_VERSION_V1_2 } = require('../../lib/storylines/codex-cli-model-provider');
const { createFileCodexCliResponseJournal } = require('../../lib/storylines/codex-cli-response-journal');
const root = path.resolve(__dirname, '../..'), sha = value => createHash('sha256').update(value).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file));
function files(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return files(file);
    assert(entry.isFile(), 'CAPACITY_RUNTIME_SYMLINK_REFUSED'); return [file];
  });
}
function copyPrivate(source, destination) {
  files(source);
  fs.cpSync(source, destination, { recursive: true, errorOnExist: true, force: false });
  function restrict(directory) {
    fs.chmodSync(directory, 0o700);
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) restrict(file);
      else { assert(entry.isFile()); fs.chmodSync(file, 0o600); }
    }
  }
  restrict(destination);
}
function original(directory, hash) {
  const frozen = normal.verify(directory, hash);
  const source = loadLocalSourceBundle({ directory: path.join(directory, 'work') });
  const store = engine.createFilePhase1AStore({ directory: path.join(directory, 'work/analysis'), readOnly: true });
  const runs = store.listRuns(); assert.equal(runs.length, 1);
  const run = runs[0], records = store.listModelRuns(run.analysis_run_id).filter(row => row.status === 'COMPLETED');
  return { frozen, source, run, records };
}
function assertControls(f) {
  assert.equal(f.schema, 'capacity-repaired-development-run/1');
  assert.equal(f.response_parser, RESPONSE_PARSER_VERSION_V1_2);
  assert.equal(f.maximum_calls_per_batch, 4); assert.equal(f.retries, 0);
  assert.equal(f.prompt, '1.4.0'); assert.equal(f.profile_version, '2.11.0');
  assert.equal(f.prefix_treatment, 'REPLAY_DERIVED'); assert.equal(f.publication, false);
  assert.equal(f.human_acceptance, false); assert.equal(f.source_audit, 'SEPARATE_VERIFIED_STAGE_REQUIRED');
  assert(Number.isSafeInteger(f.boundary) && f.boundary > 0);
  assert(Number.isSafeInteger(f.continuation_boundary) && f.continuation_boundary > f.boundary);
}
function assertContinuationRequest(request, boundary, firstRequest) {
  if (request.purpose === 'source-unit-extraction') {
    assert(Number.isSafeInteger(request.sequence_index) && request.sequence_index >= boundary,
      'CAPACITY_PREFIX_DISPATCH_REFUSED');
    if (request.sequence_index === boundary) assert.deepEqual(request, firstRequest, 'CAPACITY_FIRST_REQUEST_CHANGED');
  } else assert.equal(request.purpose, 'section-reconciliation');
}
async function prepare({ parentDirectory, parentHash, correctionDirectory, directory }) {
  parentDirectory = fs.realpathSync(parentDirectory); correctionDirectory = fs.realpathSync(correctionDirectory);
  directory = path.resolve(directory); assert(!fs.existsSync(directory), 'DESTINATION_EXISTS');
  const parent = parentDriver.verify(parentDirectory, parentHash);
  const parentSavedState = normal.savedState(parentDirectory);
  const correctionFiles = Object.fromEntries(files(correctionDirectory)
    .map(file => [path.relative(correctionDirectory, file), sha(fs.readFileSync(file))]));
  const old = original(parent.original_directory, parent.original_frozen_sha256);
  const parentStore = engine.createFilePhase1AStore({ directory: path.join(parentDirectory, 'work/analysis'), readOnly: true });
  assert.equal(parentStore.listRuns().length, 1);
  const repairParentRun = parentStore.listRuns()[0];
  const repairParentModelRuns = parentStore.listModelRuns(repairParentRun.analysis_run_id);
  const repairOriginal = read(path.join(correctionDirectory, 'original-model-run.json'));
  assert.deepEqual(repairOriginal, repairParentModelRuns.find(row => row.model_run_id === repairOriginal.model_run_id));
  const correction = read(path.join(correctionDirectory, 'correction-response.json'));
  const request = read(path.join(correctionDirectory, 'request.json'));
  const derived = require('../../lib/storylines/joint-attribution-response-repair').applyJointAttributionRepair({
    original_model_run: repairOriginal, request, correction_response: correction });
  assert.deepEqual(derived, read(path.join(correctionDirectory, 'derived.json')));
  const correctionStarted = Date.parse(read(path.join(correctionDirectory, 'reservation.json')).started_at);
  const correctionResult = read(path.join(correctionDirectory, 'result.json'));
  assert(Number.isFinite(correctionStarted) && Number.isFinite(correctionResult.elapsed_ms));
  const derivedModelRun = engine.createCompletedModelRunRecord({ ...repairOriginal, response: derived.response,
    started_at_ms: correctionStarted, completed_at_ms: correctionStarted + correctionResult.elapsed_ms });
  const prepared = await prepareRepairedCapacityContinuation({ originalRun: old.run, originalModelRuns: old.records,
    sourceCore: old.source.sourceCore, boundary: parent.boundary,
    preparationReceipt: read(path.join(parentDirectory, 'preparation.json')),
    repairParentRun, repairParentModelRuns, derivedModelRun });
  let encoded;
  const renderer = createCodexCliModelProvider({ ...parent.settings, binaryPath: parent.binary,
    transport: async invocation => { encoded = invocation.stdin; throw Error('OFFLINE_RENDER_ONLY'); } });
  await assert.rejects(renderer.complete(prepared.firstRequest), /OFFLINE_RENDER_ONLY/);
  fs.mkdirSync(directory, { mode: 0o700 });
  for (const name of ['work', 'journal', 'dispatches']) if (fs.existsSync(path.join(parentDirectory, name)))
    copyPrivate(path.join(parentDirectory, name), path.join(directory, name));
  const seeded = engine.createFilePhase1AStore({ directory: path.join(directory, 'work/analysis') });
  assert.deepEqual(seeded.listRuns(), [repairParentRun], 'COPIED_REPAIR_PARENT_CHANGED');
  assert.deepEqual(seeded.listModelRuns(repairParentRun.analysis_run_id), repairParentModelRuns,
    'COPIED_REPAIR_PARENT_HISTORY_CHANGED');
  seeded.putModelRun(derivedModelRun);
  seeded.updateRun(repairParentRun.analysis_run_id, repairParentRun.status,
    { extraction_response_repairs: [prepared.selection] });
  for (const [name, value] of Object.entries({ 'first-request.json': prepared.firstRequest,
    'start-input.json': prepared.startInput, 'preparation.json': read(path.join(parentDirectory, 'preparation.json')),
    'repair-preparation.json': prepared.receipt, 'repair-parent-run.json': repairParentRun,
    'repair-parent-models.json': repairParentModelRuns, 'derived-model.json': derivedModelRun,
    'profile.json': profile, 'first-encoding.json': { bytes: Buffer.byteLength(encoded), sha256: sha(encoded) } }))
    saveExclusive(path.join(directory, name), value);
  const runtime = path.join(directory, 'runtime'); fs.mkdirSync(runtime);
  for (const folder of ['lib', 'scripts']) fs.cpSync(path.join(root, folder), path.join(runtime, folder),
    { recursive: true, errorOnExist: true, force: false });
  const shared = 'node_modules/@precedent-machine/shared-source-core';
  fs.mkdirSync(path.join(runtime, 'node_modules/@precedent-machine'), { recursive: true });
  fs.cpSync(fs.realpathSync(path.join(root, shared)), path.join(runtime, shared),
    { recursive: true, errorOnExist: true, force: false });
  const dependencies = Object.fromEntries(['lib', 'scripts', shared].flatMap(folder => files(path.join(runtime, folder)))
    .sort().map(file => [path.relative(runtime, file), sha(fs.readFileSync(file))]));
  for (const [file, hash] of Object.entries(dependencies)) assert.equal(sha(fs.readFileSync(path.join(root, file))), hash);
  const inputs = Object.fromEntries(fs.readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isFile()).map(entry => path.join(directory, entry.name))
    .map(file => [path.basename(file), sha(fs.readFileSync(file))]));
  const f = { schema: 'capacity-repaired-development-run/1', maximum_calls_per_batch: 4, retries: 0,
    response_parser: RESPONSE_PARSER_VERSION_V1_2,
    prompt: '1.4.0', profile_version: '2.11.0', boundary: parent.boundary,
    continuation_boundary: prepared.receipt.first_new_sequence_index, prefix_treatment: 'REPLAY_DERIVED',
    source_audit: 'SEPARATE_VERIFIED_STAGE_REQUIRED', original_directory: parent.original_directory,
    original_frozen_sha256: parent.original_frozen_sha256, original_saved_state: parent.original_saved_state,
    parent_directory: parentDirectory, parent_frozen_sha256: parentHash,
    parent_saved_state: parentSavedState,
    parent_artifacts: Object.fromEntries(files(path.join(parentDirectory, 'batches')).map(file =>
      [path.relative(parentDirectory, file), sha(fs.readFileSync(file))])),
    correction_directory: correctionDirectory, correction_files: correctionFiles,
    seeded_saved_state: normal.savedState(directory), runtime, dependencies, inputs,
    binary: parent.binary, binary_sha256: sha(fs.readFileSync(parent.binary)),
    settings: parent.settings, provider_calls: 0, human_acceptance: false, publication: false };
  assertControls(f); saveExclusive(path.join(directory, 'frozen.json'), f);
  const hash = sha(fs.readFileSync(path.join(directory, 'frozen.json'))); verify(directory, hash);
  return { directory, frozen_sha256: hash, first_sequence_index: f.continuation_boundary, provider_calls: 0 };
}
function openSeededBatch(directory, number, hash, reviewed, frozen) {
  if (number !== 1) return normal.openBatch(directory, number, hash, reviewed);
  assert.equal(reviewed, undefined);
  assert.deepEqual(normal.savedState(directory), frozen.seeded_saved_state, 'SEEDED_INITIAL_STATE_CHANGED');
  const batches = path.join(directory, 'batches');
  if (fs.existsSync(batches)) assert.equal(fs.readdirSync(batches).length, 0, 'SEEDED_BATCH_ALREADY_RESERVED');
  else fs.mkdirSync(batches, { mode: 0o700 });
  const batch = path.join(batches, '1'); fs.mkdirSync(batch, { mode: 0o700 });
  saveExclusive(path.join(batch, 'reservation.json'), { batch: 1, frozen_sha256: hash,
    reviewed_result_sha256: null, seeded_state: 'EXACT_VERIFIED_REPAIR_PARENT' });
  return batch;
}
function verify(directory, hash) {
  assert.match(hash || '', /^[a-f0-9]{64}$/);
  assert.equal(sha(fs.readFileSync(path.join(directory, 'frozen.json'))), hash, 'CAPACITY_FROZEN_CHANGED');
  const f = read(path.join(directory, 'frozen.json')); assertControls(f);
  assert.equal(sha(fs.readFileSync(f.binary)), f.binary_sha256, 'REPAIR_BINARY_CHANGED');
  assert.equal(path.resolve(f.runtime), path.resolve(directory, 'runtime'));
  for (const [file, digest] of Object.entries(f.dependencies)) assert.equal(sha(fs.readFileSync(path.join(f.runtime, file))), digest, file);
  for (const [file, digest] of Object.entries(f.inputs)) assert.equal(sha(fs.readFileSync(path.join(directory, file))), digest, file);
  const old = normal.verify(f.original_directory, f.original_frozen_sha256);
  assert.deepEqual(normal.savedState(f.original_directory), f.original_saved_state, 'CAPACITY_ORIGINAL_STATE_CHANGED');
  assert.deepEqual(f.settings, old.settings); assert.equal(f.binary, old.binary);
  parentDriver.verify(f.parent_directory, f.parent_frozen_sha256);
  assert.deepEqual(normal.savedState(f.parent_directory), f.parent_saved_state, 'REPAIR_PARENT_STATE_CHANGED');
  assert.deepEqual(Object.fromEntries(files(path.join(f.parent_directory, 'batches')).map(file =>
    [path.relative(f.parent_directory, file), sha(fs.readFileSync(file))])), f.parent_artifacts);
  assert.deepEqual(Object.fromEntries(files(f.correction_directory).map(file =>
    [path.relative(f.correction_directory, file), sha(fs.readFileSync(file))])), f.correction_files);
  return f;
}
async function execute(directory, hash, number, reviewed) {
  directory = fs.realpathSync(directory); const f = verify(directory, hash);
  assert.equal(fs.realpathSync(root), fs.realpathSync(f.runtime), 'EXECUTE_COPIED_RUNTIME_ONLY');
  const old = original(f.original_directory, f.original_frozen_sha256);
  const prepared = await prepareRepairedCapacityContinuation({ originalRun: old.run, originalModelRuns: old.records,
    sourceCore: old.source.sourceCore, boundary: f.boundary,
    preparationReceipt: read(path.join(directory, 'preparation.json')),
    repairParentRun: read(path.join(directory, 'repair-parent-run.json')),
    repairParentModelRuns: read(path.join(directory, 'repair-parent-models.json')),
    derivedModelRun: read(path.join(directory, 'derived-model.json')) });
  assert.deepEqual(prepared.receipt, read(path.join(directory, 'repair-preparation.json')));
  assert.deepEqual(prepared.firstRequest, read(path.join(directory, 'first-request.json')));
  const batch = openSeededBatch(directory, number, hash, reviewed, f);
  let active; const abort = new AbortController(), stop = () => abort.abort();
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  const transport = createCodexCliTransport();
  const native = createCodexCliModelProvider({ ...f.settings, binaryPath: f.binary, signal: abort.signal,
    responseParser: parseCodexJsonLinesV1_2, parserVersion: RESPONSE_PARSER_VERSION_V1_2,
    journal: createFileCodexCliResponseJournal({ directory: path.join(directory, 'journal'), maxResponseBytes: f.settings.maxStdoutBytes }),
    transport: async invocation => {
      verify(directory, hash); assert(active);
      const final = invocation.args[invocation.args.indexOf('--output-last-message') + 1], args = buildArgs(invocation.cwd, final);
      assert(args.includes(f.settings.model)); assert(args.includes(`model_reasoning_effort="${f.settings.reasoningEffort}"`));
      assert(args.some(arg => arg.includes('request_max_retries=0,stream_max_retries=0')));
      fs.mkdirSync(path.join(directory, 'dispatches'), { recursive: true, mode: 0o700 });
      saveExclusive(path.join(directory, 'dispatches', `${active}.json`), { request_sha256: active, encoded_sha256: sha(invocation.stdin), args, batch: number });
      saveExclusive(path.join(batch, `${active}.encoded.txt`), invocation.stdin);
      try { const result = await transport({ ...invocation, args }); saveExclusive(path.join(batch, `${active}.transport.json`), result); return result; }
      finally { if (fs.existsSync(final)) saveExclusive(path.join(batch, `${active}.native-final.txt`), fs.readFileSync(final, 'utf8')); }
    } });
  try {
    const continuationProvider = { complete: async request => {
      verify(directory, hash); if (abort.signal.aborted) throw Error('CAPACITY_RUN_ABORTED');
      assertContinuationRequest(request, f.continuation_boundary, read(path.join(directory, 'first-request.json')));
      active = normal.reserveRequest(batch, request, f.maximum_calls_per_batch);
      console.log(JSON.stringify({ stage: 'request-started', purpose: request.purpose, sequence_index: request.sequence_index }));
      const response = await native.complete(request); saveExclusive(path.join(batch, `${active}.response.json`), response); return response;
    } };
    const controller = await recovery.createCapacityRecoveryController({ originalRun: old.run,
      originalModelRuns: old.records, sourceCore: old.source.sourceCore, boundary: f.boundary, continuationProvider });
    assert.deepEqual(controller.startInput, read(path.join(directory, 'start-input.json')));
    assert.deepEqual(controller.preparation, read(path.join(directory, 'preparation.json')));
    const store = engine.createFilePhase1AStore({ directory: path.join(directory, 'work/analysis') });
    const analysis = engine.createPhase1AAnalysis({ sourceCore: old.source.sourceCore, store, provider: controller.provider, extractionProfile: profile });
    const started = await analysis.startStorylineAnalysis(controller.startInput);
    assert.notEqual(store.getRun(started.analysis_run_id).status, 'running', 'INTERRUPTED_RUN_REQUIRES_RECOVERY');
    await analysis.resumeStorylineAnalysis(started.analysis_run_id);
    const run = store.getRun(started.analysis_run_id), result = { analysis_run_id: run.analysis_run_id,
      analysis_snapshot_id: run.analysis_snapshot_id, status: run.status, completed_source_units: run.completed_source_unit_ids.length,
      live_calls: native.liveCallCount, failure: run.failure, paused: run.failure?.message === 'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL',
      source_audit_pending: true, human_acceptance: false };
    verify(directory, hash);
    const receipt = { frozen_sha256: hash, batch: number, result, saved_state: normal.savedState(directory), batch_artifacts: normal.batchArtifacts(batch) };
    saveExclusive(path.join(batch, 'result.json'), receipt); return receipt;
  } catch (error) { saveExclusive(path.join(batch, 'failure.json'), { frozen_sha256: hash, message: error.message }); throw error; }
  finally { process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop); }
}
module.exports = { prepare, verify, execute, assertControls, assertContinuationRequest, openSeededBatch, copyPrivate };
if (require.main === module) {
  const [action, directory, hash, number, reviewed] = process.argv.slice(2);
  assert(['verify', 'execute'].includes(action));
  Promise.resolve(action === 'verify' ? verify(path.resolve(directory), hash) : execute(directory, hash, Number(number), reviewed))
    .then(value => console.log(JSON.stringify(value))).catch(error => { console.error(error.stack); process.exitCode = 1; });
}
