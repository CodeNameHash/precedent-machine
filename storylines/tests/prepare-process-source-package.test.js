const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { runLocalStorylineAnalysis } = require('../lib/storylines/local-analysis-runner');
const { PROCESS_EXTRACTION_PROFILE } = require('../lib/storylines/phase1c-process-profile');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { readSavedCandidateSourceAudit } = require('../lib/server/phase1c-saved-source-audit');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');
const { SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION, SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST }
  = require('../lib/storylines/phase1c-candidate-source-audit-format');
const { migratePhase1AStore } = require('../scripts/migrate-phase1a-store');

const root = path.resolve(__dirname, '..');
const script = path.join(root, 'scripts/prepare-process-source-package.js');
const networkGuard = path.join(root, 'tests/helpers/ci-no-network-guard.cjs');

for (const promptVersion of ['1.2.0', '1.3.0']) test(`selected ${promptVersion} source packages retain the exact prompt proof and refuse incomplete sets`, async t => {
  const { createOrdinaryAnalysisResultFixture } = require('./helpers/ordinary-analysis-result-fixture');
  const { prepareProcessSourcePackage } = require('../lib/server/phase1c-preview-source-package');
  const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE } = require('../lib/storylines/phase1c-candidate-source-audit');
  const saved = await createOrdinaryAnalysisResultFixture(t, {
    assessmentPartition: 'DEVELOPMENT', extractionPromptVersion: promptVersion, storeFormat: 'legacy-v1' });
  const store = createFilePhase1AStore({ directory: path.join(saved.sourceDirectory, 'analysis') });
  const original = store.getRun(saved.job.outcome.analysis_run_id);
  const snapshot = store.getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const options = { sourceDirectory: saved.sourceDirectory, analysisSnapshot: snapshot,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE };
  const outputDirectory = path.join(saved.root, 'prompt-package');
  await prepareProcessSourcePackage({ ...options, outputDirectory });
  const copied = createFilePhase1AStore({ directory: path.join(outputDirectory, 'analysis'), readOnly: true })
    .getRun(original.analysis_run_id);
  const fields = ['extraction_prompt_version', 'extraction_prompt_binding', 'extraction_prompt_start_input'];
  for (const field of fields) assert.deepEqual(copied[field], original[field]);
  const file = path.join(saved.sourceDirectory, 'analysis/phase1a-analysis.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const field of fields) {
    const changed = structuredClone(state);
    delete changed.runs[original.analysis_run_id][field];
    fs.writeFileSync(file, JSON.stringify(changed));
    const invalidOutput = path.join(saved.root, `missing-${field}`);
    await assert.rejects(prepareProcessSourcePackage({ ...options, outputDirectory: invalidOutput }),
      /PROCESS_SOURCE_PACKAGE_ANALYSIS_RUN_INVALID|READ_SCOPE_ANALYSIS_RUN_IDENTITY_INVALID/);
    assert.equal(fs.existsSync(invalidOutput), false);
  }
  for (const field of ['extraction_prompt_binding', 'extraction_prompt_start_input']) {
    const changed = structuredClone(state);
    changed.runs[original.analysis_run_id][field] = null;
    fs.writeFileSync(file, JSON.stringify(changed));
    const invalidOutput = path.join(saved.root, `malformed-${field}`);
    await assert.rejects(prepareProcessSourcePackage({ ...options, outputDirectory: invalidOutput }),
      /READ_SCOPE_ANALYSIS_RUN_IDENTITY_INVALID/);
    assert.equal(fs.existsSync(invalidOutput), false);
  }
  for (const [label, mutate] of [
    ['changed-version', run => { run.extraction_prompt_version = promptVersion === '1.2.0' ? '1.3.0' : '1.2.0'; }],
    ['changed-binding', run => { run.extraction_prompt_binding = 'analysis-extraction-prompt:changed'; }],
    ['changed-start-input', run => { run.extraction_prompt_start_input.idempotency_key = 'changed'; }],
    ['experimental-window', run => { run.prior_source_window = { version: '1.0.0', max_prior_units: 1, max_window_bytes: 1000 }; }],
    ['experimental-input-window', run => { run.extraction_prompt_start_input.prior_source_window = { version: '1.0.0', max_prior_units: 1, max_window_bytes: 1000 }; }]
  ]) {
    const changed = structuredClone(state); mutate(changed.runs[original.analysis_run_id]);
    fs.writeFileSync(file, JSON.stringify(changed));
    const invalidOutput = path.join(saved.root, label);
    await assert.rejects(prepareProcessSourcePackage({ ...options, outputDirectory: invalidOutput }),
      /PROCESS_SOURCE_PACKAGE_ANALYSIS_RUN_INVALID|READ_SCOPE_ANALYSIS_RUN_IDENTITY_INVALID/);
    assert.equal(fs.existsSync(invalidOutput), false);
  }
});

async function savedSource(t, { storeFormat } = {}) {
  const fixture = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(fixture);
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-package-cli-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle: createLocalSourceBundle({
    transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId,
    packageDocument: [...fixture.core.store.documents.values()][0],
    sourceUnits: section.source_units,
    orderedSection: section.ordered_section
  }) });
  if (storeFormat) createFilePhase1AStore({ directory: path.join(directory, 'analysis'), format: storeFormat });
  const provider = createModelProvider({
    provider: 'offline-test',
    model: 'saved-package-cli',
    parameters: {
      output_contract_version: SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST
    },
    complete: async request => request.purpose === 'candidate-source-audit'
      ? { audit_batch_id: request.audit_batch_id, findings: [], audit_proposals: [] }
      : {
        candidates: [{ concept_id: 'test.fact', value: { label: request.source_unit.text },
          quotation: request.source_unit.text,
          field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } } }],
        unresolved_references: [],
        proposed_coverage: { state: 'PARTIAL', concept_ids: [] }
      }
  });
  const extraction = await runLocalStorylineAnalysis({ directory,
    extractionProfile: PROCESS_EXTRACTION_PROFILE, provider, maxModelCalls: section.source_units.length });
  const snapshot = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true })
    .getSnapshot(extraction.analysis_snapshot_id);
  return { directory, snapshot, provider, sourceText: section.source_units[0].text };
}

function run(args, { transportGuard } = {}) {
  const required = [networkGuard, transportGuard].filter(Boolean).map(file => `--require=${file}`).join(' ');
  return spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, NODE_OPTIONS: required, TEST_SECRET_DO_NOT_PRINT: fixtureSecretMarker }
  });
}

function argsFor(source, snapshotId, output) {
  return ['--source-directory', source, '--analysis-snapshot-id', snapshotId,
    '--output-directory', output];
}

test('CLI creates one verified private package and prints safe metadata only', async t => {
  const saved = await savedSource(t);
  await runLocalStorylineAnalysis({ directory: saved.directory,
    extractionProfile: PROCESS_EXTRACTION_PROFILE, provider: saved.provider });
  const output = path.join(saved.directory, 'private-package');
  const transportGuard = path.join(saved.directory, 'no-child-process.cjs');
  fs.writeFileSync(transportGuard, "const cp=require('node:child_process');for(const name of ['exec','execFile','fork','spawn'])cp[name]=()=>{throw new Error('TRANSPORT_STARTED')};\n");
  const result = run(argsFor(saved.directory, saved.snapshot.analysis_snapshot_id, output), { transportGuard });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  const metadata = JSON.parse(result.stdout);
  assert.deepEqual(Object.keys(metadata).sort(), [
    'analysis_run_id', 'analysis_snapshot_id', 'candidate_source_audit_id', 'files', 'output_directory',
    'output_directory_mode', 'source_bundle_id'
  ]);
  assert.equal(metadata.analysis_snapshot_id, saved.snapshot.analysis_snapshot_id);
  assert.equal(metadata.output_directory, output);
  assert.equal(metadata.output_directory_mode, '0700');
  assert.deepEqual(metadata.files.map(file => file.relative_path), [
    'local-source-bundle.json', 'analysis/phase1a-analysis.json',
    'analysis/candidate-source-audit.json'
  ]);
  for (const file of metadata.files) {
    assert.match(file.sha256, /^[a-f0-9]{64}$/);
    assert.ok(file.byte_length > 0);
    assert.equal(file.mode, '0600');
  }
  assert.equal(result.stdout.includes(saved.sourceText), false);
  assert.equal(result.stdout.includes(fixtureSecretMarker), false);
  assert.equal(result.stdout.includes('model_runs'), false);
  assert.equal(result.stdout.includes('quotation'), false);
  assert.deepEqual(fs.readdirSync(output).sort(), ['analysis', 'local-source-bundle.json']);
});

test('a content-addressed source exports the unchanged thin legacy package', async t => {
  const saved = await savedSource(t, { storeFormat: 'legacy-v1' });
  await runLocalStorylineAnalysis({ directory: saved.directory,
    extractionProfile: PROCESS_EXTRACTION_PROFILE, provider: saved.provider });
  const analysisDirectory = path.join(saved.directory, 'analysis');
  assert.equal(migratePhase1AStore({ directory: analysisDirectory }).status, 'migrated');
  const output = path.join(saved.directory, 'content-addressed-private-package');
  const result = run(argsFor(saved.directory, saved.snapshot.analysis_snapshot_id, output));
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readdirSync(path.join(output, 'analysis')).sort(),
    ['candidate-source-audit.json', 'phase1a-analysis.json']);
  const exported = JSON.parse(fs.readFileSync(path.join(output, 'analysis/phase1a-analysis.json')));
  assert.equal(exported.schema, 'storylines-phase1a-store/1.0.0');
  assert.deepEqual(exported.model_runs, {});
  assert.deepEqual(exported.model_run_order, []);
});

const fixtureSecretMarker = 'SHOULD_NOT_APPEAR_IN_OUTPUT';

test('CLI refuses incomplete audits, unknown snapshots and reused outputs', async t => {
  const saved = await savedSource(t);
  assert.equal(readSavedCandidateSourceAudit({ snapshot: saved.snapshot,
    directory: saved.directory }).status, 'partial');
  const partialOutput = path.join(saved.directory, 'partial-output');
  let result = run(argsFor(saved.directory, saved.snapshot.analysis_snapshot_id, partialOutput));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /^PROCESS_SOURCE_PACKAGE_AUDIT_NOT_READY\n$/);
  assert.equal(fs.existsSync(partialOutput), false);

  result = run(argsFor(saved.directory, `analysis-snapshot:${'0'.repeat(64)}`,
    path.join(saved.directory, 'unknown-output')));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /^PROCESS_SOURCE_PACKAGE_SNAPSHOT_NOT_FOUND\n$/);

  await runLocalStorylineAnalysis({ directory: saved.directory,
    extractionProfile: PROCESS_EXTRACTION_PROFILE, provider: saved.provider });
  const output = path.join(saved.directory, 'private-package');
  assert.equal(run(argsFor(saved.directory, saved.snapshot.analysis_snapshot_id, output)).status, 0);
  result = run(argsFor(saved.directory, saved.snapshot.analysis_snapshot_id, output));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /^PROCESS_SOURCE_PACKAGE_OUTPUT_EXISTS\n$/);
});

test('CLI requires explicit absolute paths and never starts a transport', async t => {
  const saved = await savedSource(t);
  const cases = [
    [],
    argsFor('relative-source', saved.snapshot.analysis_snapshot_id, path.join(saved.directory, 'output')),
    argsFor(saved.directory, saved.snapshot.analysis_snapshot_id, 'relative-output')
  ];
  for (const args of cases) {
    const result = run(args);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /^PROCESS_SOURCE_PACKAGE_(ARGUMENT_REQUIRED|SOURCE_PATH_INVALID|OUTPUT_PATH_INVALID)\n$/);
    assert.equal(result.stdout, '');
  }
});
