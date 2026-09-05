const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runLocalStorylineAnalysis } = require('../lib/storylines/local-analysis-runner');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { ORDERED_SECTION_EXTRACTION_PROFILE, createFilePhase1AStore } = require('../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');
const { argumentsFrom, main } = require('../scripts/run-local-storyline-analysis');

const profile = { ...ORDERED_SECTION_EXTRACTION_PROFILE, profile_id: 'local-runner-test',
  concepts: { 'test.fact': { required_value_fields: ['label'] } } };

async function setup(t) {
  const fixture = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(fixture);
  const bundle = createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId, packageDocument: [...fixture.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-local-runner-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle });
  return { directory, bundle };
}

function provider(before = async () => {}) {
  return createModelProvider({ provider: 'offline-test', model: 'fixture', complete: async request => {
    await before(request);
    return { candidates: [{ concept_id: 'test.fact', value: { label: request.source_unit.text },
      quotation: request.source_unit.text, field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } } }],
    unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: ['test.fact'] } };
  } });
}

test('local run reads the full saved section and resumes after a bounded pause without repeating completed calls', async t => {
  const { directory, bundle } = await setup(t);
  const firstProvider = provider();
  const first = await runLocalStorylineAnalysis({ directory, extractionProfile: profile,
    provider: firstProvider, maxModelCalls: 1 });
  assert.equal(first.paused, true);
  assert.equal(first.completed_source_units, 1);
  assert.equal(first.provider_requests_started, 1);
  assert.equal(first.live_calls, null);
  assert.equal(first.replayed_calls, null);
  assert.equal(fs.existsSync(path.join(directory, 'local-analysis.lock')), false);
  const secondProvider = provider();
  const completed = await runLocalStorylineAnalysis({ directory, extractionProfile: profile, provider: secondProvider });
  assert.equal(completed.status, 'ready');
  assert.equal(completed.analysis_run_id, first.analysis_run_id);
  assert.equal(completed.source_bundle_id, bundle.bundle_id);
  assert.equal(completed.completed_source_units, bundle.source_units.length);
  assert.equal(secondProvider.callCount, bundle.source_units.length - 1);
  const finalProvider = provider();
  const reopened = await runLocalStorylineAnalysis({ directory, extractionProfile: profile, provider: finalProvider });
  assert.equal(reopened.analysis_snapshot_id, completed.analysis_snapshot_id);
  assert.equal(finalProvider.callCount, 0);
});

test('local run excludes a second writer while the first model call is active', async t => {
  const { directory } = await setup(t);
  let release;
  let began;
  const active = new Promise(resolve => { began = resolve; });
  const hold = new Promise(resolve => { release = resolve; });
  const first = runLocalStorylineAnalysis({ directory, extractionProfile: profile, maxModelCalls: 1,
    provider: provider(async () => { began(); await hold; }) });
  await active;
  await assert.rejects(runLocalStorylineAnalysis({ directory, extractionProfile: profile, provider: provider() }), /LOCAL_RUN_LOCK_EXISTS/);
  release();
  await first;
  assert.equal(fs.existsSync(path.join(directory, 'local-analysis.lock')), false);
});

test('progress display errors cannot discard a completed model response', async t => {
  const { directory, bundle } = await setup(t);
  const calls = provider();
  const result = await runLocalStorylineAnalysis({ directory, extractionProfile: profile, provider: calls,
    onProgress: () => { throw new Error('display failed'); } });
  assert.equal(result.status, 'ready');
  assert.equal(calls.callCount, bundle.source_units.length);
  const reopened = await runLocalStorylineAnalysis({ directory, extractionProfile: profile, provider: provider(),
    onProgress: async () => { throw new Error('async display failed'); } });
  assert.equal(reopened.analysis_snapshot_id, result.analysis_snapshot_id);
});

test('an interrupted running process is not silently retried', async t => {
  const { directory } = await setup(t);
  const paused = await runLocalStorylineAnalysis({ directory, extractionProfile: profile, provider: provider(), maxModelCalls: 1 });
  const store = createFilePhase1AStore({ directory: path.join(directory, 'analysis') });
  store.updateRun(paused.analysis_run_id, 'partial', { status: 'running' });
  const calls = provider();
  await assert.rejects(runLocalStorylineAnalysis({ directory, extractionProfile: profile, provider: calls }), /REQUIRES_RECOVERY/);
  assert.equal(calls.callCount, 0);
  assert.equal(fs.existsSync(path.join(directory, 'local-analysis.lock')), false);
});

test('local command refuses unknown arguments and source preparation cannot overwrite a directory', async t => {
  assert.deepEqual(argumentsFrom(['--directory', '/tmp/example', '--max-model-calls', '2']),
    { directory: '/tmp/example', 'max-model-calls': '2' });
  assert.throws(() => argumentsFrom(['--directory']), /Missing value/);
  assert.throws(() => argumentsFrom(['--unsafe']), /Unknown option/);
  const { directory, bundle } = await setup(t);
  await assert.rejects(main(['--directory', directory, '--prepare-metsera']), /existing source is never replaced/);
  const { loadLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
  assert.equal(loadLocalSourceBundle({ directory }).bundle.bundle_id, bundle.bundle_id);
});

test('async progress rejection is contained and a signalled model abort is a managed pause', async t => {
  const { directory } = await setup(t);
  const signal = new AbortController();
  const aborting = provider(async () => { signal.abort(); throw new Error('CODEX_CLI_ABORTED'); });
  const result = await runLocalStorylineAnalysis({ directory, extractionProfile: profile, provider: aborting,
    signal: signal.signal, onProgress: async () => { throw new Error('async display failure'); } });
  assert.equal(result.paused, true);
  assert.equal(result.status, 'partial');
  await new Promise(resolve => setImmediate(resolve));
});

test('corrupt lock metadata cannot replace the analysis result or authorise deleting the lock', async t => {
  const { directory } = await setup(t);
  const result = await runLocalStorylineAnalysis({ directory, extractionProfile: profile, provider: provider(),
    onProgress: () => fs.writeFileSync(path.join(directory, 'local-analysis.lock'), 'corrupt') });
  assert.equal(result.status, 'ready');
  assert.equal(fs.readFileSync(path.join(directory, 'local-analysis.lock'), 'utf8'), 'corrupt');
});
