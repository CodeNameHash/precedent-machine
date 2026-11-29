const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { createLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { createOrdinaryGovernedSourceDescriptor }
  = require('../lib/storylines/ordinary-governed-source-descriptor');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { createOrdinaryAnalysisResultFixture }
  = require('./helpers/ordinary-analysis-result-fixture');
const { prepareOrdinaryAnalysisResultPackage, reopenOrdinaryAnalysisResultPackage,
  reopenOrdinaryAnalysisResultPackageWithArtifact, validateOrdinaryAnalysisResultReceipt,
  deriveOrdinaryAnalysisResultReceiptId }
  = require('../lib/server/ordinary-analysis-result-package');
const { migratePhase1AStore } = require('../scripts/migrate-phase1a-store');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');

function reseal(receipt) {
  const body = Object.fromEntries(Object.entries(receipt).filter(([key]) => key !== 'receipt_id'));
  return { receipt_id: contentId('ordinary-analysis-result-package-receipt', body), ...body };
}

function assertDeeplyFrozen(value, seen = new WeakSet()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true);
  for (const child of Object.values(value)) assertDeeplyFrozen(child, seen);
}

test('READY result becomes one content-addressed private three-file receipt and reopens offline', async t => {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const outputDirectory = path.join(saved.root, 'package');
  const calls = saved.provider.callCount;
  const receipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  assert.deepEqual(Object.keys(receipt).sort(), ['files', 'job_version', 'ordinary_analysis_job_id',
    'ready_outcome', 'receipt_id', 'request_binding', 'schema']);
  assert.match(receipt.receipt_id, /^ordinary-analysis-result-package-receipt:[a-f0-9]{64}$/);
  assert.equal(deriveOrdinaryAnalysisResultReceiptId({ job: saved.job, files: receipt.files }),
    receipt.receipt_id);
  let invoked = false;
  const accessor = {};
  Object.defineProperty(accessor, 'job', { enumerable: true, get() {
    invoked = true; return saved.job;
  } });
  accessor.files = receipt.files;
  assert.throws(() => deriveOrdinaryAnalysisResultReceiptId(accessor),
    /RESULT_PACKAGE_RECEIPT_IDENTITY_INPUT_INVALID/);
  assert.equal(invoked, false);
  const arrayHash = structuredClone(receipt.files);
  arrayHash[0].sha256 = [arrayHash[0].sha256];
  assert.throws(() => deriveOrdinaryAnalysisResultReceiptId({ job: saved.job,
    files: arrayHash }), /RESULT_PACKAGE_RECEIPT_INVALID/);
  assert.equal(JSON.stringify(receipt).includes(saved.root), false);
  assert.deepEqual(receipt.files.map(row => row.relative_path), [
    'local-source-bundle.json', 'analysis/phase1a-analysis.json',
    'analysis/candidate-source-audit.json'
  ]);
  assert.deepEqual(validateOrdinaryAnalysisResultReceipt({ job: saved.job, receipt,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }), receipt);
  const reopened = await reopenOrdinaryAnalysisResultPackage({ job: saved.job,
    directory: outputDirectory, receipt, extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  assert.deepEqual(reopened, { receipt,
    analysis_run_id: saved.job.outcome.analysis_run_id,
    analysis_snapshot_id: saved.job.outcome.analysis_snapshot_id,
    candidate_source_audit_id: saved.job.outcome.candidate_source_audit_id,
    source_bundle_id: saved.job.request.binding.source_bundle_id });
  assert.equal(Object.hasOwn(reopened, 'verified_artifact'), false);
  assert.equal(JSON.stringify(reopened).includes('verified_artifact'), false);
  assert.equal(saved.provider.callCount, calls);
  assert.equal(fs.statSync(outputDirectory).mode & 0o777, 0o700);
  for (const row of receipt.files) {
    assert.ok(row.byte_length > 0 && row.byte_length <= 64 * 1024 * 1024);
    assert.match(row.sha256, /^[a-f0-9]{64}$/);
    assert.equal(fs.statSync(path.join(outputDirectory, row.relative_path)).mode & 0o777, 0o600);
  }
});

test('selected instructions survive result packaging and cannot be added or removed from a different run', async t => {
  for (const extractionPromptVersion of [undefined, '1.2.0']) {
    const saved = await createOrdinaryAnalysisResultFixture(t, {
      assessmentPartition: 'DEVELOPMENT', extractionPromptVersion });
    const options = { job: saved.job, sourceDirectory: saved.sourceDirectory,
      outputDirectory: path.join(saved.root, 'selected-package'),
      extractionProfile: DISCLOSURE_PROCESS_PROFILE,
      sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE };
    const receipt = await prepareOrdinaryAnalysisResultPackage(options);
    assert.equal(receipt.request_binding.extraction_prompt_version, extractionPromptVersion);
    await reopenOrdinaryAnalysisResultPackage({ ...options, directory: options.outputDirectory, receipt });
    const changed = structuredClone(saved.job);
    if (extractionPromptVersion) {
      delete changed.request.binding.extraction_prompt_version;
      changed.schema = 'storylines-ordinary-analysis-job/1.1.0';
    } else {
      changed.request.binding.extraction_prompt_version = '1.2.0';
      changed.schema = 'storylines-ordinary-analysis-job/1.4.0';
    }
    changed.request.schema = changed.schema.replace('-job/', '-job-request/');
    changed.ordinary_analysis_job_id = contentId('ordinary-analysis-job', changed.request);
    await assert.rejects(prepareOrdinaryAnalysisResultPackage({ ...options, job: changed,
      outputDirectory: path.join(saved.root, 'wrong-package') }), /RESULT_PACKAGE_ANALYSIS_MISMATCH/);
    if (extractionPromptVersion) {
      const store = createFilePhase1AStore({ directory: path.join(saved.sourceDirectory, 'analysis') });
      store.updateRun(saved.job.outcome.analysis_run_id, 'ready', { extraction_prompt_binding: null });
      await assert.rejects(prepareOrdinaryAnalysisResultPackage({ ...options,
        outputDirectory: path.join(saved.root, 'unbound-package') }), /READ_SCOPE_ANALYSIS_RUN_IDENTITY_INVALID/);
    }
  }
});

test('private artifact is deeply immutable while public reopen omits it', async t => {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const outputDirectory = path.join(saved.root, 'package');
  const receipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  const privateResult = await reopenOrdinaryAnalysisResultPackageWithArtifact({ job: saved.job,
    directory: outputDirectory, receipt, extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  assertDeeplyFrozen(privateResult.verified_artifact);
  const publicResult = await reopenOrdinaryAnalysisResultPackage({ job: saved.job,
    directory: outputDirectory, receipt, extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  assert.equal(Object.hasOwn(publicResult, 'verified_artifact'), false);
  assert.equal(JSON.stringify(publicResult).includes('verified_artifact'), false);
});

test('result preparation rejects descriptor presence that is not bound to its run and snapshot',
  async t => {
    const saved = await createOrdinaryAnalysisResultFixture(t);
    const file = path.join(saved.sourceDirectory, 'local-source-bundle.json');
    const legacy = JSON.parse(fs.readFileSync(file));
    const role = legacy.package_document.sec_identity.source_role;
    const descriptor = createOrdinaryGovernedSourceDescriptor({ scope: {
      ordinary_source_intake_id: `ordinary-source-intake:${'1'.repeat(64)}`,
      request_digest: '2'.repeat(64), transaction_id: legacy.transaction_id,
      admission_set_id: legacy.admission_set_id,
      source_policy: { policy_id: 'bounded-source', version: '1.0.0', digest: '3'.repeat(64) },
      expected_source_roles: [role], present_source_roles: [role], source_gaps: [],
      status: 'SOURCE_SCOPE_SATISFIED'
    }, packageDocument: legacy.package_document, sourceUnits: legacy.source_units,
    orderedSection: legacy.ordered_section });
    const governed = createLocalSourceBundle({ transactionId: legacy.transaction_id,
      admissionSetId: legacy.admission_set_id, packageDocument: legacy.package_document,
      sourceUnits: legacy.source_units, orderedSection: legacy.ordered_section,
      sourceGaps: legacy.source_gaps, governedSourceDescriptor: descriptor });
    fs.writeFileSync(file, `${JSON.stringify(governed)}\n`, { mode: 0o600 });
    const outputDirectory = path.join(saved.root, 'descriptor-mismatch-package');
    await assert.rejects(prepareOrdinaryAnalysisResultPackage({ job: saved.job,
      sourceDirectory: saved.sourceDirectory, outputDirectory,
      extractionProfile: DISCLOSURE_PROCESS_PROFILE,
      sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }),
    /PROCESS_SOURCE_BUNDLE_SCOPE_MISMATCH/);
    assert.equal(fs.existsSync(outputDirectory), false);
  });

test('legacy and content-addressed sources produce the same three-file receipt', async t => {
  const saved = await createOrdinaryAnalysisResultFixture(t, { storeFormat: 'legacy-v1' });
  const legacyDirectory = path.join(saved.root, 'legacy-package');
  const legacyReceipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory: legacyDirectory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  assert.equal(migratePhase1AStore({ directory: path.join(saved.sourceDirectory, 'analysis') }).status, 'migrated');
  const currentDirectory = path.join(saved.root, 'content-addressed-package');
  const currentReceipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory: currentDirectory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  assert.deepEqual(currentReceipt, legacyReceipt);
  for (const row of legacyReceipt.files) {
    assert.deepEqual(fs.readFileSync(path.join(currentDirectory, row.relative_path)),
      fs.readFileSync(path.join(legacyDirectory, row.relative_path)));
  }
});

test('public operations are server-only and invalid receipts fail before filesystem access', async t => {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const invalid = { receipt_id: 'invalid' };
  assert.throws(() => validateOrdinaryAnalysisResultReceipt({ job: saved.job, receipt: invalid,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }), /RESULT_PACKAGE_RECEIPT_INVALID/);
  await assert.rejects(reopenOrdinaryAnalysisResultPackage({ job: saved.job,
    directory: path.join(saved.root, 'does-not-exist'), receipt: invalid,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }), /RESULT_PACKAGE_RECEIPT_INVALID/);
  global.window = {};
  try {
    assert.throws(() => validateOrdinaryAnalysisResultReceipt({}), /RESULT_PACKAGE_SERVER_ONLY/);
    await assert.rejects(prepareOrdinaryAnalysisResultPackage({}), /RESULT_PACKAGE_SERVER_ONLY/);
    await assert.rejects(reopenOrdinaryAnalysisResultPackage({}), /RESULT_PACKAGE_SERVER_ONLY/);
  } finally {
    delete global.window;
  }
});

test('reopen uses immutable input copies across saved-reader awaits', async t => {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const outputDirectory = path.join(saved.root, 'package');
  const receipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  const mutableJob = structuredClone(saved.job);
  const mutableReceipt = structuredClone(receipt);
  const mutableExtraction = structuredClone(DISCLOSURE_PROCESS_PROFILE);
  const mutableAudit = structuredClone(PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE);
  const pending = reopenOrdinaryAnalysisResultPackage({ job: mutableJob, directory: outputDirectory,
    receipt: mutableReceipt, extractionProfile: mutableExtraction, sourceAuditProfile: mutableAudit });
  mutableJob.outcome.analysis_run_id = `analysis-run:${'f'.repeat(64)}`;
  mutableReceipt.files[0].sha256 = 'f'.repeat(64);
  mutableExtraction.version = 'changed';
  mutableAudit.version = 'changed';
  const reopened = await pending;
  assert.equal(reopened.analysis_run_id, saved.job.outcome.analysis_run_id);
  assert.deepEqual(reopened.receipt, receipt);
});

test('receipt refuses wrong READY state, version, profile and content identity', async t => {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const outputDirectory = path.join(saved.root, 'package');
  const receipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  const paused = { ...saved.job, status: 'PAUSED', outcome: {
    code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE', completed_source_units: 1,
    total_source_units: saved.job.outcome.total_source_units } };
  await assert.rejects(reopenOrdinaryAnalysisResultPackage({ job: paused,
    directory: outputDirectory, receipt, extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }), /RESULT_PACKAGE_JOB_NOT_READY/);
  await assert.rejects(reopenOrdinaryAnalysisResultPackage({ job: { ...saved.job, version: 4 },
    directory: outputDirectory, receipt, extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }), /RESULT_PACKAGE_JOB_MISMATCH/);
  await assert.rejects(reopenOrdinaryAnalysisResultPackage({ job: saved.job,
    directory: outputDirectory, receipt, extractionProfile: { ...DISCLOSURE_PROCESS_PROFILE,
      version: 'wrong' }, sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }),
  /RESULT_PACKAGE_PROFILE_MISMATCH/);
  await assert.rejects(reopenOrdinaryAnalysisResultPackage({ job: saved.job,
    directory: outputDirectory, receipt: { ...receipt, job_version: 4 },
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }), /RESULT_PACKAGE_RECEIPT_INVALID/);
  const changed = reseal({ ...receipt, ready_outcome: { ...receipt.ready_outcome,
    analysis_snapshot_id: `analysis-snapshot:${'f'.repeat(64)}` } });
  await assert.rejects(reopenOrdinaryAnalysisResultPackage({ job: saved.job,
    directory: outputDirectory, receipt: changed, extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }), /RESULT_PACKAGE_JOB_MISMATCH/);
  const wrongCount = saved.job.outcome.total_source_units + 1;
  const countJob = { ...saved.job, outcome: { ...saved.job.outcome,
    completed_source_units: wrongCount, total_source_units: wrongCount } };
  const countOutput = path.join(saved.root, 'wrong-count-package');
  await assert.rejects(prepareOrdinaryAnalysisResultPackage({ job: countJob,
    sourceDirectory: saved.sourceDirectory, outputDirectory: countOutput,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }),
  /RESULT_PACKAGE_ANALYSIS_MISMATCH/);
  assert.equal(fs.existsSync(countOutput), false);
});

test('reopen refuses extra files, traversal, oversized claims, changed bytes and symlinks', async t => {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const outputDirectory = path.join(saved.root, 'package');
  const receipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  const open = changed => reopenOrdinaryAnalysisResultPackage({ job: saved.job,
    directory: outputDirectory, receipt: changed, extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  const traversed = structuredClone(receipt);
  traversed.files[0].relative_path = '../local-source-bundle.json';
  await assert.rejects(open(reseal(traversed)), /RESULT_PACKAGE_RECEIPT_INVALID/);
  const oversized = structuredClone(receipt);
    oversized.files[0].byte_length = 50 * 1024 * 1024 + 1;
  await assert.rejects(open(reseal(oversized)), /RESULT_PACKAGE_SIZE_EXCEEDED/);
  fs.writeFileSync(path.join(outputDirectory, 'extra.json'), '{}', { mode: 0o600 });
  await assert.rejects(open(receipt), /RESULT_PACKAGE_FILE_INVENTORY_INVALID/);
  fs.unlinkSync(path.join(outputDirectory, 'extra.json'));
  fs.mkdirSync(path.join(outputDirectory, 'empty-extra'), { mode: 0o700 });
  await assert.rejects(open(receipt), /RESULT_PACKAGE_FILE_INVENTORY_INVALID/);
  fs.rmdirSync(path.join(outputDirectory, 'empty-extra'));
  const target = path.join(outputDirectory, 'analysis/phase1a-analysis.json');
  fs.appendFileSync(target, '\n');
  await assert.rejects(open(receipt), /RESULT_PACKAGE_FILE_MISMATCH/);
  fs.unlinkSync(target);
  fs.symlinkSync(path.join(saved.sourceDirectory, 'analysis/phase1a-analysis.json'), target);
  await assert.rejects(open(receipt), /RESULT_PACKAGE_FILE_UNSAFE/);
});

test('outer receipt verification refuses to delete a replacement package directory', async t => {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const outputDirectory = path.join(saved.root, 'replacement-package');
  const movedDirectory = path.join(saved.root, 'moved-owned-package');
  const sourceModulePath = require.resolve('../lib/server/phase1c-preview-source-package');
  const resultModulePath = require.resolve('../lib/server/ordinary-analysis-result-package');
  const sourceModule = require(sourceModulePath);
  const original = sourceModule.prepareProcessSourcePackage;
  sourceModule.prepareProcessSourcePackage = async input => {
    const packed = await original(input);
    fs.renameSync(outputDirectory, movedDirectory);
    fs.mkdirSync(outputDirectory, { mode: 0o700 });
    fs.writeFileSync(path.join(outputDirectory, 'unrelated-user-file'), 'keep', { mode: 0o600 });
    return packed;
  };
  delete require.cache[resultModulePath];
  const isolated = require(resultModulePath);
  try {
    await assert.rejects(isolated.prepareOrdinaryAnalysisResultPackage({ job: saved.job,
      sourceDirectory: saved.sourceDirectory, outputDirectory,
      extractionProfile: DISCLOSURE_PROCESS_PROFILE,
      sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }),
    /RESULT_PACKAGE_OUTPUT_DIRECTORY_REPLACED/);
    assert.equal(fs.readFileSync(path.join(outputDirectory, 'unrelated-user-file'), 'utf8'), 'keep');
    assert.equal(fs.existsSync(path.join(movedDirectory, 'local-source-bundle.json')), true);
  } finally {
    sourceModule.prepareProcessSourcePackage = original;
    delete require.cache[resultModulePath];
  }
});
