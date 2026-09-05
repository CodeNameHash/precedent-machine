const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { runLocalStorylineAnalysis, readLocalStorylineStatus } = require('../lib/storylines/local-analysis-runner');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { ORDERED_SECTION_EXTRACTION_PROFILE } = require('../lib/storylines/phase1a-analysis');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');

const profile = { ...ORDERED_SECTION_EXTRACTION_PROFILE, profile_id: 'status-test',
  concepts: { 'test.fact': { required_value_fields: ['label'] } } };
const cli = path.join(__dirname, '..', 'scripts', 'run-local-storyline-analysis.js');

async function setup(t) {
  const fixture = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(fixture);
  const bundle = createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId, packageDocument: [...fixture.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-status-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle });
  return { directory, bundle };
}

function provider() {
  return createModelProvider({ provider: 'offline-test', model: 'fixture', complete: async request => ({
    candidates: [{ concept_id: 'test.fact', value: { label: request.source_unit.text },
      quotation: request.source_unit.text,
      field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } } }],
    unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: ['test.fact'] }
  }) });
}

test('prepared bundle status is read-only and has no runs', async t => {
  const { directory, bundle } = await setup(t);
  const before = fs.readdirSync(directory).sort();
  const status = readLocalStorylineStatus({ directory });
  assert.equal(status.source_bundle_id, bundle.bundle_id);
  assert.equal(status.total_source_units, bundle.source_units.length);
  assert.equal(status.writer_lock_present, false);
  assert.deepEqual(status.runs, []);
  assert.deepEqual(fs.readdirSync(directory).sort(), before);
  assert.equal(fs.existsSync(path.join(directory, 'analysis')), false);
  assert.equal(fs.existsSync(path.join(directory, 'cli-responses')), false);
});

test('partial run status is read-only and preserves provider calls and bytes', async t => {
  const { directory, bundle } = await setup(t);
  const calls = provider();
  const run = await runLocalStorylineAnalysis({ directory, extractionProfile: profile,
    provider: calls, maxModelCalls: 1 });
  const file = path.join(directory, 'analysis', 'phase1a-analysis.json');
  const before = fs.readFileSync(file);
  const callCount = calls.callCount;
  const status = readLocalStorylineStatus({ directory });
  assert.equal(status.runs.length, 1);
  assert.equal(status.runs[0].analysis_run_id, run.analysis_run_id);
  assert.equal(status.runs[0].saved_status, 'partial');
  assert.equal(status.runs[0].processed_source_units, 1);
  assert.equal(status.runs[0].total_source_units, bundle.source_units.length);
  assert.equal(status.runs[0].paused, true);
  assert.equal(calls.callCount, callCount);
  assert.deepEqual(fs.readFileSync(file), before);
});

test('CLI status matches the read-only status and read-only store rejects mutation', async t => {
  const { directory } = await setup(t);
  await runLocalStorylineAnalysis({ directory, extractionProfile: profile, provider: provider(), maxModelCalls: 1 });
  const analysisDirectory = path.join(directory, 'analysis');
  const file = path.join(analysisDirectory, 'phase1a-analysis.json');
  const before = fs.readFileSync(file);
  const filesBefore = fs.readdirSync(directory).sort();
  const expected = readLocalStorylineStatus({ directory });
  const result = spawnSync(process.execPath, [cli, '--directory', directory, '--status'], {
    encoding: 'utf8', cwd: path.join(__dirname, '..'),
    env: { ...process.env, NODE_OPTIONS: '--require=./tests/helpers/ci-no-network-guard.cjs' }
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), expected);
  assert.deepEqual(fs.readdirSync(directory).sort(), filesBefore);
  assert.deepEqual(fs.readFileSync(file), before);
  const store = createFilePhase1AStore({ directory: analysisDirectory, readOnly: true });
  assert.throws(() => store.updateRun(expected.runs[0].analysis_run_id, 'partial', {
    status: 'running'
  }), /PHASE1A_STORE_READ_ONLY/);
  assert.deepEqual(fs.readFileSync(file), before);
});

test('status conflicts and corrupt or symlink analysis files fail closed', async t => {
  const { directory } = await setup(t);
  const before = fs.readdirSync(directory).sort();
  for (const args of [['--profile', 'x'], ['--binary', 'x'], ['--max-model-calls', '1'], ['--prepare-metsera']]) {
    const result = spawnSync(process.execPath, [cli, '--directory', directory, '--status', ...args], { encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /cannot be combined/);
    assert.deepEqual(fs.readdirSync(directory).sort(), before);
  }
  const analysisDirectory = path.join(directory, 'analysis');
  fs.mkdirSync(analysisDirectory);
  const file = path.join(analysisDirectory, 'phase1a-analysis.json');
  fs.writeFileSync(file, '{bad');
  assert.throws(() => readLocalStorylineStatus({ directory }), /PHASE1A_STORE_READ_INVALID/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{bad');
  fs.unlinkSync(file);
  fs.symlinkSync(path.join(directory, 'missing-status-target'), file);
  assert.throws(() => readLocalStorylineStatus({ directory }), /PHASE1A_STORE_READ_UNSAFE/);
  assert.ok(fs.lstatSync(file).isSymbolicLink());
});

test('status refuses a changed saved bundle, section or run identity', async t => {
  const { directory } = await setup(t);
  const result = await runLocalStorylineAnalysis({ directory, extractionProfile: profile,
    provider: provider(), maxModelCalls: 1 });
  const store = createFilePhase1AStore({ directory: path.join(directory, 'analysis') });
  const original = store.getRun(result.analysis_run_id);
  const changedManifest = structuredClone(original.section_manifest);
  changedManifest.units.reverse();
  for (const patch of [
    { source_bundle_id: 'another-bundle' },
    { section_manifest: changedManifest },
    { analysis_run_id: 'another-run' }
  ]) {
    store.updateRun(result.analysis_run_id, 'partial', { ...original, ...patch });
    assert.throws(() => readLocalStorylineStatus({ directory }), /LOCAL_RUN_STATUS_SCOPE_MISMATCH/);
  }
  store.updateRun(result.analysis_run_id, 'partial', original);
  assert.equal(readLocalStorylineStatus({ directory }).runs[0].analysis_run_id, result.analysis_run_id);
});
