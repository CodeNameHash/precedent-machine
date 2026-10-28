'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file));
const FILES = ['local-source-bundle.json', 'analysis/phase1a-analysis.json',
  'analysis/candidate-source-audit.json', 'analysis/registered-full-run.json', 'analysis/registered-snapshot.json'];

function save(file, value) {
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(value) + '\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  const parent = fs.openSync(path.dirname(file), fs.constants.O_RDONLY);
  try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
}
async function ready(input) {
  const { runDirectory, frozenSha256, readyBatch, readyReceiptSha256 } = input;
  assert(path.isAbsolute(runDirectory) && fs.realpathSync(runDirectory) === runDirectory, 'RUN_PATH_INVALID');
  assert(/^[a-f0-9]{64}$/.test(frozenSha256 || '') && /^[a-f0-9]{64}$/.test(readyReceiptSha256 || ''), 'HASH_REQUIRED');
  assert(Number.isSafeInteger(readyBatch) && readyBatch > 0, 'READY_BATCH_INVALID');
  const runtime = path.join(runDirectory, 'runtime');
  assert.equal(sha(fs.readFileSync(path.join(runDirectory, 'frozen.json'))), frozenSha256, 'FROZEN_CHANGED');
  const harness = require(path.join(runtime, 'scripts/experiments/run-local-ordinary-development.cjs'));
  const checked = await harness.verify(runDirectory, frozenSha256);
  assert.equal(checked.job.status, 'READY', 'JOB_NOT_READY');
  const jobSchemas = { 'local-ordinary-development/1': 'storylines-ordinary-analysis-job/1.8.0',
    'local-ordinary-development/2': 'storylines-ordinary-analysis-job/1.9.0',
    'local-ordinary-development/3': 'storylines-ordinary-analysis-job/1.10.0' };
  assert(Object.hasOwn(jobSchemas, checked.config.schema));
  assert.equal(checked.job.schema, jobSchemas[checked.config.schema]);
  const batchDirectory = path.join(runDirectory, 'batches', String(readyBatch));
  const receiptFile = path.join(batchDirectory, 'result.json');
  assert.equal(sha(fs.readFileSync(receiptFile)), readyReceiptSha256, 'READY_RECEIPT_CHANGED');
  const batch = read(receiptFile);
  assert.equal(batch.schema, 'local-ordinary-development-batch/1');
  assert.equal(batch.frozen_sha256, frozenSha256);
  assert.equal(batch.batch, readyBatch);
  assert.equal(batch.result.status, 'READY');
  assert.equal(batch.result.ordinary_analysis_job_id, checked.job.ordinary_analysis_job_id);
  assert.equal(batch.result.version, checked.job.version);
  assert.deepEqual(batch.result.outcome, checked.job.outcome);
  assert.deepEqual(harness.inventory(runDirectory), batch.saved_files, 'READY_STATE_CHANGED');
  assert.deepEqual(fs.readdirSync(path.join(runDirectory, 'batches')).sort((a, b) => Number(a) - Number(b)),
    Array.from({ length: readyBatch }, (_, i) => String(i + 1)), 'READY_NOT_FINAL_BATCH');
  assert.deepEqual(fs.readdirSync(batchDirectory).sort(), [...Object.keys(batch.batch_files), 'result.json'].sort(), 'READY_BATCH_FILES_CHANGED');
  for (const [name, expected] of Object.entries(batch.batch_files)) {
    assert(path.basename(name) === name);
    const file = path.join(batchDirectory, name), metadata = fs.lstatSync(file);
    assert(metadata.isFile() && !metadata.isSymbolicLink());
    assert.equal(sha(fs.readFileSync(file)), expected, 'READY_BATCH_FILES_CHANGED');
  }
  const profiles = require(path.join(runtime, 'lib/server/ordinary-analysis-profile-resolver'))
    .resolveOrdinaryAnalysisProfilesForBinding(checked.job.request.binding);
  assert(profiles, 'PROFILES_INVALID');
  return { ...checked, runtime, harness, profiles, batch,
    sourceDirectory: checked.catalogues.resolve(checked.config.selection_key).execution.directory };
}
async function measured(runtime, operation) {
  const engine = require(path.join(runtime, 'lib/storylines/phase1a-analysis'));
  const original = engine.storePhase1ASnapshot;
  let rebuilds = 0;
  engine.storePhase1ASnapshot = (...args) => { rebuilds++; return original(...args); };
  const started = performance.now(), cpu = process.cpuUsage();
  try {
    const value = await operation();
    return { value, measurement: { elapsed_ms: Math.round(performance.now() - started),
      cpu_microseconds: process.cpuUsage(cpu), full_snapshot_rebuilds: rebuilds,
      resident_bytes: process.memoryUsage().rss, peak_resident_kib: process.resourceUsage().maxRSS } };
  } finally { engine.storePhase1ASnapshot = original; }
}
async function cold(input) {
  assert.equal(sha(fs.readFileSync(__filename)), input.utilitySha256, 'UTILITY_CHANGED');
  const checked = await ready(input);
  const api = require(path.join(checked.runtime, 'lib/server/ordinary-analysis-result-package'));
  const args = { job: checked.job, directory: input.outputDirectory, receipt: input.receipt, ...checked.profiles };
  const reopened = await measured(checked.runtime, () => api.reopenOrdinaryAnalysisResultPackageWithArtifact(args));
  api.verifyOrdinaryAnalysisResultPackageFiles(args);
  const snapshot = reopened.value.verified_artifact.snapshot;
  const scope = { analysis_run_id: checked.job.outcome.analysis_run_id };
  const reader = require(path.join(checked.runtime, 'lib/server/storyline-read-scope')).createSavedStorylineReadScopeReader({
    directory: input.outputDirectory, reviewStore: { readByStorylineReleaseId: async () => null },
    pinnedSnapshot: { ...scope, analysis_snapshot_id: checked.job.outcome.analysis_snapshot_id } });
  const session = require(path.join(checked.runtime, 'lib/storylines/candidate-proof-verification-session'));
  const reading = await measured(checked.runtime, () => session.withCandidateProofVerificationSession(async () => {
    const projection = await reader.read(scope), evidence = await reader.readAllEvidence(scope);
    assert.equal(projection.analysis_snapshot_id, checked.job.outcome.analysis_snapshot_id);
    assert.equal(evidence.length, projection.evidence_span_ids.length);
    const account = require(path.join(checked.runtime, 'lib/client/ordinary-chronological-account'))
      .projectOrdinaryChronologicalAccount(projection);
    assert.equal(account.coverage.qualification, 'UNQUALIFIED_DRAFT');
    return { record_count: account.record_count, occurrence_count: account.occurrence_count,
      evidence_count: evidence.length, qualification: account.coverage.qualification };
  }));
  await ready(input);
  api.verifyOrdinaryAnalysisResultPackageFiles(args);
  return { cold_process_id: process.pid, reopen: reopened.measurement, reader: reading.measurement,
    counts: { source_units: snapshot.section_manifest.units.length, candidates: snapshot.candidates.length,
      proof_held_candidates: snapshot.candidates.filter(row => row.disposition_reason?.startsWith('REPORTED_OCCURRENCE_UNVERIFIED:')).length,
      ...reading.value } };
}
function coldProcess(input) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [__filename, '--cold'], { stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '', errorOutput = '', failure = null;
    const timer = setTimeout(() => { failure = Error('COLD_VERIFICATION_TIMEOUT'); child.kill('SIGTERM'); }, 30 * 60 * 1000);
    for (const [stream, isError] of [[child.stdout, false], [child.stderr, true]]) stream.on('data', bytes => {
      if (isError) errorOutput += bytes; else output += bytes;
      if (Buffer.byteLength(output) + Buffer.byteLength(errorOutput) > 1024 * 1024) {
        failure = Error('COLD_VERIFICATION_OUTPUT_LIMIT'); child.kill('SIGTERM');
      }
    });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      if (failure || code !== 0 || signal) return reject(failure || Error(`COLD_VERIFICATION_FAILED:${errorOutput}`));
      try { resolve(JSON.parse(output)); } catch (error) { reject(error); }
    });
    child.stdin.end(JSON.stringify(input));
  });
}
async function verifyReadyPackage(input) {
  const utilitySha256 = sha(fs.readFileSync(__filename));
  const checked = await ready(input), { runDirectory, outputDirectory } = input;
  assert(path.isAbsolute(outputDirectory) && path.resolve(outputDirectory) === outputDirectory
    && path.dirname(outputDirectory) === path.dirname(runDirectory) && outputDirectory !== runDirectory, 'NEW_SIBLING_REQUIRED');
  const reportFile = outputDirectory + '.verification.json';
  assert(!fs.existsSync(outputDirectory) && !fs.existsSync(reportFile), 'OUTPUT_EXISTS');
  const lock = require(path.join(checked.runtime, 'lib/storylines/private-kernel-lock')).acquirePrivateKernelLock({
    directory: runDirectory, name: '.batch.kernel-lock', legacy_name: '.batch.legacy-lock' });
  try {
    await ready(input);
    const api = require(path.join(checked.runtime, 'lib/server/ordinary-analysis-result-package'));
    const prepared = await measured(checked.runtime, () => api.prepareOrdinaryAnalysisResultPackage({
      job: checked.job, sourceDirectory: checked.sourceDirectory, outputDirectory, ...checked.profiles }));
    const receipt = prepared.value;
    assert.equal(receipt.schema, {
      'local-ordinary-development/1': 'storylines-ordinary-analysis-result-package/1.4.0',
      'local-ordinary-development/2': 'storylines-ordinary-analysis-result-package/1.5.0',
      'local-ordinary-development/3': 'storylines-ordinary-analysis-result-package/1.6.0'
    }[checked.config.schema]);
    assert.deepEqual(receipt.files.map(row => row.relative_path), FILES);
    assert.equal(sha(fs.readFileSync(__filename)), utilitySha256, 'UTILITY_CHANGED');
    const verification = await coldProcess({ ...input, receipt, utilitySha256 });
    assert.notEqual(verification.cold_process_id, process.pid);
    await ready(input);
    assert.equal(sha(fs.readFileSync(__filename)), utilitySha256, 'UTILITY_CHANGED');
    const report = { schema: 'local-ordinary-ready-package-verification/1', ...input, utility_sha256: utilitySha256,
      job: checked.job, receipt, preparation: prepared.measurement, ...verification,
      package_bytes: receipt.files.reduce((sum, row) => sum + row.byte_length, 0),
      file_count: receipt.files.length, model_calls: 0, registration_changes: false,
      human_acceptance: false, publication: false };
    save(reportFile, report);
    return { report_file: reportFile, report_sha256: sha(fs.readFileSync(reportFile)), ...report };
  } finally { lock(); }
}
if (require.main === module) {
  (async () => {
    if (process.argv[2] === '--cold') {
      let text = '';
      for await (const bytes of process.stdin) { text += bytes; assert(Buffer.byteLength(text) <= 8 * 1024 * 1024); }
      return cold(JSON.parse(text));
    }
    return verifyReadyPackage(read(path.resolve(process.argv[2])));
  })().then(value => console.log(JSON.stringify(value))).catch(error => { console.error(error.stack); process.exitCode = 1; });
}
module.exports = { verifyReadyPackage };
