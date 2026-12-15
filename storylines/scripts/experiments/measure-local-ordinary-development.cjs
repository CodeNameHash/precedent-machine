'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { retainedRunCallMeasurement } = require('../../lib/storylines/retained-run-call-measurement');
const { readPinnedOrdinarySourceSelection } = require('../../lib/server/ordinary-source-execution-registry');
const { createSharedSourceRecordCodec } = require('../../lib/storylines/shared-source-record-codec');
const { originalGovernedAdmission, reboundGovernedBundle } = require('./run-local-ordinary-development.cjs');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

function bytes(file) {
  const stat = fs.lstatSync(file);
  assert(stat.isFile() && !stat.isSymbolicLink(), 'UNSAFE_FILE');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const opened = fs.fstatSync(fd);
    assert.equal(opened.dev, stat.dev, 'FILE_CHANGED');
    assert.equal(opened.ino, stat.ino, 'FILE_CHANGED');
    return fs.readFileSync(fd);
  } finally { fs.closeSync(fd); }
}
function files(directory) {
  assert(fs.lstatSync(directory).isDirectory() && !fs.lstatSync(directory).isSymbolicLink(), 'UNSAFE_DIRECTORY');
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    assert(!entry.isSymbolicLink(), 'SYMLINK_REFUSED');
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? files(file) : [file];
  });
}
function inventory(directory, roots) {
  return Object.fromEntries(roots.flatMap(root => files(path.join(directory, root)))
    .sort().map(file => [path.relative(directory, file), sha(bytes(file))]));
}
function pinned(file, expected) {
  assert.match(expected || '', /^[a-f0-9]{64}$/, 'HASH_REQUIRED');
  const value = bytes(file);
  assert.equal(sha(value), expected, 'PIN_CHANGED');
  return value;
}
function inside(directory, relative) {
  assert(typeof relative === 'string' && relative.length && !path.isAbsolute(relative)
    && !relative.split(/[\\/]/).some(part => !part || part === '.' || part === '..'), 'PATH_INVALID');
  return path.join(directory, relative);
}

function readRetainedOrdinaryDevelopmentInputs(input) {
  assert.deepEqual(Object.keys(input).sort(), ['runDirectory', 'frozenSha256', 'batch', 'resultSha256'].sort(), 'INPUT_FIELDS_INVALID');
  const { runDirectory, frozenSha256, batch, resultSha256 } = input;
  const directory = path.resolve(runDirectory);
  assert.equal(fs.realpathSync(directory), directory, 'DIRECTORY_LINK_REFUSED');
  assert(Number.isSafeInteger(batch) && batch > 0, 'BATCH_REQUIRED');
  const frozenFile = path.join(directory, 'frozen.json');
  const config = JSON.parse(pinned(frozenFile, frozenSha256));
  const versions = { 'local-ordinary-development/1': '8', 'local-ordinary-development/2': '9',
    'local-ordinary-development/3': '10' };
  assert(Object.hasOwn(versions, config.schema), 'CONFIG_SCHEMA_INVALID');
  const version = versions[config.schema];
  assert.equal(config.policy.schema, `storylines-ordinary-source-installed-execution-policy/1.${version}.0`);
  assert.equal(config.policy.extraction_profile_key, version !== '8'
    ? 'phase2-meeting-owner-context/2.14' : 'phase2-recent-meeting-occurrence/2.13');
  if (version === '10') assert.equal(config.policy.source_audit_profile_key,
    'phase2-prose-support/development-six-candidate-96k-sixteen-source/2.7');
  assert.equal(config.runtime, path.join(directory, 'runtime'), 'RUNTIME_INVALID');
  assert.equal(config.assessment_partition, 'DEVELOPMENT');
  assert.equal(config.maximum_calls_per_batch, 4);
  assert.equal(config.retries, 0);
  assert.equal(config.response_parser_version, 'storylines-codex-cli-jsonl/1.2.0');
  assert.equal(config.policy.provider_options.parserVersion, config.response_parser_version);
  const prefix = version === '10' ? 'local-ordinary-development-214-audit27-'
    : `local-ordinary-development-${version === '8' ? 213 : 214}-`;
  assert.equal(config.policy.policy_id, prefix + sha(JSON.stringify({
    binary_sha256: config.binary_sha256, launcher_sha256: config.launcher_sha256 })));
  assert.equal(config.policy.provider_options.binaryPath, config.launcher);
  assert.equal(config.policy.durable_invocation_identity.binary_path, config.launcher);
  assert.equal(config.policy.durable_invocation_identity.binary_file_identity.resolved_path, config.launcher);
  assert.equal(config.policy.durable_invocation_identity.binary_file_identity.size, bytes(config.launcher).length);
  const resultFile = path.join(directory, 'batches', String(batch), 'result.json');
  const receipt = JSON.parse(pinned(resultFile, resultSha256));
  assert.equal(receipt.schema, 'local-ordinary-development-batch/1');
  assert.equal(receipt.frozen_sha256, frozenSha256);
  assert.equal(receipt.batch, batch);
  assert.equal(receipt.result?.ordinary_analysis_job_id, config.job_id);
  assert(['PAUSED', 'READY'].includes(receipt.result?.status), 'BATCH_NOT_COMMITTED');
  assert(Number.isSafeInteger(receipt.final_reserved) && receipt.final_reserved >= 0, 'CALL_COUNT_INVALID');
  const selectionDirectory = inside(directory, `registry/${config.selection_key}/source`);

  function check() {
    pinned(frozenFile, frozenSha256); pinned(resultFile, resultSha256);
    assert.deepEqual(fs.readdirSync(path.join(directory, 'batches')).sort((a, b) => Number(a) - Number(b)),
      Array.from({ length: batch }, (_, index) => String(index + 1)), 'STALE_BATCH');
    assert.deepEqual(inventory(directory, ['registry', 'jobs', 'worker']), receipt.saved_files, 'SAVED_STATE_CHANGED');
    const batchDirectory = path.dirname(resultFile);
    assert(!fs.existsSync(path.join(batchDirectory, 'failure.json')), 'FAILED_BATCH');
    const batchFiles = Object.fromEntries(files(batchDirectory)
      .filter(file => path.basename(file) !== 'result.json')
      .sort().map(file => [path.relative(batchDirectory, file), sha(bytes(file))]));
    assert.deepEqual(batchFiles, receipt.batch_files, 'BATCH_STATE_CHANGED');
    assert.deepEqual(inventory(config.runtime, ['lib', 'scripts', 'node_modules']),
      config.runtime_files, 'RUNTIME_CHANGED');
    for (const [file, expected] of Object.entries(config.external_files)) pinned(file, expected);
    for (const [file, expected] of [[config.binary, config.binary_sha256], [config.launcher, config.launcher_sha256],
      [config.source_file, config.source_sha256], [path.join(directory, 'jobs/00000000.json'), config.initial_job_record_sha256]]) {
      assert.equal(fs.realpathSync(file), file, 'FILE_LINK_REFUSED'); pinned(file, expected);
    }
  }
  check();
  if (version === '10') {
    const resolved = require(path.join(config.runtime, 'lib/server/ordinary-analysis-profile-resolver'))
      .resolveOrdinaryAnalysisProfilesForBinding(config.request.binding);
    assert(resolved && resolved.sourceAuditProfile.version === '2.7.0', 'AUDIT_PROFILE_BINDING_INVALID');
    assert.deepEqual(config.policy.source_audit_profile_identity, config.request.binding.source_audit_profile_identity);
  }
  function verifyGovernedSource() {
    const selected = readPinnedOrdinarySourceSelection({ directory: path.join(directory, 'registry'),
      host_id: config.host_id, installed_policy: config.policy,
      policy_sha256: sha(createSharedSourceRecordCodec().canonicalJson(config.policy)),
      selection_key: config.selection_key });
    assert.deepEqual(selected.binding, config.request.binding, 'SOURCE_BINDING_CHANGED');
    assert.equal(selected.source_directory, selectionDirectory, 'SOURCE_DIRECTORY_CHANGED');
    const load = require(path.join(config.runtime, 'lib/storylines/local-source-bundle')).loadLocalSourceBundle;
    const loaded = load({ directory: selected.source_directory });
    assert.equal(loaded.bundle.bundle_id, config.source_bundle_id);
    assert.equal(sha(loaded.readCanonicalBytes()), config.canonical_sha256);
    if (loaded.bundle.schema === 'storylines-local-source-bundle/1.1.0')
      assert(config.governed_source_rebinding, 'GOVERNED_SOURCE_LINEAGE_REQUIRED');
    if (config.governed_source_rebinding === undefined) return;
    const lineage = config.governed_source_rebinding;
    assert.deepEqual(Object.keys(lineage).sort(), ['schema', 'original_admission', 'original_intake_request',
      'original_bundle_id', 'new_intake_request', 'new_bundle_id'].sort());
    assert.equal(lineage.schema, 'local-governed-source-rebinding/1');
    const pin = config.governed_source_rebinding.original_admission;
    assert.equal(fs.realpathSync(pin.file), pin.file, 'FILE_LINK_REFUSED');
    pinned(pin.file, pin.sha256);
    const original = load({ directory: path.dirname(config.source_file) }).bundle;
    assert.equal(original.bundle_id, lineage.original_bundle_id);
    assert.deepEqual(originalGovernedAdmission(pin, original, lineage.new_intake_request.binding),
      lineage.original_intake_request);
    assert.deepEqual(lineage.new_intake_request.binding.execution_policy, config.policy.identity);
    assert.equal(config.selection_key, 'intake/' + lineage.new_intake_request.ordinary_source_intake_id.split(':')[1]);
    assert.equal(lineage.new_bundle_id, config.source_bundle_id);
    assert.deepEqual(reboundGovernedBundle(original, lineage.new_intake_request), loaded.bundle,
      'GOVERNED_SOURCE_REBINDING_CHANGED');
  }
  verifyGovernedSource();
  const frozen = name => require(path.join(config.runtime, 'lib/storylines', name));
  const jobs = Object.keys(receipt.saved_files).filter(file => /^jobs\/\d{8}\.json$/.test(file)).sort();
  assert(jobs.length, 'JOB_REQUIRED');
  let previous = null, job;
  for (const [index, file] of jobs.entries()) {
    assert.equal(file, `jobs/${String(index).padStart(8, '0')}.json`, 'JOB_HISTORY_INVALID');
    const row = JSON.parse(bytes(path.join(directory, file)));
    const { record_id, ...body } = row;
    assert.equal(record_id, frozen('phase0-analysis').contentId('local-development-job-record', body));
    assert.equal(row.prior_record_id, previous);
    assert.equal(row.schema, 'local-development-single-job-store/1');
    frozen('ordinary-analysis-job').assertOrdinaryAnalysisJob(row.job);
    job = row.job;
    assert.equal(job.schema, `storylines-ordinary-analysis-job/1.${version}.0`);
    assert.equal(job.version, index);
    assert.equal(job.ordinary_analysis_job_id, config.job_id);
    assert.deepEqual(job.request, config.request);
    previous = record_id;
  }
  assert.equal(job.version, receipt.result.version, 'JOB_VERSION_CHANGED');
  assert.equal(job.status, receipt.result.status, 'JOB_NOT_COMMITTED');
  assert.deepEqual(job.outcome, receipt.result.outcome, 'JOB_OUTCOME_CHANGED');
  check();
  verifyGovernedSource();
  return { directory, config, receipt, job, selectionDirectory };
}

function measureLocalOrdinaryDevelopment(input) {
  const { frozenSha256, batch, resultSha256 } = input;
  const { config, receipt, selectionDirectory } = readRetainedOrdinaryDevelopmentInputs(input);
  const frozen = name => require(path.join(config.runtime, 'lib/storylines', name));
  const loaded = frozen('local-source-bundle').loadLocalSourceBundle({ directory: selectionDirectory });
  if (loaded.bundle.schema === 'storylines-local-source-bundle/1.1.0')
    assert(config.governed_source_rebinding, 'GOVERNED_SOURCE_LINEAGE_REQUIRED');
  assert.equal(loaded.bundle.bundle_id, config.source_bundle_id);
  assert.equal(sha(loaded.readCanonicalBytes()), config.canonical_sha256);
  const analysisDirectory = path.join(selectionDirectory, 'analysis');
  const store = frozen('phase1a-store').createFilePhase1AStore({ directory: analysisDirectory, readOnly: true });
  const runs = store.listRuns();
  assert.equal(runs.length, 1, 'RUN_SELECTION_AMBIGUOUS');
  const run = runs[0], snapshot = store.getSnapshot(run.analysis_snapshot_id);
  let sourceAuditRun = null, auditModelRuns = [];
  if (fs.existsSync(path.join(analysisDirectory, 'candidate-source-audit.json'))) {
    const audit = frozen('phase1c-candidate-source-audit-store')
      .createFileCandidateSourceAuditStore({ directory: analysisDirectory, readOnly: true });
    const auditRuns = audit.listRuns();
    assert(auditRuns.length <= 1, 'AUDIT_SELECTION_AMBIGUOUS');
    if (auditRuns.length) {
      sourceAuditRun = auditRuns[0];
      auditModelRuns = audit.listModelRuns(sourceAuditRun.audit_run_id);
    }
  }
  const journalDirectory = path.join(selectionDirectory, 'cli-responses');
  const journalRecords = files(journalDirectory).filter(file => file.endsWith('.json'))
    .map(file => JSON.parse(bytes(file)));
  const measurement = retainedRunCallMeasurement({ run, snapshot,
    modelRuns: store.listModelRuns(run.analysis_run_id), sourceAuditRun, auditModelRuns,
    journalRecords, providerOptions: config.policy.provider_options,
    historicalInvocationBase: config.policy.durable_invocation_identity });
  assert.equal(measurement.calls.native_attempts, receipt.final_reserved, 'RESERVATION_COUNT_MISMATCH');
  readRetainedOrdinaryDevelopmentInputs(input);
  return { schema: 'local-ordinary-development-measurement/1', frozen_sha256: frozenSha256,
    batch, result_sha256: resultSha256, measurement, model_calls: 0, source_writes: false };
}
if (require.main === module) {
  const [runDirectory, frozenSha256, batch, resultSha256, extra] = process.argv.slice(2);
  try {
    assert.equal(extra, undefined, 'ARGUMENTS_INVALID');
    console.log(JSON.stringify(measureLocalOrdinaryDevelopment({
      runDirectory, frozenSha256, batch: Number(batch), resultSha256 })));
  } catch (error) { console.error(error.stack); process.exitCode = 1; }
}
module.exports = { measureLocalOrdinaryDevelopment, readRetainedOrdinaryDevelopmentInputs };
