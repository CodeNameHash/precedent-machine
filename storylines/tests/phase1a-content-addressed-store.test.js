'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { createContentAddressedPhase1AStore }
  = require('../lib/storylines/phase1a-content-addressed-store');
const { migratePhase1AStore } = require('../scripts/migrate-phase1a-store');

function temporaryDirectory(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'phase1a-ca-store-')));
  const directory = path.join(root, 'analysis');
  fs.mkdirSync(directory, { mode: 0o700 });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return directory;
}

test('independent migration fixtures have separate outer writer lock paths', t => {
  const first = temporaryDirectory(t);
  const second = temporaryDirectory(t);
  assert.notEqual(path.join(path.dirname(first), 'local-analysis.lock'),
    path.join(path.dirname(second), 'local-analysis.lock'));
});

test('a fresh content-addressed store preserves the existing public methods across a cold reopen', t => {
  const directory = temporaryDirectory(t);
  const store = createFilePhase1AStore({ directory });
  const run = { analysis_run_id: 'run-1', idempotency_key: 'key-1', status: 'queued',
    ordered: ['first', 'second'] };
  const snapshot = { analysis_snapshot_id: 'snapshot-1', analysis_run_id: 'run-1',
    candidates: [{ candidate_id: 'candidate-1', value: { label: 'exact' } }] };
  store.putRun(run);
  store.putSnapshot(snapshot);

  const catalogue = JSON.parse(fs.readFileSync(path.join(directory, 'phase1a-analysis.json'), 'utf8'));
  assert.equal(catalogue.schema, 'storylines-phase1a-content-addressed-store/2.0.0');
  assert.equal(catalogue.generation, 2);
  assert.equal(Object.hasOwn(catalogue, 'runs'), false);
  assert.deepEqual(createFilePhase1AStore({ directory, readOnly: true }).getRun('run-1'), run);
  assert.deepEqual(createFilePhase1AStore({ directory, readOnly: true }).getSnapshot('snapshot-1'), snapshot);
});

test('offline migration preserves the exact legacy file and every reconstructed object', t => {
  const directory = temporaryDirectory(t);
  const legacy = createFilePhase1AStore({ directory, format: 'legacy-v1' });
  const run = { analysis_run_id: 'run-1', idempotency_key: 'migration', status: 'ready',
    analysis_snapshot_id: 'snapshot-1' };
  const model = { model_run_id: 'model-1', analysis_run_id: 'run-1', status: 'COMPLETED',
    request: { same: 'bytes' }, response: { output: ['a', 'b'] } };
  const snapshot = { analysis_snapshot_id: 'snapshot-1', analysis_run_id: 'run-1', status: 'ready',
    documents: [{ document_id: 'document-1', text: 'unchanged' }], candidates: [] };
  legacy.putRun(run);
  legacy.putModelRun(model);
  legacy.putSnapshot(snapshot);
  const legacyBytes = fs.readFileSync(path.join(directory, 'phase1a-analysis.json'));

  const result = migratePhase1AStore({ directory });
  assert.equal(result.status, 'migrated');
  assert.deepEqual(fs.readFileSync(path.join(directory, 'phase1a-analysis.legacy-v1.json')), legacyBytes);
  const reopened = createFilePhase1AStore({ directory, readOnly: true });
  assert.deepEqual(reopened.getRun('run-1'), run);
  assert.deepEqual(reopened.listModelRuns('run-1'), [model]);
  assert.deepEqual(reopened.getSnapshot('snapshot-1'), snapshot);
  assert.equal(migratePhase1AStore({ directory }).status, 'already-migrated');
});

test('large legacy allowance is explicit, bounded and confined to migration', t => {
  const directory = temporaryDirectory(t);
  const legacy = createFilePhase1AStore({ directory, format: 'legacy-v1' });
  legacy.putRun({ analysis_run_id: 'run-bound', idempotency_key: 'bound', status: 'queued' });
  const source = path.join(directory, 'phase1a-analysis.json');
  const bytes = fs.readFileSync(source);
  assert.throws(() => migratePhase1AStore({ directory, maxLegacyBytes: bytes.length - 1 }),
    /PHASE1A_MIGRATION_SOURCE_UNSAFE/);
  assert.deepEqual(fs.readFileSync(source), bytes);
  assert.equal(fs.existsSync(path.join(directory, 'phase1a-objects')), false);
  for (const maxLegacyBytes of [0, 1.5, (512 * 1024 * 1024) + 1, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => migratePhase1AStore({ directory, maxLegacyBytes }),
      /PHASE1A_MIGRATION_MAX_LEGACY_BYTES_INVALID/);
  }
  assert.equal(migratePhase1AStore({ directory, maxLegacyBytes: bytes.length }).status, 'migrated');
  assert.deepEqual(fs.readFileSync(path.join(directory, 'phase1a-analysis.legacy-v1.json')), bytes);
  assert.equal(createFilePhase1AStore({ directory, readOnly: true }).getRun('run-bound').status, 'queued');
});

test('migration verifies interleaved multi-run records, global model order and cold snapshots', t => {
  const directory = temporaryDirectory(t);
  const runs = {
    'run-1': { analysis_run_id: 'run-1', idempotency_key: 'key-1', status: 'ready' },
    'run-2': { analysis_run_id: 'run-2', idempotency_key: 'key-2', status: 'partial' }
  };
  const models = {
    'model-1': { model_run_id: 'model-1', analysis_run_id: 'run-1', status: 'COMPLETED' },
    'model-2': { model_run_id: 'model-2', analysis_run_id: 'run-2', status: 'COMPLETED' },
    'model-3': { model_run_id: 'model-3', analysis_run_id: 'run-1', status: 'FAILED' }
  };
  const snapshots = {
    'snapshot-1': { analysis_snapshot_id: 'snapshot-1', analysis_run_id: 'run-1', values: ['one'] },
    'snapshot-2': { analysis_snapshot_id: 'snapshot-2', analysis_run_id: 'run-2', values: ['two'] }
  };
  const order = ['model-1', 'model-2', 'model-3'];
  const state = { schema: 'storylines-phase1a-store/1.0.0', runs,
    snapshots, model_runs: models, model_run_order: order };
  const bytes = Buffer.from(`${JSON.stringify(state)}\n`);
  fs.writeFileSync(path.join(directory, 'phase1a-analysis.json'), bytes, { mode: 0o600 });
  assert.equal(migratePhase1AStore({ directory }).status, 'migrated');
  assert.deepEqual(fs.readFileSync(path.join(directory, 'phase1a-analysis.legacy-v1.json')), bytes);
  const cold = createFilePhase1AStore({ directory, readOnly: true });
  assert.deepEqual(cold.listRuns(), Object.values(runs));
  assert.deepEqual(cold.listModelRuns('run-1'), [models['model-1'], models['model-3']]);
  assert.deepEqual(cold.listModelRuns('run-2'), [models['model-2']]);
  assert.deepEqual(cold.getSnapshot('snapshot-1'), snapshots['snapshot-1']);
  assert.deepEqual(cold.getSnapshot('snapshot-2'), snapshots['snapshot-2']);
  const catalogue = JSON.parse(fs.readFileSync(path.join(directory, 'phase1a-analysis.json')));
  const storedOrder = catalogue.manifest.find(row => row.key === 'model_run_order').hashes;
  assert.deepEqual(storedOrder, order.map(id => crypto.createHash('sha256')
    .update(JSON.stringify(id)).digest('hex')));
});

test('migration rejects duplicate, unknown and unordered legacy model entries before writing', t => {
  const model1 = { model_run_id: 'model-1', analysis_run_id: 'run-1', status: 'COMPLETED' };
  const model2 = { model_run_id: 'model-2', analysis_run_id: 'run-1', status: 'COMPLETED' };
  for (const [label, modelRuns, modelRunOrder] of [
    ['duplicate', { 'model-1': model1 }, ['model-1', 'model-1']],
    ['unknown', { 'model-1': model1 }, ['model-1', 'model-unknown']],
    ['unordered', { 'model-1': model1, 'model-2': model2 }, ['model-1']]
  ]) {
    const root = temporaryDirectory(t);
    const directory = path.join(root, label);
    fs.mkdirSync(directory, { mode: 0o700 });
    const state = { schema: 'storylines-phase1a-store/1.0.0', runs: {}, snapshots: {},
      model_runs: modelRuns, model_run_order: modelRunOrder };
    const source = path.join(directory, 'phase1a-analysis.json');
    const bytes = Buffer.from(`${JSON.stringify(state)}\n`);
    fs.writeFileSync(source, bytes, { mode: 0o600 });
    assert.throws(() => migratePhase1AStore({ directory }), /PHASE1A_MIGRATION_LEGACY_INVALID/, label);
    assert.deepEqual(fs.readFileSync(source), bytes, label);
    assert.equal(fs.existsSync(path.join(directory, 'phase1a-analysis.legacy-v1.json')), false, label);
    assert.equal(fs.existsSync(path.join(directory, 'phase1a-objects')), false, label);
    assert.equal(fs.existsSync(path.join(root, 'local-analysis.lock')), false, label);
  }
});

test('migration refuses a changed source before backup or object installation', t => {
  const directory = temporaryDirectory(t);
  const legacy = createFilePhase1AStore({ directory, format: 'legacy-v1' });
  legacy.putRun({ analysis_run_id: 'run-before', idempotency_key: 'before', status: 'queued' });
  const source = path.join(directory, 'phase1a-analysis.json');
  assert.throws(() => migratePhase1AStore({ directory, faultInjector(stage) {
    if (stage !== 'after-source-read') return;
    const state = JSON.parse(fs.readFileSync(source, 'utf8'));
    state.runs['run-before'].status = 'ready';
    fs.writeFileSync(source, `${JSON.stringify(state)}\n`, { mode: 0o600 });
  } }), /PHASE1A_MIGRATION_SOURCE_CHANGED/);
  assert.equal(fs.existsSync(path.join(directory, 'phase1a-analysis.legacy-v1.json')), false);
  assert.equal(fs.existsSync(path.join(directory, 'phase1a-objects')), false);
  assert.equal(fs.existsSync(path.join(directory, '.phase1a-store.lock')), false);
  assert.equal(fs.existsSync(path.join(path.dirname(directory), 'local-analysis.lock')), false);
});

test('migration refuses to overwrite a source changed immediately before cutover', t => {
  const directory = temporaryDirectory(t);
  const legacy = createFilePhase1AStore({ directory, format: 'legacy-v1' });
  legacy.putRun({ analysis_run_id: 'run-cutover', idempotency_key: 'cutover', status: 'queued' });
  const source = path.join(directory, 'phase1a-analysis.json');
  const original = fs.readFileSync(source);
  let external;
  assert.throws(() => migratePhase1AStore({ directory, faultInjector(stage) {
    if (stage !== 'before-cutover') return;
    const state = JSON.parse(fs.readFileSync(source, 'utf8'));
    state.runs['run-cutover'].status = 'externally-changed';
    external = Buffer.from(`${JSON.stringify(state)}\n`);
    fs.writeFileSync(source, external, { mode: 0o600 });
  } }), /PHASE1A_MIGRATION_SOURCE_CHANGED/);
  assert.deepEqual(fs.readFileSync(source), external);
  assert.deepEqual(fs.readFileSync(path.join(directory, 'phase1a-analysis.legacy-v1.json')), original);
  assert.equal(createFilePhase1AStore({ directory, readOnly: true })
    .getRun('run-cutover').status, 'externally-changed');
  assert.equal(fs.existsSync(path.join(directory, '.phase1a-store.lock')), false);
  assert.equal(fs.existsSync(path.join(path.dirname(directory), 'local-analysis.lock')), false);
});

test('migration command accepts only the explicit bounded legacy-byte option', t => {
  const root = temporaryDirectory(t);
  const directory = path.join(root, 'analysis');
  fs.mkdirSync(directory, { mode: 0o700 });
  createFilePhase1AStore({ directory, format: 'legacy-v1' });
  const sourceBytes = fs.statSync(path.join(directory, 'phase1a-analysis.json')).size;
  const script = path.resolve(__dirname, '../scripts/migrate-phase1a-store.js');
  const accepted = spawnSync(process.execPath, [script, '--directory', directory,
    '--max-legacy-bytes', String(sourceBytes)], { encoding: 'utf8' });
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.equal(accepted.stdout, '{"status":"migrated"}\n');
  const invalid = spawnSync(process.execPath, [script, '--directory', directory,
    '--max-legacy-bytes', String((512 * 1024 * 1024) + 1)], { encoding: 'utf8' });
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stderr, 'PHASE1A_MIGRATION_MAX_LEGACY_BYTES_INVALID\n');
});

function objectFileCount(directory) {
  const root = path.join(directory, 'phase1a-objects');
  return fs.readdirSync(root).reduce((count, shard) => count
    + fs.readdirSync(path.join(root, shard)).length, 0);
}

test('stable fields and ordered collection items share immutable blobs without changing JSON order', t => {
  const directory = temporaryDirectory(t);
  const store = createFilePhase1AStore({ directory, format: 'content-addressed-v2' });
  const first = { analysis_snapshot_id: 'snapshot-1', analysis_run_id: 'run-1', status: 'partial',
    documents: [{ document_id: 'document-1', text: 'large stable text' }],
    candidates: [{ candidate_id: 'candidate-1', value: { label: 'first' } }] };
  store.putSnapshot(first);
  const firstCount = objectFileCount(directory);
  const second = { ...first, analysis_snapshot_id: 'snapshot-2',
    candidates: [...first.candidates, { candidate_id: 'candidate-2', value: { label: 'second' } }] };
  store.putSnapshot(second);
  assert.equal(objectFileCount(directory) - firstCount, 3);
  assert.equal(JSON.stringify(store.getSnapshot('snapshot-2')), JSON.stringify(second));
});

test('a crash before catalogue replacement exposes no partial mutation', t => {
  const directory = temporaryDirectory(t);
  createFilePhase1AStore({ directory, format: 'content-addressed-v2' });
  const before = fs.readFileSync(path.join(directory, 'phase1a-analysis.json'));
  const crashing = createContentAddressedPhase1AStore({ directory,
    faultInjector(stage) { if (stage === 'before-catalogue-rename') throw new Error('SIMULATED_CRASH'); } });
  assert.throws(() => crashing.putSnapshot({ analysis_snapshot_id: 'snapshot-crash',
    analysis_run_id: 'run-1', candidates: [] }), /SIMULATED_CRASH/);
  assert.deepEqual(fs.readFileSync(path.join(directory, 'phase1a-analysis.json')), before);
  assert.equal(createFilePhase1AStore({ directory, readOnly: true })
    .getSnapshot('snapshot-crash'), null);
});

test('store and outer writer locks refuse migration without changing source bytes', t => {
  for (const outer of [false, true]) {
    const root = temporaryDirectory(t);
    const directory = path.join(root, 'analysis');
    fs.mkdirSync(directory, { mode: 0o700 });
    createFilePhase1AStore({ directory, format: 'legacy-v1' });
    const lock = outer ? path.join(root, 'local-analysis.lock')
      : path.join(directory, '.phase1a-store.lock');
    fs.writeFileSync(lock, '{}', { mode: 0o600 });
    const before = fs.readFileSync(path.join(directory, 'phase1a-analysis.json'));
    assert.throws(() => migratePhase1AStore({ directory }), outer
      ? /PHASE1A_MIGRATION_OUTER_WRITER_ACTIVE/ : /PHASE1A_MIGRATION_STORE_LOCKED/);
    assert.deepEqual(fs.readFileSync(path.join(directory, 'phase1a-analysis.json')), before);
  }
});

test('changed blobs and unsafe object paths fail closed', t => {
  const directory = temporaryDirectory(t);
  const store = createFilePhase1AStore({ directory, format: 'content-addressed-v2' });
  store.putRun({ analysis_run_id: 'run-1', idempotency_key: 'key', status: 'queued' });
  const catalogue = JSON.parse(fs.readFileSync(path.join(directory, 'phase1a-analysis.json')));
  const runHash = catalogue.manifest.find(row => row.key === 'runs').entries[0].hash;
  const runFile = path.join(directory, 'phase1a-objects', runHash.slice(0, 2), `${runHash}.json`);
  fs.writeFileSync(runFile, '{}', { mode: 0o600 });
  assert.throws(() => createFilePhase1AStore({ directory, readOnly: true }).getRun('run-1'),
    /PHASE1A_STORE_OBJECT_HASH_MISMATCH/);
});

test('an interrupted migration leaves legacy live and can resume from unreachable blobs', t => {
  const directory = temporaryDirectory(t);
  const legacy = createFilePhase1AStore({ directory, format: 'legacy-v1' });
  legacy.putRun({ analysis_run_id: 'run-1', idempotency_key: 'key', status: 'queued' });
  assert.throws(() => migratePhase1AStore({ directory,
    faultInjector(stage) { if (stage === 'before-cutover') throw new Error('SIMULATED_CRASH'); } }),
  /SIMULATED_CRASH/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(directory, 'phase1a-analysis.json'))).schema,
    'storylines-phase1a-store/1.0.0');
  assert.deepEqual(createFilePhase1AStore({ directory, readOnly: true }).getRun('run-1'),
    { analysis_run_id: 'run-1', idempotency_key: 'key', status: 'queued' });
  assert.equal(migratePhase1AStore({ directory }).status, 'migrated');
  assert.equal(createFilePhase1AStore({ directory, readOnly: true }).getRun('run-1').status, 'queued');
});

test('each mutation honours the store lock and retries from the unchanged catalogue', t => {
  const directory = temporaryDirectory(t);
  const store = createFilePhase1AStore({ directory, format: 'content-addressed-v2' });
  const catalogue = path.join(directory, 'phase1a-analysis.json');
  const before = fs.readFileSync(catalogue);
  const lock = path.join(directory, '.phase1a-store.lock');
  fs.writeFileSync(lock, '{"lock_id":"other-process"}', { mode: 0o600 });
  const modulePath = path.resolve(__dirname, '../lib/storylines/phase1a-store');
  const child = spawnSync(process.execPath, ['-e', `
    const {createFilePhase1AStore}=require(${JSON.stringify(modulePath)});
    try { createFilePhase1AStore({directory:process.argv[1]}).putRun({
      analysis_run_id:'run-1',idempotency_key:'key',status:'queued'}); }
    catch(error) { process.stderr.write(error.message); process.exitCode=2; }
  `, directory], { encoding: 'utf8' });
  assert.equal(child.status, 2);
  assert.equal(child.stderr, 'PHASE1A_STORE_LOCK_EXISTS');
  assert.deepEqual(fs.readFileSync(catalogue), before);
  fs.unlinkSync(lock);
  store.putRun({ analysis_run_id: 'run-1', idempotency_key: 'key', status: 'queued' });
  assert.equal(createFilePhase1AStore({ directory, readOnly: true }).getRun('run-1').status, 'queued');
});

test('SIGKILL during a catalogue mutation releases ownership for a clean writer restart', t => {
  const directory = temporaryDirectory(t);
  createFilePhase1AStore({ directory, format: 'content-addressed-v2' });
  const modulePath = path.resolve(__dirname, '../lib/storylines/phase1a-content-addressed-store');
  const child = spawnSync(process.execPath, ['-e', `
    const {createContentAddressedPhase1AStore}=require(${JSON.stringify(modulePath)});
    const store=createContentAddressedPhase1AStore({directory:process.argv[1],
      faultInjector(stage){if(stage==='before-catalogue-rename')process.kill(process.pid,'SIGKILL');}});
    store.putRun({analysis_run_id:'crashed-run',idempotency_key:'crashed',status:'queued'});
  `, directory], { encoding: 'utf8' });
  assert.equal(child.signal, 'SIGKILL', child.stderr);
  assert.equal(fs.existsSync(path.join(directory, '.phase1a-store.lock')), false);
  const reopened = createFilePhase1AStore({ directory, readOnly: false });
  reopened.putRun({ analysis_run_id: 'replacement-run', idempotency_key: 'replacement', status: 'queued' });
  assert.equal(reopened.getRun('replacement-run').status, 'queued');
});

test('non-private and symlinked blobs are never followed', t => {
  const directory = temporaryDirectory(t);
  const store = createFilePhase1AStore({ directory, format: 'content-addressed-v2' });
  store.putRun({ analysis_run_id: 'run-1', idempotency_key: 'key', status: 'queued' });
  const catalogue = JSON.parse(fs.readFileSync(path.join(directory, 'phase1a-analysis.json')));
  const runHash = catalogue.manifest.find(row => row.key === 'runs').entries[0].hash;
  const runFile = path.join(directory, 'phase1a-objects', runHash.slice(0, 2), `${runHash}.json`);
  fs.chmodSync(runFile, 0o644);
  assert.throws(() => createFilePhase1AStore({ directory, readOnly: true }).getRun('run-1'),
    /PHASE1A_STORE_OBJECT_UNSAFE/);
  fs.chmodSync(runFile, 0o600);
  const copy = path.join(directory, 'outside.json');
  fs.copyFileSync(runFile, copy);
  fs.chmodSync(copy, 0o600);
  fs.unlinkSync(runFile);
  fs.symlinkSync(copy, runFile);
  assert.throws(() => createFilePhase1AStore({ directory, readOnly: true }).getRun('run-1'),
    /PHASE1A_STORE_OBJECT_UNSAFE/);
});

test('one requested snapshot does not rehydrate unrelated historical snapshots', t => {
  const directory = temporaryDirectory(t);
  const store = createFilePhase1AStore({ directory, format: 'content-addressed-v2' });
  const first = { analysis_snapshot_id: 'snapshot-1', analysis_run_id: 'run-1', values: ['safe'] };
  store.putSnapshot(first);
  store.putSnapshot({ analysis_snapshot_id: 'snapshot-2', analysis_run_id: 'run-1', values: ['changed'] });
  const catalogue = JSON.parse(fs.readFileSync(path.join(directory, 'phase1a-analysis.json')));
  const entry = catalogue.manifest.find(row => row.key === 'snapshots').entries[1];
  fs.writeFileSync(path.join(directory, 'phase1a-objects', entry.hash.slice(0, 2), `${entry.hash}.json`),
    '{}', { mode: 0o600 });
  const reopened = createFilePhase1AStore({ directory, readOnly: true });
  assert.deepEqual(reopened.getSnapshot('snapshot-1'), first);
  assert.throws(() => reopened.getSnapshot('snapshot-2'), /PHASE1A_STORE_OBJECT_HASH_MISMATCH/);
});

test('record manifests require their exact versioned kind and keys', t => {
  const directory = temporaryDirectory(t);
  const store = createFilePhase1AStore({ directory, format: 'content-addressed-v2' });
  store.putRun({ analysis_run_id: 'run-1', idempotency_key: 'key', status: 'queued' });
  const catalogueFile = path.join(directory, 'phase1a-analysis.json');
  const catalogue = JSON.parse(fs.readFileSync(catalogueFile));
  const invalidBytes = Buffer.from(JSON.stringify({
    schema: 'storylines-phase1a-content-addressed-record/1.0.0', kind: 'object', entries: [], extra: true
  }));
  const hash = crypto.createHash('sha256').update(invalidBytes).digest('hex');
  const shard = path.join(directory, 'phase1a-objects', hash.slice(0, 2));
  fs.mkdirSync(shard, { mode: 0o700 });
  fs.writeFileSync(path.join(shard, `${hash}.json`), invalidBytes, { mode: 0o600 });
  catalogue.manifest.find(row => row.key === 'runs').entries[0].hash = hash;
  fs.writeFileSync(catalogueFile, `${JSON.stringify(catalogue)}\n`, { mode: 0o600 });
  assert.throws(() => createFilePhase1AStore({ directory, readOnly: true }).getRun('run-1'),
    /PHASE1A_STORE_RECORD_INVALID/);
});

test('JSON proto keys remain own data and bounded arrays cannot amplify reconstruction', t => {
  const directory = temporaryDirectory(t);
  const store = createFilePhase1AStore({ directory, format: 'content-addressed-v2' });
  const snapshot = JSON.parse('{"analysis_snapshot_id":"snapshot-proto","analysis_run_id":"run-1","__proto__":{"polluted":true}}');
  store.putSnapshot(snapshot);
  const reopened = store.getSnapshot('snapshot-proto');
  assert.equal(Object.hasOwn(reopened, '__proto__'), true);
  assert.equal(Object.getPrototypeOf(reopened), Object.prototype);
  assert.equal(JSON.stringify(reopened), JSON.stringify(snapshot));
  const before = fs.readFileSync(path.join(directory, 'phase1a-analysis.json'));
  assert.throws(() => store.putSnapshot({ analysis_snapshot_id: 'snapshot-amplified',
    analysis_run_id: 'run-1', values: Array(100_001).fill(null) }),
  /PHASE1A_STORE_REHYDRATION_LIMIT_EXCEEDED/);
  assert.deepEqual(fs.readFileSync(path.join(directory, 'phase1a-analysis.json')), before);
});

test('model order rejects a repeated decoded id before following later object references', t => {
  const directory = temporaryDirectory(t);
  const store = createFilePhase1AStore({ directory, format: 'content-addressed-v2' });
  store.putModelRun({ model_run_id: 'model-1', analysis_run_id: 'run-1', status: 'COMPLETED' });
  store.putModelRun({ model_run_id: 'model-2', analysis_run_id: 'run-1', status: 'COMPLETED' });
  store.putModelRun({ model_run_id: 'model-3', analysis_run_id: 'run-1', status: 'COMPLETED' });
  const catalogueFile = path.join(directory, 'phase1a-analysis.json');
  const catalogue = JSON.parse(fs.readFileSync(catalogueFile));
  const order = catalogue.manifest.find(row => row.key === 'model_run_order');
  order.hashes = [order.hashes[0], order.hashes[0], 'f'.repeat(64)];
  fs.writeFileSync(catalogueFile, `${JSON.stringify(catalogue)}\n`, { mode: 0o600 });
  assert.throws(() => createFilePhase1AStore({ directory, readOnly: true }).listModelRuns('run-1'),
    /PHASE1A_STORE_CATALOGUE_INVALID/);
});

test('migration holds the ordinary outer-writer lock through verified cutover preparation', t => {
  const root = temporaryDirectory(t);
  const directory = path.join(root, 'analysis');
  fs.mkdirSync(directory, { mode: 0o700 });
  createFilePhase1AStore({ directory, format: 'legacy-v1' });
  let observed = false;
  migratePhase1AStore({ directory, faultInjector(stage) {
    if (stage !== 'after-verification') return;
    observed = true;
    assert.throws(() => migratePhase1AStore({ directory }),
      /PHASE1A_MIGRATION_OUTER_WRITER_ACTIVE/);
  } });
  assert.equal(observed, true);
  assert.equal(fs.existsSync(path.join(root, 'local-analysis.lock')), false);
});

test('an existing legacy store over the catalogue bound remains legacy and writable', t => {
  const directory = temporaryDirectory(t);
  const run = { analysis_run_id: 'run-large', idempotency_key: 'large', status: 'queued',
    padding: 'x'.repeat(65 * 1024 * 1024) };
  const state = { schema: 'storylines-phase1a-store/1.0.0', runs: { 'run-large': run },
    snapshots: {}, model_runs: {}, model_run_order: [] };
  fs.writeFileSync(path.join(directory, 'phase1a-analysis.json'), `${JSON.stringify(state)}\n`,
    { mode: 0o600 });
  const store = createFilePhase1AStore({ directory });
  assert.equal(store.getRun('run-large').padding.length, 65 * 1024 * 1024);
  store.updateRun('run-large', 'queued', { status: 'ready' });
  assert.equal(createFilePhase1AStore({ directory, readOnly: true }).getRun('run-large').status, 'ready');
  assert.equal(fs.existsSync(path.join(directory, 'phase1a-objects')), false);
});

test('malformed and symlinked existing catalogues refuse without creating v2 paths', t => {
  const malformed = temporaryDirectory(t);
  fs.writeFileSync(path.join(malformed, 'phase1a-analysis.json'), '{bad', { mode: 0o600 });
  assert.throws(() => createFilePhase1AStore({ directory: malformed }), /PHASE1A_STORE_READ_INVALID/);
  assert.equal(fs.existsSync(path.join(malformed, 'phase1a-objects')), false);

  const linked = temporaryDirectory(t);
  const target = path.join(linked, 'outside.json');
  fs.writeFileSync(target, '{"schema":"storylines-phase1a-store/1.0.0"}', { mode: 0o600 });
  fs.symlinkSync(target, path.join(linked, 'phase1a-analysis.json'));
  assert.throws(() => createFilePhase1AStore({ directory: linked }), /PHASE1A_STORE_READ_UNSAFE/);
  assert.equal(fs.existsSync(path.join(linked, 'phase1a-objects')), false);
});
