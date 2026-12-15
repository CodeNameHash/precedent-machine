'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const { buildCompiledRegisteredReadingPackage, loadCompiledRegisteredReadingResolver, readPrivateFile }
  = require('../../lib/server/compiled-registered-reading');
const { createCombinedSearchIndex } = require('../../lib/server/combined-search');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const selection = registration => Object.fromEntries(
  ['selection_kind', 'registration_key', 'transaction_id', 'reading_revision'].map(key => [key, registration[key]]));
const SOURCE_FILES = new Set(['local-source-bundle.json', 'analysis/phase1a-analysis.json',
  'analysis/candidate-source-audit.json', 'analysis/registered-full-run.json', 'analysis/registered-snapshot.json']);

function localPath(value) {
  assert(typeof value === 'string' && value.startsWith('.extract-runs/') && !value.includes('\\')
    && value.split('/').every(part => part && part !== '.' && part !== '..'), 'LOCAL_PATH_REQUIRED');
  return value;
}
function checkedInput(input) {
  const { repositoryRoot, sourceDirectory, previewDirectory, outputDirectory, readingRevision,
    registrationFile, snapshotFile, searchFile, inputFiles, reportedOccurrenceAnalysis = null } = input;
  assert(path.isAbsolute(repositoryRoot) && fs.realpathSync(repositoryRoot) === repositoryRoot, 'LOCAL_ROOT_REQUIRED');
  [sourceDirectory, previewDirectory, outputDirectory, registrationFile, snapshotFile, searchFile].forEach(localPath);
  assert(/^[a-f0-9]{64}$/.test(readingRevision), 'REVISION_REQUIRED');
  assert(path.posix.dirname(outputDirectory) === path.posix.dirname(previewDirectory)
    && ![sourceDirectory, previewDirectory].some(root => outputDirectory === root
      || outputDirectory.startsWith(root + '/') || root.startsWith(outputDirectory + '/')), 'NEW_SIBLING_REQUIRED');
  const basisFile = `${previewDirectory}/${readingRevision}.basis.json`;
  const previewFile = `${previewDirectory}/${readingRevision}.json`;
  assert(registrationFile === `${previewDirectory}/registration.json`, 'REGISTRATION_PATH_INVALID');
  assert(snapshotFile === `${sourceDirectory}/analysis/registered-snapshot.json`, 'SNAPSHOT_PATH_INVALID');
  assert(!searchFile.startsWith(outputDirectory + '/'), 'SEARCH_PATH_INVALID');
  assert(Array.isArray(inputFiles) && inputFiles.length > 0, 'INPUT_PINS_REQUIRED');
  const pins = new Map();
  for (const pin of inputFiles) {
    assert.deepEqual(Object.keys(pin).sort(), ['path', 'sha256']);
    localPath(pin.path);
    assert(/^[a-f0-9]{64}$/.test(pin.sha256) && !pins.has(pin.path), 'INPUT_PIN_INVALID');
    assert([basisFile, previewFile, registrationFile, searchFile].includes(pin.path)
      || (pin.path.startsWith(sourceDirectory + '/') && SOURCE_FILES.has(pin.path.slice(sourceDirectory.length + 1))),
    'INPUT_OUTSIDE_DECLARED_FILES');
    pins.set(pin.path, pin.sha256);
  }
  for (const file of [basisFile, previewFile, registrationFile, snapshotFile, searchFile,
    `${sourceDirectory}/local-source-bundle.json`]) assert(pins.has(file), 'INPUT_PIN_MISSING');
  function bytes(file) {
    assert(pins.has(file), 'INPUT_PIN_MISSING');
    const result = readPrivateFile(repositoryRoot, file);
    assert.equal(sha(result), pins.get(file), 'INPUT_CHANGED');
    return result;
  }
  const read = file => JSON.parse(bytes(file));
  const verify = () => { for (const file of pins.keys()) bytes(file); };
  verify();
  const registration = read(registrationFile), basis = read(basisFile), snapshot = read(snapshotFile);
  assert.equal(registration.reading_revision, readingRevision, 'REVISION_MISMATCH');
  assert.equal(snapshot.analysis_snapshot_id, registration.analysis_snapshot_id, 'SNAPSHOT_MISMATCH');
  if (Object.hasOwn(snapshot, 'candidate_proof_processing'))
    assert(reportedOccurrenceAnalysis !== null, 'PROOF_INPUT_REQUIRED');
  if (reportedOccurrenceAnalysis !== null) {
    assert.deepEqual(Object.keys(reportedOccurrenceAnalysis).sort(), ['model_runs', 'run', 'snapshot']);
    assert.equal(reportedOccurrenceAnalysis.snapshot.path, snapshotFile, 'PROOF_SNAPSHOT_MISMATCH');
    for (const descriptor of Object.values(reportedOccurrenceAnalysis)) {
      assert.deepEqual(Object.keys(descriptor).sort(), ['path', 'sha256']);
      assert(descriptor.path.startsWith(sourceDirectory + '/') && pins.get(descriptor.path) === descriptor.sha256,
        'PROOF_INPUT_UNPINNED');
      bytes(descriptor.path);
    }
  }
  const loaded = require('../../lib/storylines/local-source-bundle')
    .loadLocalSourceBundle({ directory: path.join(repositoryRoot, sourceDirectory) });
  assert.equal(loaded.bundle.bundle_id, registration.source_bundle_id, 'SOURCE_PACKAGE_MISMATCH');
  if (reportedOccurrenceAnalysis !== null)
    require('../../lib/server/registered-reported-occurrence-context').createRegisteredReportedOccurrenceContext({
      registration, basis, sourceBundle: loaded,
      analysisRun: read(reportedOccurrenceAnalysis.run.path), analysisSnapshot: snapshot,
      analysisModelStore: read(reportedOccurrenceAnalysis.model_runs.path)
    });
  const search = read(searchFile);
  const rebuiltSearch = createCombinedSearchIndex({ ...basis,
    background_source: { snapshot, canonical_bytes: loaded.readCanonicalBytes() } });
  assert.deepEqual(search, rebuiltSearch, 'SEARCH_BINDING_MISMATCH');
  return { registration, basis, snapshot, search, pins, verify, basisFile, previewFile, reportedOccurrenceAnalysis };
}
function save(file, bytes) {
  const fd = fs.openSync(file, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW, 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  const parent = fs.openSync(path.dirname(file), fs.constants.O_RDONLY);
  try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
}
async function coldVerify({ input, compiled, expected, utilitySha256 }) {
  assert.equal(sha(fs.readFileSync(__filename)), utilitySha256, 'UTILITY_CHANGED');
  const checked = checkedInput(input), start = performance.now();
  const resolver = loadCompiledRegisteredReadingResolver({
    directory: input.repositoryRoot, registration: checked.registration, compiled });
  const scope = selection(checked.registration), loaded = await resolver.resolvePreview(scope);
  assert.equal(loaded.binding.binding_id, expected.binding_id, 'COLD_BINDING_MISMATCH');
  for (const event of loaded.preview.draft.events) {
    const detail = await resolver.resolveEventDetail({ ...scope, event_id: event.id });
    assert.equal(detail.event_detail.event.event_id, event.id);
  }
  for (const source of loaded.preview.sourceUnits) {
    const result = await resolver.resolveSource({ ...scope, source_index: source.index });
    const paragraph = await resolver.resolveSourceParagraph({ ...scope, source_index: source.index });
    assert.equal(result.source.text, source.text);
    assert.equal(paragraph.paragraph.source_unit_id, result.source.source_unit_id);
  }
  await assert.rejects(resolver.resolvePreview({ ...scope, reading_revision: 'f'.repeat(64) }), /SELECTION_MISMATCH/);
  await assert.rejects(resolver.resolveEventDetail({ ...scope, event_id: 'occurrence:' + 'f'.repeat(64) }), /EVENT_NOT_BOUND/);
  checked.verify();
  return { process_id: process.pid, elapsed_ms: Math.round(performance.now() - start),
    event_count: loaded.preview.draft.events.length, source_count: loaded.preview.sourceUnits.length };
}
function coldProcess(value) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [__filename, '--cold'], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '', failure;
    const timeout = setTimeout(() => { failure = Error('COLD_VERIFY_TIMEOUT'); child.kill('SIGTERM'); }, 120000);
    for (const [stream, error] of [[child.stdout, false], [child.stderr, true]]) stream.on('data', bytes => {
      if (error) err += bytes; else out += bytes;
      if (out.length + err.length > 1024 * 1024) { failure = Error('COLD_VERIFY_OUTPUT_LIMIT'); child.kill('SIGTERM'); }
    });
    child.on('error', error => { clearTimeout(timeout); reject(error); });
    child.on('exit', (code, signal) => {
      clearTimeout(timeout);
      if (failure || code !== 0 || signal) return reject(failure || Error(`COLD_VERIFY_FAILED:${err}`));
      try { resolve(JSON.parse(out)); } catch (error) { reject(error); }
    });
    child.stdin.end(JSON.stringify(value));
  });
}
async function prepareLocalCompiledReading(input) {
  const checked = checkedInput(input), utilitySha256 = sha(fs.readFileSync(__filename));
  const output = path.join(input.repositoryRoot, input.outputDirectory);
  assert(!fs.existsSync(output), 'OUTPUT_EXISTS');
  assert.equal(fs.realpathSync(path.dirname(output)), path.dirname(output), 'OUTPUT_PARENT_SYMLINK');
  const start = performance.now();
  const built = await buildCompiledRegisteredReadingPackage({
    directory: input.repositoryRoot, registration: checked.registration,
    sourceDirectory: input.sourceDirectory, previewDirectory: input.previewDirectory,
    reportedOccurrenceAnalysis: checked.reportedOccurrenceAnalysis });
  for (const pin of built.value.inputs) assert.equal(checked.pins.get(pin.path), pin.sha256, 'COMPILER_INPUT_UNPINNED');
  checked.verify();
  const compilationMs = Math.round(performance.now() - start);
  fs.mkdirSync(output, { mode: 0o700 });
  const compiled = { path: input.outputDirectory + '/compiled.json', sha256: sha(built.bytes) };
  save(path.join(output, 'compiled.json'), built.bytes);
  const cold = await coldProcess({ input, compiled, utilitySha256,
    expected: { binding_id: built.value.binding.binding_id } });
  checked.verify();
  assert.equal(sha(fs.readFileSync(__filename)), utilitySha256, 'UTILITY_CHANGED');
  const receipt = { schema: 'local-compiled-reading-preparation/1', registration: checked.registration,
    reading_revision: input.readingRevision, compiled, input_files: [...checked.pins].map(([file, hash]) => ({ path: file, sha256: hash })),
    search: { path: input.searchFile, sha256: checked.pins.get(input.searchFile), index_id: checked.search.index_id },
    counts: { events: built.value.event_details.length, sources: built.value.sources.length,
      searchable_records: checked.search.records.length, searchable_passages: checked.search.background_passages.length },
    compiled_bytes: built.bytes.length, compilation_ms: compilationMs, cold_reopen: cold,
    utility_sha256: utilitySha256, provider_calls: 0, registration_changes: false, publication: false,
    fact_acceptance: false, qualification: 'LOCAL_COMPILED_READING_ONLY_NOT_ORDINARY_JOB_READY_OR_SOURCE_ACCEPTANCE' };
  save(path.join(output, 'receipt.json'), Buffer.from(JSON.stringify(receipt) + '\n'));
  return receipt;
}
module.exports = { prepareLocalCompiledReading };
if (require.main === module) (async () => {
  if (process.argv[2] === '--cold') {
    let text = ''; for await (const part of process.stdin) text += part;
    return coldVerify(JSON.parse(text));
  }
  assert.equal(process.argv.length, 3, 'CONFIG_FILE_REQUIRED');
  return prepareLocalCompiledReading(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
})().then(value => process.stdout.write(JSON.stringify(value) + '\n'))
  .catch(error => { process.stderr.write(error.stack + '\n'); process.exitCode = 1; });
