'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const assert = require('node:assert/strict');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file));

const scope = new (require('node:async_hooks').AsyncLocalStorage)();
function mappedFile(file) {
  const state=scope.getStore();assert(state&&Object.hasOwn(state.mapping,file),'HISTORICAL_CODE_UNMAPPED');
  return state.mapping[file];
}
function observationValidatorFiles() {
  const state=scope.getStore();assert(state,'HISTORICAL_SCOPE_REQUIRED');
  require('./immutable-observation-code-map.cjs').verifyCodeMap(state);
  return state.files;
}
function isolatedObservationValidation() {
  const fs = require('node:fs'), crypto = require('node:crypto'), path = require('node:path');
  const assert = require('node:assert/strict'), Module = require('node:module');
  const payload = JSON.parse(fs.readFileSync(0, 'utf8'));
  const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
  const reverse=new Map(Object.entries(payload.mapping).map(([key,value])=>[value,key]));
  function checkedBytes(file) {
    file=reverse.get(file)||file;
    assert(Object.hasOwn(payload.files, file), 'OBSERVATION_VALIDATOR_UNPINNED');
    const target=payload.mapping[file];
    assert(fs.lstatSync(target).isFile() && fs.realpathSync(target) === target, 'OBSERVATION_VALIDATOR_FILE_CHANGED');
    const bytes = fs.readFileSync(target);
    assert.equal(sha(bytes), payload.files[file], 'OBSERVATION_VALIDATOR_CHANGED');
    return bytes;
  }
  for (const file of Object.keys(payload.files)) checkedBytes(file);
  const resolve=Module._resolveFilename;
  Module._resolveFilename=function(request,parent,isMain,options){
    if(Module.isBuiltin(request))return resolve.call(this,request,parent,isMain,options);
    let mappedParent=parent;
    if(parent&&payload.mapping[parent.filename]){
      mappedParent=Object.create(parent);mappedParent.filename=payload.mapping[parent.filename];
      mappedParent.paths=Module._nodeModulePaths(path.dirname(mappedParent.filename));
    }
    const resolved=resolve.call(this,payload.mapping[request]||request,mappedParent,isMain,options);
    assert(reverse.has(resolved),'HISTORICAL_RESOLUTION_UNMAPPED');
    return resolved.includes('/node_modules/@precedent-machine/shared-source-core/')
      ?resolved:reverse.get(resolved);
  };
  const load = Module._load;
  Module._load = function (request, parent, isMain) {
    if (!Module.isBuiltin(request)) checkedBytes(Module._resolveFilename(request, parent, isMain));
    return load.apply(this, arguments);
  };
  // Compile the checked bytes, not a second unchecked read after the hash check.
  Module._extensions['.js'] = (module, file) => module._compile(checkedBytes(file).toString('utf8'), file);
  Module._extensions['.cjs'] = Module._extensions['.js'];
  Module._extensions['.json'] = (module, file) => { module.exports = JSON.parse(checkedBytes(file).toString('utf8')); };
  const input = payload.input;
  input.observation_bytes = Buffer.from(input.observation_bytes, 'base64');
  input.canonical_bytes = Buffer.from(input.canonical_bytes, 'base64');
  const result = require(payload.importer).prepareCombinedObservationHolds(input);
  for (const file of Object.keys(payload.files)) checkedBytes(file);
  process.stdout.write(JSON.stringify(result));
}

function checkedObservationValidation(importer, files, input) {
  assert.deepEqual(observationValidatorFiles(), files, 'OBSERVATION_VALIDATOR_CHANGED');
  const result = require('node:child_process').spawnSync(process.execPath,
    ['-e', `(${isolatedObservationValidation.toString()})()`], {
      input: JSON.stringify({ importer, files, mapping: scope.getStore().mapping, input: { ...input,
        observation_bytes: input.observation_bytes.toString('base64'),
        canonical_bytes: input.canonical_bytes.toString('base64') } }),
      encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, timeout: 120000,
      env: { PATH: process.env.PATH }
    });
  assert.deepEqual(observationValidatorFiles(), files, 'OBSERVATION_VALIDATOR_CHANGED');
  assert(!result.error && result.status === 0 && result.signal === null,
    `OBSERVATION_VALIDATOR_REFUSED: ${result.error?.message || result.stderr}`);
  return JSON.parse(result.stdout);
}

function observationInput(input) {
  if (input.observations === undefined) return null;
  const value = input.observations;
  assert(value && Object.keys(value).sort().join(',') === 'file,sha256'
    && typeof value.file === 'string' && path.isAbsolute(value.file)
    && fs.realpathSync(value.file) === value.file
    && /^[a-f0-9]{64}$/.test(value.sha256 || ''), 'OBSERVATION_INPUT_INVALID');
  const stat = fs.lstatSync(value.file);
  assert(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 8 * 1024 * 1024, 'OBSERVATION_INPUT_INVALID');
  const fd = fs.openSync(value.file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const opened = fs.fstatSync(fd);
    assert(opened.ino === stat.ino && opened.dev === stat.dev && opened.size === stat.size, 'OBSERVATION_INPUT_CHANGED');
    const bytes = fs.readFileSync(fd);
    assert(bytes.length === stat.size && sha(bytes) === value.sha256, 'OBSERVATION_INPUT_CHANGED');
    return bytes;
  } finally { fs.closeSync(fd); }
}

function save(file, value) {
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(value) + '\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  const parent = fs.openSync(path.dirname(file), fs.constants.O_RDONLY);
  try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
}
async function checkedInput(input) {
  for (const key of ['verificationSha256', 'frozenSha256', 'readyReceiptSha256']) {
    assert(/^[a-f0-9]{64}$/.test(input[key] || ''), 'HASH_REQUIRED');
  }
  assert(path.isAbsolute(input.verificationFile) && fs.realpathSync(input.verificationFile) === input.verificationFile);
  assert.equal(sha(fs.readFileSync(input.verificationFile)), input.verificationSha256, 'VERIFICATION_CHANGED');
  const report = read(input.verificationFile);
  assert.equal(report.schema, 'local-ordinary-ready-package-verification/1');
  assert.equal(report.frozenSha256, input.frozenSha256, 'FROZEN_CHANGED');
  assert.equal(report.readyReceiptSha256, input.readyReceiptSha256, 'READY_RECEIPT_CHANGED');
  const runDirectory = report.runDirectory, runtime = path.join(runDirectory, 'runtime');
  assert(path.isAbsolute(runDirectory) && fs.realpathSync(runDirectory) === runDirectory);
  assert.equal(sha(fs.readFileSync(path.join(runDirectory, 'frozen.json'))), input.frozenSha256, 'FROZEN_CHANGED');
  const checked = require('./measure-local-ordinary-development.cjs').readRetainedOrdinaryDevelopmentInputs({
    runDirectory, frozenSha256: input.frozenSha256, batch: report.readyBatch,
    resultSha256: input.readyReceiptSha256 });
  assert.equal(checked.job.status, 'READY', 'JOB_NOT_READY');
  const jobSchemas = { 'local-ordinary-development/1': 'storylines-ordinary-analysis-job/1.8.0',
    'local-ordinary-development/2': 'storylines-ordinary-analysis-job/1.9.0',
    'local-ordinary-development/3': 'storylines-ordinary-analysis-job/1.10.0' };
  assert(Object.hasOwn(jobSchemas, checked.config.schema));
  assert.equal(checked.job.schema, jobSchemas[checked.config.schema]);
  assert.deepEqual(checked.job, report.job, 'READY_JOB_CHANGED');
  const batch = report.readyBatch;
  assert(Number.isSafeInteger(batch) && batch > 0);
  const batchDirectory = path.join(runDirectory, 'batches', String(batch)), batchFile = path.join(batchDirectory, 'result.json');
  assert.equal(sha(fs.readFileSync(batchFile)), input.readyReceiptSha256, 'READY_RECEIPT_CHANGED');
  const receipt = read(batchFile);
  assert.equal(receipt.schema, 'local-ordinary-development-batch/1');
  assert.equal(receipt.frozen_sha256, input.frozenSha256);
  assert.equal(receipt.batch, batch);
  assert.equal(receipt.result.status, 'READY', 'JOB_NOT_READY');
  assert.equal(receipt.result.ordinary_analysis_job_id, checked.job.ordinary_analysis_job_id);
  assert.equal(receipt.result.version, checked.job.version);
  assert.deepEqual(receipt.result.outcome, checked.job.outcome);
  assert.deepEqual(checked.receipt, receipt, 'READY_STATE_CHANGED');
  assert.deepEqual(fs.readdirSync(path.join(runDirectory, 'batches')).sort((a, b) => Number(a) - Number(b)),
    Array.from({ length: batch }, (_, i) => String(i + 1)), 'READY_NOT_FINAL_BATCH');
  assert.deepEqual(fs.readdirSync(batchDirectory).sort(), [...Object.keys(receipt.batch_files), 'result.json'].sort());
  for (const [name, hash] of Object.entries(receipt.batch_files)) {
    assert.equal(path.basename(name), name);
    const file = path.join(batchDirectory, name);
    assert(fs.lstatSync(file).isFile() && !fs.lstatSync(file).isSymbolicLink());
    assert.equal(sha(fs.readFileSync(file)), hash, 'READY_BATCH_FILES_CHANGED');
  }
  const directory = report.outputDirectory;
  assert(path.isAbsolute(directory) && fs.realpathSync(directory) === directory
    && path.dirname(directory) === path.dirname(runDirectory) && directory !== runDirectory, 'PACKAGE_PATH_INVALID');
  assert.equal(input.verificationFile, directory + '.verification.json');
  const profiles = require(path.join(runtime, 'lib/server/ordinary-analysis-profile-resolver'))
    .resolveOrdinaryAnalysisProfilesForBinding(checked.job.request.binding);
  assert(profiles, 'PROFILES_INVALID');
  assert.equal(report.receipt.schema, {
    'local-ordinary-development/1': 'storylines-ordinary-analysis-result-package/1.4.0',
    'local-ordinary-development/2': 'storylines-ordinary-analysis-result-package/1.5.0',
    'local-ordinary-development/3': 'storylines-ordinary-analysis-result-package/1.6.0'
  }[checked.config.schema]);
  return { report, runDirectory, runtime, checked, directory, profiles };
}
async function packageGrouping(input, reopen = false) {
  assert(reopen,'HISTORICAL_REPLAY_READ_ONLY');
  const verifierHash=sha(fs.readFileSync(__filename));
  const ownHash=scope.getStore().utilityHash, checked = await checkedInput(input);
  const observationBytes = observationInput(input);
  const importerFile = observationBytes === null ? null
    : require.resolve('../../lib/server/combined-observation-holds');
  const importerSha = importerFile === null ? null : sha(fs.readFileSync(mappedFile(importerFile)));
  const validatorFiles = importerFile === null ? null : observationValidatorFiles();
  const downstream = input.downstreamRuntime === undefined ? null
    : require('./local-observation-reading-runtime.cjs');
  assert(downstream === null || observationBytes !== null, 'READING_RUNTIME_REQUIRES_OBSERVATIONS');
  const downstreamCodeSha = downstream === null ? null
    : sha(fs.readFileSync(require.resolve('./local-observation-reading-runtime.cjs')));
  if (downstream) downstream.verifyObservationReadingRuntime(input.downstreamRuntime);
  const { runtime, report, directory, profiles, runDirectory } = checked;
  const output = input.outputDirectory;
  assert(path.isAbsolute(output) && path.resolve(output) === output && path.dirname(output) === path.dirname(runDirectory)
    && ![runDirectory, directory, input.downstreamRuntime?.directory].includes(output), 'NEW_SIBLING_REQUIRED');
  assert(reopen ? fs.realpathSync(output) === output : !fs.existsSync(output), 'OUTPUT_EXISTS');
  if (reopen && validatorFiles !== null) {
    assert.deepEqual(read(path.join(output, 'receipt.json')).observation_validator_files,
      validatorFiles, 'OBSERVATION_VALIDATOR_CHANGED');
  }
  const lock = require(path.join(runtime, 'lib/storylines/private-kernel-lock')).acquirePrivateKernelLock({
    directory: runDirectory, name: '.batch.kernel-lock', legacy_name: '.batch.legacy-lock' });
  try {
    await checkedInput(input);
    const api = require(path.join(runtime, 'lib/server/ordinary-analysis-result-package'));
    const packageInput = { job: checked.checked.job, directory, receipt: report.receipt, ...profiles };
    const session = require(path.join(runtime, 'lib/storylines/candidate-proof-verification-session'));
    const prepared = await session.withCandidateProofVerificationSession(async () => {
      const opened = await api.reopenOrdinaryAnalysisResultPackageWithArtifact(packageInput);
      const snapshot = opened.verified_artifact.snapshot;
      const source = require(path.join(runtime, 'lib/storylines/local-source-bundle')).loadLocalSourceBundle({ directory });
      const scope = { analysis_run_id: snapshot.analysis_run_id };
      const reviewStore = { readByStorylineReleaseId: async () => null };
      const reader = require(path.join(runtime, 'lib/server/storyline-read-scope')).createSavedStorylineReadScopeReader({
        directory, reviewStore, pinnedSnapshot: { ...scope, analysis_snapshot_id: snapshot.analysis_snapshot_id } });
      const projection = await reader.read(scope);
      const source_account = require(path.join(runtime, 'lib/client/ordinary-chronological-account'))
        .projectOrdinaryChronologicalAccount(projection);
      assert.equal(source_account.coverage.qualification, 'UNQUALIFIED_DRAFT');
      const { readSavedCombinedFactAccount } = require(path.join(runtime, 'lib/server/saved-combined-fact-account'));
      const factInput = { directory, read_scope: scope, reviewStore };
      const original = await readSavedCombinedFactAccount(factInput);
      const source_audit_holds = require(path.join(runtime, 'lib/server/combined-source-audit-holds'))
        .prepareSavedSourceAuditHolds({ snapshot, directory, source_account, fact_account: original,
          sourceAuditProfile: profiles.sourceAuditProfile });
      let independent_observation_holds = null;
      if (observationBytes !== null) {
        const sourceStore = require(path.join(runtime, 'lib/storylines/phase1a-store'))
          .createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true });
        independent_observation_holds = checkedObservationValidation(importerFile, validatorFiles, {
          observation_bytes: observationBytes, observation_sha256: input.observations.sha256,
          snapshot, source_account, fact_account: original,
          model_records: sourceStore.listModelRuns(snapshot.analysis_run_id),
          canonical_bytes: source.readCanonicalBytes(), source_audit_holds
        });
      }
      const fact_account = await readSavedCombinedFactAccount({ ...factInput,
        model_assessments: independent_observation_holds?.model_assessments || source_audit_holds.model_assessments });
      const source_units = source.bundle.source_units.map(({ source_unit_id, text }, index) => ({ index, source_unit_id, text }));
      let structural_groups = snapshot.section_manifest.structural_groups;
      if (!structural_groups) {
        const section = source.bundle.ordered_section;
        const projected = require(path.join(runtime, 'lib/storylines/background-section-source'))
          .createStructuralRangeProjector({ document: source.document,
            canonicalBytes: source.readCanonicalBytes(), rawBytes: source.readRawBytes() })
          .projectExactRangeWithStructuralGroups({ startByte: section.start_byte, endByte: section.end_byte });
        assert.deepEqual(projected.sourceUnits.map(row => row.source_unit_id), source_units.map(row => row.source_unit_id));
        structural_groups = projected.structuralGroups;
      }
      const candidates = new Map(snapshot.candidates.map(row => [row.candidate_id, row]));
      const record_origins = fact_account.records.map(row => ({ record_ref: row.record_ref,
        source_unit_id: candidates.get(row.record_ref.record_id).source_unit_id }));
      const indices = new Map(source_units.map(row => [row.source_unit_id, row.index]));
      const source_context_groups = structural_groups.map(group => ({ id: group.structural_group_id,
        source_indices: group.members.map(row => indices.get(row.source_unit_id)) }));
      const basis = { fact_account, source_account, snapshot, source_units, structural_groups, record_origins,
        source_outline: null, source_context_groups, source_audit_holds,
        ...(independent_observation_holds === null ? {} : { independent_observation_holds }) };
      const planInput = { ...basis, unresolved_references: snapshot.unresolved_references };
      const plan = downstream
        ? downstream.prepareObservationGroupingPlan(input.downstreamRuntime, planInput)
        : require(path.join(runtime, 'lib/server/combined-event-grouping-plan')).prepareCombinedGroupingPlan(planInput);
      return { basis, plan };
    });
    await checkedInput(input);
    api.verifyOrdinaryAnalysisResultPackageFiles(packageInput);
    assert.equal(sha(fs.readFileSync(__filename)), verifierHash, 'VERIFIER_CHANGED');
    if (observationBytes !== null) {
      assert(observationInput(input).equals(observationBytes), 'OBSERVATION_INPUT_CHANGED');
      assert.equal(sha(fs.readFileSync(mappedFile(importerFile))), importerSha, 'OBSERVATION_IMPORTER_CHANGED');
      assert.deepEqual(observationValidatorFiles(), validatorFiles, 'OBSERVATION_VALIDATOR_CHANGED');
    }
    if (downstream) {
      downstream.verifyObservationReadingRuntime(input.downstreamRuntime);
      assert.equal(sha(fs.readFileSync(require.resolve('./local-observation-reading-runtime.cjs'))),
        downstreamCodeSha, 'READING_RUNTIME_ADAPTER_CHANGED');
    }
    const receipt = { schema: 'local-ordinary-package-grouping/1', ...input, utility_sha256: ownHash,
      ...(importerSha === null ? {} : { observation_importer_sha256: importerSha,
        observation_validator_files: validatorFiles }),
      ...(downstream === null ? {} : { downstream_adapter_sha256: downstreamCodeSha }),
      ordinary_analysis_job_id: checked.checked.job.ordinary_analysis_job_id,
      package_receipt_id: report.receipt.receipt_id, analysis_snapshot_id: prepared.basis.snapshot.analysis_snapshot_id,
      extraction_profile_identity: checked.checked.job.request.binding.extraction_profile_identity,
      source_audit_profile_identity: checked.checked.job.request.binding.source_audit_profile_identity,
      fact_account_id: prepared.basis.fact_account.account_id, packet_count: prepared.plan.packets.length,
      source_context_basis: 'ADMITTED_STRUCTURAL_GROUPS_NOT_EVENT_OWNERSHIP',
      source_outline: 'NOT_GENERATED', model_calls: 0, human_review: 'NOT_REVIEWED',
      fact_acceptance: false, registration_changes: false, publication: false };
    if (reopen) {
      assert.deepEqual(read(path.join(output, 'basis.json')), prepared.basis, 'GROUPING_BASIS_CHANGED');
      assert.deepEqual(read(path.join(output, 'plan.json')), prepared.plan, 'GROUPING_PLAN_CHANGED');
    } else {
      fs.mkdirSync(output, { mode: 0o700 });
      save(path.join(output, 'basis.json'), prepared.basis);
      save(path.join(output, 'plan.json'), prepared.plan);
    }
    receipt.files = Object.fromEntries(['basis.json', 'plan.json'].map(name => [name, sha(fs.readFileSync(path.join(output, name)))]));
    if (reopen) {
      assert.deepEqual(read(path.join(output, 'receipt.json')), receipt, 'GROUPING_RECEIPT_CHANGED');
      return { ...prepared, receipt, runtime: input.downstreamRuntime?.directory || runtime,
        ...(downstream === null ? {} : { extractionRuntime: runtime, downstreamRuntime: input.downstreamRuntime }),
        profiles, packageDirectory: directory, runDirectory };
    }
    save(path.join(output, 'receipt.json'), receipt);
    return receipt;
  } finally { lock(); }
}
async function reopenPackageGrouping({ directory, receiptSha256 }) {
  assert(path.isAbsolute(directory) && fs.realpathSync(directory) === directory);
  const file = path.join(directory, 'receipt.json');
  assert(/^[a-f0-9]{64}$/.test(receiptSha256 || ''));
  assert.equal(sha(fs.readFileSync(file)), receiptSha256, 'GROUPING_RECEIPT_CHANGED');
  const receipt = read(file);
  assert.equal(receipt.outputDirectory, directory);
  const input = Object.fromEntries(['verificationFile', 'verificationSha256', 'frozenSha256',
    'readyReceiptSha256', 'outputDirectory'].map(key => [key, receipt[key]]));
  if (receipt.observations !== undefined) input.observations = receipt.observations;
  if (receipt.downstreamRuntime !== undefined) {
    input.downstreamRuntime = receipt.downstreamRuntime;
    assert.equal(sha(fs.readFileSync(require.resolve('./local-observation-reading-runtime.cjs'))),
      receipt.downstream_adapter_sha256, 'READING_RUNTIME_ADAPTER_CHANGED');
  }
  const result = await packageGrouping(input, true);
  assert.equal(sha(fs.readFileSync(file)), receiptSha256, 'GROUPING_RECEIPT_CHANGED');
  return result;
}
module.exports = { readRetainedReadyPackageInput: checkedInput, reopenPackageGrouping: async descriptor => {
  const file=path.join(descriptor.directory,'receipt.json');
  assert.equal(sha(fs.readFileSync(file)),descriptor.receiptSha256);
  const state=require('./immutable-observation-code-map.cjs').prepareCodeMap(read(file),descriptor.validatorSnapshot||null);
  return scope.run(state,()=>reopenPackageGrouping(descriptor));
} };
