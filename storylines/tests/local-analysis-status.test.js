const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { runLocalStorylineAnalysis, readLocalStorylineStatus } = require('../lib/storylines/local-analysis-runner');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { ORDERED_SECTION_EXTRACTION_PROFILE } = require('../lib/storylines/phase1a-analysis');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { PROCESS_EXTRACTION_PROFILE } = require('../lib/storylines/phase1c-process-profile');
const { SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST, SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION }
  = require('../lib/storylines/phase1c-candidate-source-audit-format');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');

const profile = { ...ORDERED_SECTION_EXTRACTION_PROFILE, profile_id: 'status-test',
  concepts: { 'test.fact': { required_value_fields: ['label'] } } };
const cli = path.join(__dirname, '..', 'scripts', 'run-local-storyline-analysis.js');

function inventory(directory) {
  const rows = [];
  const visit = relative => {
    const absolute = path.join(directory, relative);
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) throw new Error('INVENTORY_SYMLINK_REFUSED');
    rows.push({ relative, type: stat.isDirectory() ? 'directory' : 'file',
      sha256: stat.isFile() ? crypto.createHash('sha256').update(fs.readFileSync(absolute)).digest('hex') : null });
    if (stat.isDirectory()) fs.readdirSync(absolute).sort()
      .forEach(name => visit(path.join(relative, name)));
  };
  fs.readdirSync(directory).sort().forEach(name => visit(name));
  return rows;
}

async function setup(t) {
  const fixture = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(fixture);
  const bundle = createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId, packageDocument: [...fixture.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-status-')));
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
  assert.throws(() => readLocalStorylineStatus({ directory }), /PHASE1A_STORE_READ_(?:INVALID|UNSAFE)/);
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
    assert.throws(() => readLocalStorylineStatus({ directory }),
      /(?:LOCAL_RUN_STATUS_SCOPE_MISMATCH|PHASE1A_STORE_RECORD_IDENTITY_MISMATCH)/);
  }
  store.updateRun(result.analysis_run_id, 'partial', original);
  assert.equal(readLocalStorylineStatus({ directory }).runs[0].analysis_run_id, result.analysis_run_id);
});

test('process audit status matches execution and CLI without calls or saved-byte changes', async t => {
  const { directory, bundle } = await setup(t);
  const calls = createModelProvider({ provider: 'offline-test', model: 'audit-status', parameters: {
    output_contract_version: SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST }, complete: async request => {
    if (request.purpose !== 'candidate-source-audit') return (await provider().complete(request)).output;
    return { audit_batch_id: request.audit_batch_id, findings: request.candidates.map(candidate => ({
      candidate_id: candidate.candidate_id, source_findings: [],
      field_support: [{ json_pointer: '/label', origin: 'CANDIDATE_QUOTATION', citations: [{
        source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] }]
    })), audit_proposals: [] };
  } });
  const paused = await runLocalStorylineAnalysis({ directory, extractionProfile: PROCESS_EXTRACTION_PROFILE,
    provider: calls, maxModelCalls: bundle.source_units.length });
  assert.equal(paused.source_audit.status, 'partial');
  const firstStatus = readLocalStorylineStatus({ directory }).runs[0];
  assert.deepEqual(firstStatus.source_audit, paused.source_audit);
  assert.equal(firstStatus.status, 'partial');
  assert.equal(firstStatus.paused, true);
  const ready = await runLocalStorylineAnalysis({ directory, extractionProfile: PROCESS_EXTRACTION_PROFILE, provider: calls });
  const analysisDirectory = path.join(directory, 'analysis');
  const files = inventory(analysisDirectory);
  const count = calls.callCount;
  const status = readLocalStorylineStatus({ directory });
  assert.deepEqual(status.runs[0].source_audit, ready.source_audit);
  assert.equal(status.runs[0].saved_status, 'ready');
  assert.equal(status.runs[0].status, 'ready');
  assert.equal(status.runs[0].paused, false);
  const result = spawnSync(process.execPath, [cli, '--directory', directory, '--status'], {
    encoding: 'utf8', cwd: path.join(__dirname, '..'),
    env: { ...process.env, NODE_OPTIONS: '--require=./tests/helpers/ci-no-network-guard.cjs' }
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), status);
  assert.equal(calls.callCount, count);
  assert.deepEqual(inventory(analysisDirectory), files);
  const auditFile = path.join(analysisDirectory, 'candidate-source-audit.json');
  const retained = fs.readFileSync(auditFile);
  fs.unlinkSync(auditFile);
  assert.deepEqual(readLocalStorylineStatus({ directory }).runs[0].source_audit, { status: 'not_run' });
  assert.equal(fs.existsSync(auditFile), false);
  fs.writeFileSync(auditFile, retained);
  const state = JSON.parse(retained);
  Object.values(state.runs)[0].binding_digest = 'wrong-snapshot';
  fs.writeFileSync(auditFile, JSON.stringify(state));
  assert.throws(() => readLocalStorylineStatus({ directory }), /SOURCE_AUDIT_STORED_RUN_INVALID/);
  fs.writeFileSync(auditFile, '{invalid');
  assert.throws(() => readLocalStorylineStatus({ directory }), /CANDIDATE_SOURCE_AUDIT_STORE_INVALID/);
  assert.equal(fs.readFileSync(auditFile, 'utf8'), '{invalid');
  fs.unlinkSync(auditFile);
  const target = path.join(directory, 'retained-audit.json');
  fs.writeFileSync(target, retained);
  fs.symlinkSync(target, auditFile);
  assert.throws(() => readLocalStorylineStatus({ directory }), /AUDIT_STORE_PATH_UNSAFE/);
  assert.ok(fs.lstatSync(auditFile).isSymbolicLink());
  assert.deepEqual(fs.readFileSync(target), retained);
  assert.equal(calls.callCount, count);
});

test('a zero-candidate process audit remains ready on read-only reopen without an audit call', async t => {
  const { directory, bundle } = await setup(t);
  const calls = createModelProvider({ provider: 'offline-test', model: 'no-candidates', complete: async request => {
    assert.equal(request.purpose, 'source-unit-extraction');
    return { candidates: [], unresolved_references: [], proposed_coverage: { state: 'PARTIAL', concept_ids: [] } };
  } });
  const result = await runLocalStorylineAnalysis({ directory, extractionProfile: PROCESS_EXTRACTION_PROFILE, provider: calls });
  assert.equal(result.status, 'ready');
  assert.equal(result.source_audit.total_batches, 0);
  assert.equal(result.source_audit.completed_batches, 0);
  assert.equal(calls.callCount, bundle.source_units.length);
  const auditFile = path.join(directory, 'analysis/candidate-source-audit.json');
  const bytes = fs.readFileSync(auditFile);
  const state = JSON.parse(bytes);
  assert.equal(Object.values(state.audits)[0].coverage.state, 'NO_CANDIDATES');
  assert.equal(readLocalStorylineStatus({ directory }).runs[0].source_audit.status, 'ready');
  const reopened = await runLocalStorylineAnalysis({ directory, extractionProfile: PROCESS_EXTRACTION_PROFILE, provider: calls });
  assert.equal(reopened.source_audit.candidate_source_audit_id, result.source_audit.candidate_source_audit_id);
  assert.equal(calls.callCount, bundle.source_units.length);
  assert.deepEqual(fs.readFileSync(auditFile), bytes);
});

test('status reports a persisted incomplete audit claim without another provider call', async t => {
  const { directory, bundle } = await setup(t);
  let release;
  let entered;
  const held = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { entered = resolve; });
  const calls = createModelProvider({ provider: 'offline-test', model: 'claimed-audit', parameters: {
    output_contract_version: SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST }, complete: async request => {
    if (request.purpose !== 'candidate-source-audit') return (await provider().complete(request)).output;
    entered();
    await held;
    return { audit_batch_id: request.audit_batch_id, findings: [], audit_proposals: [] };
  } });
  await runLocalStorylineAnalysis({ directory, extractionProfile: PROCESS_EXTRACTION_PROFILE,
    provider: calls, maxModelCalls: bundle.source_units.length });
  const running = runLocalStorylineAnalysis({ directory, extractionProfile: PROCESS_EXTRACTION_PROFILE, provider: calls });
  await started;
  try {
    const before = calls.callCount;
    const status = readLocalStorylineStatus({ directory });
    assert.equal(status.writer_lock_present, true);
    assert.equal(status.runs[0].source_audit.pause_reason, 'BATCH_OWNERSHIP_UNRESOLVED');
    assert.equal(status.runs[0].paused, true);
    assert.equal(calls.callCount, before);
  } finally { release(); }
  const result = await running;
  assert.equal(result.status, 'ready');
  assert.equal(result.paused, false);
  assert.equal(readLocalStorylineStatus({ directory }).runs[0].source_audit.pause_reason, null);
});
