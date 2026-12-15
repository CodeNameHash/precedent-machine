'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { saveExclusive, buildArgs } = require('./run-metsera-output-pilot.cjs');
const { loadLocalSourceBundle } = require('../../lib/storylines/local-source-bundle');
const { deriveOrdinaryRoleSourceSelection, verifyOrdinaryRoleSourceSelection } = require('../../lib/storylines/ordinary-role-source-selection');
const { REPORTED_OCCURRENCE_PROCESS_PROFILE: profile } = require('../../lib/storylines/phase2-reported-occurrence-profile');
const { DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE: audit } = require('../../lib/server/ordinary-analysis-profile-resolver');
const { runLocalStorylineAnalysis } = require('../../lib/storylines/local-analysis-runner');
const { createCodexCliModelProvider, createCodexCliTransport } = require('../../lib/storylines/codex-cli-model-provider');
const { createFileCodexCliResponseJournal } = require('../../lib/storylines/codex-cli-response-journal');
const root = path.resolve(__dirname, '../..');
const processing = { version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file));
const files = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
  const file = path.join(directory, entry.name);
  if (entry.isDirectory()) return files(file);
  assert(entry.isFile(), 'RUNTIME_SYMLINK_REFUSED'); return [file];
});
function options(directory, selection) {
  return { directory, extractionProfile: profile, sourceAuditProfile: audit,
    extractionPromptVersion: '1.4.0', candidateProofProcessing: processing,
    ...(selection.binding.persistent_source_evidence === null ? {} : { persistentSourceEvidence: selection.binding.persistent_source_evidence }) };
}
function assertControls(f) {
  assert.equal(f.schema, 'normal-development-run/1');
  assert.equal(f.maximum_calls_per_batch, 4); assert.equal(f.retries, 0);
  assert.equal(f.prompt, '1.4.0'); assert.deepEqual(f.processing, processing);
  assert.equal(f.start_sequence_index, 0); assert.equal(f.synthetic_prefix, false);
  assert.equal(f.reconciliation, true); assert.equal(f.source_audit, true);
}
async function prepare({ sourceDirectory, directory, baselineFile }) {
  sourceDirectory = fs.realpathSync(sourceDirectory); baselineFile = fs.realpathSync(baselineFile);
  directory = path.resolve(directory); assert(!fs.existsSync(directory), 'DESTINATION_EXISTS');
  const loaded = loadLocalSourceBundle({ directory: sourceDirectory });
  assert.deepEqual(loaded.bundle.source_gaps, [], 'SOURCE_GAPS_REFUSED');
  assert(!fs.existsSync(path.join(sourceDirectory, 'combined-source-bundle.json')), 'COMBINED_SOURCE_REFUSED');
  const selection = deriveOrdinaryRoleSourceSelection({ directory: sourceDirectory, extractionProfile: profile,
    extractionPromptVersion: '1.4.0', assessmentPartition: 'DEVELOPMENT', selectionVersion: 'ordinary-role-source-selection/2' });
  const baseline = read(baselineFile), binary = fs.realpathSync(baseline.binary);
  assert.equal(baseline.settings.model, 'gpt-6-astra'); assert.equal(baseline.settings.reasoningEffort, 'medium');
  fs.mkdirSync(directory, { mode: 0o700 });
  for (const name of ['work', 'capture-only']) {
    fs.mkdirSync(path.join(directory, name), { mode: 0o700 });
    fs.copyFileSync(path.join(sourceDirectory, 'local-source-bundle.json'), path.join(directory, name, 'local-source-bundle.json'), fs.constants.COPYFILE_EXCL);
  }
  let first;
  const captured = await runLocalStorylineAnalysis({ ...options(path.join(directory, 'capture-only'), selection),
    provider: { provider: 'OFFLINE_CAPTURE', model: 'NO_MODEL', complete: async request => {
      assert.equal(first, undefined); first = request; throw Error('PREPARATION_CAPTURE_ONLY');
    } }, maxModelCalls: 1 });
  assert(first); assert.equal(first.sequence_index, 0); assert.equal(captured.completed_source_units, 0);
  assert.equal(first.purpose, 'source-unit-extraction'); assert.equal(first.section_context.candidates.length, 0);
  let encoded;
  const renderer = createCodexCliModelProvider({ ...baseline.settings, binaryPath: binary,
    transport: async invocation => { encoded = invocation.stdin; throw Error('OFFLINE_RENDER_ONLY'); } });
  await assert.rejects(renderer.complete(first), /OFFLINE_RENDER_ONLY/);
  for (const [name, value] of Object.entries({ 'first-request.json': first, 'role-selection.json': selection,
    'profile.json': profile, 'audit-profile.json': audit,
    'first-request-encoding.json': { bytes: Buffer.byteLength(encoded), sha256: sha(encoded) } })) saveExclusive(path.join(directory, name), value);
  const runtime = path.join(directory, 'runtime'); fs.mkdirSync(runtime);
  for (const folder of ['lib', 'scripts']) fs.cpSync(path.join(root, folder), path.join(runtime, folder), { recursive: true, errorOnExist: true, force: false });
  fs.symlinkSync(fs.realpathSync(path.join(root, 'node_modules')), path.join(runtime, 'node_modules'), 'dir');
  const dependencies = Object.fromEntries(['lib', 'scripts'].flatMap(folder => files(path.join(runtime, folder))).sort()
    .map(file => [path.relative(runtime, file), sha(fs.readFileSync(file))]));
  for (const [file, hash] of Object.entries(dependencies)) assert.equal(sha(fs.readFileSync(path.join(root, file))), hash, 'RUNTIME_CHANGED_DURING_COPY');
  const external = Object.fromEntries(Object.keys(require.cache).filter(file => !file.startsWith(root + path.sep)
    || (!file.startsWith(path.join(root, 'lib') + path.sep) && !file.startsWith(path.join(root, 'scripts') + path.sep)))
    .filter(file => file.includes('node_modules')).map(file => [file, sha(fs.readFileSync(file))]));
  const inputs = Object.fromEntries(['first-request.json', 'role-selection.json', 'profile.json', 'audit-profile.json',
    'first-request-encoding.json', 'work/local-source-bundle.json'].map(name => [name, sha(fs.readFileSync(path.join(directory, name)))]));
  const frozen = { schema: 'normal-development-run/1', maximum_calls_per_batch: 4, retries: 0,
    prompt: '1.4.0', processing, start_sequence_index: 0, synthetic_prefix: false, reconciliation: true, source_audit: true,
    source_file: path.join(sourceDirectory, 'local-source-bundle.json'), source_sha256: inputs['work/local-source-bundle.json'],
    source_bundle_id: loaded.bundle.bundle_id, canonical_sha256: sha(loaded.readCanonicalBytes()),
    total_source_units: loaded.bundle.ordered_section.source_unit_ids.length, baseline_file: baselineFile,
    baseline_sha256: sha(fs.readFileSync(baselineFile)), binary, binary_sha256: sha(fs.readFileSync(binary)),
    settings: baseline.settings, runtime, dependencies, external_dependencies: external, inputs,
    provider_calls: 0, selection: false, human_acceptance: false, publication: false };
  saveExclusive(path.join(directory, 'frozen.json'), frozen);
  const frozenHash = sha(fs.readFileSync(path.join(directory, 'frozen.json')));
  verify(directory, frozenHash);
  return { directory, runtime, frozen_sha256: frozenHash, source_units: frozen.total_source_units,
    first_encoded_bytes: Buffer.byteLength(encoded), provider_calls: 0 };
}
function verify(directory, frozenHash) {
  assert.match(frozenHash || '', /^[a-f0-9]{64}$/);
  assert.equal(sha(fs.readFileSync(path.join(directory, 'frozen.json'))), frozenHash, 'FROZEN_CONFIG_CHANGED');
  const f = read(path.join(directory, 'frozen.json')); assertControls(f);
  assert.equal(path.resolve(f.runtime), path.resolve(directory, 'runtime'));
  for (const [file, hash] of Object.entries(f.dependencies)) assert.equal(sha(fs.readFileSync(path.join(f.runtime, file))), hash, file);
  for (const [file, hash] of Object.entries(f.external_dependencies)) assert.equal(sha(fs.readFileSync(file)), hash, file);
  for (const [file, hash] of Object.entries(f.inputs)) assert.equal(sha(fs.readFileSync(path.join(directory, file))), hash, file);
  for (const [file, hash] of [[f.binary, f.binary_sha256], [f.source_file, f.source_sha256], [f.baseline_file, f.baseline_sha256]])
    assert.equal(sha(fs.readFileSync(file)), hash, file);
  assert.equal(fs.realpathSync(f.binary), f.binary);
  const loaded = loadLocalSourceBundle({ directory: path.join(directory, 'work') });
  assert.equal(loaded.bundle.bundle_id, f.source_bundle_id); assert.equal(sha(loaded.readCanonicalBytes()), f.canonical_sha256);
  assert.deepEqual(loaded.bundle.source_gaps, []);
  verifyOrdinaryRoleSourceSelection({ directory: path.join(directory, 'work'), extractionProfile: profile,
    extractionPromptVersion: '1.4.0', assessmentPartition: 'DEVELOPMENT', selection: read(path.join(directory, 'role-selection.json')).binding });
  return f;
}
function openBatch(directory, number, frozenHash, reviewedResultHash) {
  assert(Number.isSafeInteger(number) && number > 0, 'BATCH_NUMBER_INVALID');
  const batches = path.join(directory, 'batches'); fs.mkdirSync(batches, { recursive: true, mode: 0o700 });
  if (number > 1) {
    const previous = path.join(batches, String(number - 1), 'result.json');
    assert.equal(sha(fs.readFileSync(previous)), reviewedResultHash, 'PRIOR_RESULT_REVIEW_REQUIRED');
    const prior = read(previous);
    assert.equal(prior.frozen_sha256, frozenHash);
    assert(prior.result.paused && !prior.result.interrupted_call_requires_recovery, 'PRIOR_BATCH_NOT_RESUMABLE');
    assert(!prior.result.failure || prior.result.failure.message === 'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL', 'PRIOR_FAILURE_REFUSED');
    assert(!prior.result.source_audit?.failure, 'PRIOR_AUDIT_FAILURE_REFUSED');
    assert.deepEqual(savedState(directory), prior.saved_state, 'SAVED_RUN_STATE_CHANGED');
    assert.deepEqual(batchArtifacts(path.dirname(previous)), prior.batch_artifacts, 'PRIOR_BATCH_ARTIFACT_CHANGED');
  } else assert.equal(reviewedResultHash, undefined);
  const batch = path.join(batches, String(number));
  assert(!fs.existsSync(path.join(batches, String(number + 1))), 'BATCH_SUPERSEDED');
  const binding = { batch: number, frozen_sha256: frozenHash, reviewed_result_sha256: reviewedResultHash || null };
  if (fs.existsSync(batch)) {
    assert.deepEqual(read(path.join(batch, 'reservation.json')), binding);
    assert.fail(fs.existsSync(path.join(batch, 'result.json')) || fs.existsSync(path.join(batch, 'failure.json'))
      ? 'BATCH_ALREADY_FINISHED' : 'INCOMPLETE_BATCH_EXPLICIT_RECOVERY_REQUIRED');
  } else {
    if (number === 1) for (const name of ['work/analysis', 'journal', 'dispatches']) assert(!fs.existsSync(path.join(directory, name)), 'CLEAN_INITIAL_STORE_REQUIRED');
    fs.mkdirSync(batch, { mode: 0o700 }); saveExclusive(path.join(batch, 'reservation.json'), binding);
  }
  return batch;
}
function savedState(directory) {
  return Object.fromEntries(['work', 'journal', 'dispatches'].flatMap(name => {
    const selected = path.join(directory, name); return fs.existsSync(selected) ? files(selected) : [];
  }).sort().map(file => [path.relative(directory, file), sha(fs.readFileSync(file))]));
}
function batchArtifacts(batch) {
  return Object.fromEntries(files(batch).filter(file => !['result.json', 'failure.json'].includes(path.basename(file)))
    .sort().map(file => [path.relative(batch, file), sha(fs.readFileSync(file))]));
}
function reserveRequest(batch, request, maximum = 4) {
  const hash = sha(JSON.stringify(request)), file = path.join(batch, `${hash}.request.json`);
  if (fs.existsSync(file)) { assert.deepEqual(read(file), request); return hash; }
  const count = fs.readdirSync(batch).filter(name => name.endsWith('.request.json')).length;
  if (count >= maximum) throw Error('LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL');
  saveExclusive(file, request); return hash;
}
function withLiveCounters(native, complete) {
  return { ...native, complete,
    get liveCallCount() { return native.liveCallCount; },
    get replayCallCount() { return native.replayCallCount; },
    get callCount() { return native.callCount; } };
}
async function execute(directory, frozenHash, number, reviewedResultHash) {
  directory = fs.realpathSync(directory); const f = verify(directory, frozenHash);
  assert.equal(fs.realpathSync(root), fs.realpathSync(f.runtime), 'EXECUTE_COPIED_RUNTIME_ONLY');
  const batch = openBatch(directory, number, frozenHash, reviewedResultHash);
  const abort = new AbortController(), stop = () => abort.abort(); let active;
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  const transport = createCodexCliTransport();
  const native = createCodexCliModelProvider({ ...f.settings, binaryPath: f.binary, signal: abort.signal,
    journal: createFileCodexCliResponseJournal({ directory: path.join(directory, 'journal'), maxResponseBytes: f.settings.maxStdoutBytes }),
    transport: async invocation => {
      verify(directory, frozenHash); assert(active);
      const final = invocation.args[invocation.args.indexOf('--output-last-message') + 1], args = buildArgs(invocation.cwd, final);
      assert(args.includes(f.settings.model)); assert(args.includes(`model_reasoning_effort="${f.settings.reasoningEffort}"`));
      assert(args.some(arg => arg.includes('request_max_retries=0,stream_max_retries=0')));
      const requests = path.join(directory, 'dispatches'); fs.mkdirSync(requests, { recursive: true, mode: 0o700 });
      saveExclusive(path.join(requests, `${active}.json`), { request_sha256: active, encoded_sha256: sha(invocation.stdin), args, batch: number });
      saveExclusive(path.join(batch, `${active}.encoded.txt`), invocation.stdin);
      try { const result = await transport({ ...invocation, args }); saveExclusive(path.join(batch, `${active}.transport.json`), result); return result; }
      finally { if (fs.existsSync(final)) saveExclusive(path.join(batch, `${active}.native-final.txt`), fs.readFileSync(final, 'utf8')); }
    } });
  const provider = withLiveCounters(native, async request => {
    verify(directory, frozenHash);
    if (request.purpose === 'source-unit-extraction' && request.sequence_index === 0) assert.deepEqual(request, read(path.join(directory, 'first-request.json')));
    active = reserveRequest(batch, request);
    const result = await native.complete(request);
    const saved = path.join(batch, `${active}.response.json`);
    if (fs.existsSync(saved)) assert.deepEqual(read(saved), result); else saveExclusive(saved, result);
    return result;
  });
  try {
    const result = await runLocalStorylineAnalysis({ ...options(path.join(directory, 'work'), read(path.join(directory, 'role-selection.json'))),
      provider, maxModelCalls: f.maximum_calls_per_batch, signal: abort.signal, onProgress: row => console.log(JSON.stringify(row)) });
    verify(directory, frozenHash);
    const receipt = { frozen_sha256: frozenHash, batch: number, result, saved_state: savedState(directory),
      batch_artifacts: batchArtifacts(batch), human_acceptance: false };
    saveExclusive(path.join(batch, 'result.json'), receipt); return receipt;
  } catch (error) { saveExclusive(path.join(batch, 'failure.json'), { message: error.message, frozen_sha256: frozenHash }); throw error; }
  finally { process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop); }
}
if (require.main === module) {
  const [action, directory, hash, number, reviewed] = process.argv.slice(2);
  assert(['verify', 'execute'].includes(action));
  Promise.resolve(action === 'verify' ? verify(path.resolve(directory), hash) : execute(directory, hash, Number(number), reviewed))
    .then(result => console.log(JSON.stringify(result))).catch(error => { console.error(error.stack); process.exitCode = 1; });
}
module.exports = { prepare, verify, execute, assertControls, openBatch, reserveRequest, savedState, batchArtifacts, options, withLiveCounters };
