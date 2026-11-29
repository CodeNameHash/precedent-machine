const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createMemoryProcessReferenceFollowupStore, createFileProcessReferenceFollowupStore }
  = require('../lib/storylines/phase1c-reference-followup-store');

function run() {
  return { reference_followup_run_id: 'reference-followup-run:one', idempotency_key: 'request:one',
    version: 0, status: 'queued', model_run_ids: [], claims: {} };
}

test('reference follow-up memory store keeps run, model and bundle records immutable', () => {
  const store = createMemoryProcessReferenceFollowupStore();
  store.putRun(run());
  const updated = store.updateRun('reference-followup-run:one', 0, { status: 'partial' });
  assert.equal(updated.version, 1);
  assert.throws(() => store.updateRun('reference-followup-run:one', 0, { status: 'ready' }),
    /REFERENCE_FOLLOWUP_RUN_VERSION_CONFLICT/);
  assert.throws(() => store.updateRun('reference-followup-run:one', 1,
    { base_analysis_snapshot_id: 'snapshot:changed' }), /REFERENCE_FOLLOWUP_RUN_BINDING_IMMUTABLE/);
  const model = { model_run_id: 'model-run:one', reference_followup_run_id: updated.reference_followup_run_id,
    status: 'RECEIVED', raw_response: { output: { proposals: [], unresolved: [] } } };
  store.putModelRun(model);
  store.putModelRun(model);
  assert.deepEqual(store.listModelRuns(updated.reference_followup_run_id), [model]);
  assert.throws(() => store.putModelRun({ ...model, status: 'TRANSPORT_FAILED' }),
    /REFERENCE_FOLLOWUP_MODEL_RUN_ID_COLLISION/);
  const bundle = { process_reference_followup_id: 'process-reference-followup:one', status: 'ready' };
  store.putBundle(bundle);
  store.putBundle(bundle);
  assert.deepEqual(store.getBundle(bundle.process_reference_followup_id), bundle);
  assert.throws(() => store.putBundle({ ...bundle, status: 'partial' }),
    /PROCESS_REFERENCE_FOLLOWUP_ID_COLLISION/);
});

test('reference follow-up file store is atomic, private and rejects stale writers and links', (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reference-followup-store-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const first = createFileProcessReferenceFollowupStore({ directory: root });
  const second = createFileProcessReferenceFollowupStore({ directory: root });
  first.putRun(run());
  first.updateRun(run().reference_followup_run_id, 0, { status: 'partial' });
  assert.throws(() => second.updateRun(run().reference_followup_run_id, 0, { status: 'ready' }),
    /REFERENCE_FOLLOWUP_RUN_VERSION_CONFLICT/);
  assert.equal(createFileProcessReferenceFollowupStore({ directory: root })
    .getRun(run().reference_followup_run_id).status, 'partial');
  assert.equal(fs.statSync(path.join(root, 'process-reference-followup.json')).mode & 0o777, 0o600);
  const readOnly = createFileProcessReferenceFollowupStore({ directory: root, readOnly: true });
  assert.throws(() => readOnly.putRun({ ...run(), reference_followup_run_id: 'run:two',
    idempotency_key: 'request:two' }), /REFERENCE_FOLLOWUP_STORE_READ_ONLY/);

  const linked = path.join(root, 'linked');
  fs.symlinkSync(path.join(root, 'process-reference-followup.json'), linked);
  const unsafe = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reference-followup-unsafe-')));
  t.after(() => fs.rmSync(unsafe, { recursive: true, force: true }));
  fs.symlinkSync(linked, path.join(unsafe, 'process-reference-followup.json'));
  assert.throws(() => createFileProcessReferenceFollowupStore({ directory: unsafe }),
    /REFERENCE_FOLLOWUP_STORE_PATH_UNSAFE/);
});

test('read-only reference follow-up store does not create a missing file', (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reference-followup-readonly-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.throws(() => createFileProcessReferenceFollowupStore({ directory: root, readOnly: true }),
    /REFERENCE_FOLLOWUP_STORE_NOT_FOUND/);
  assert.equal(fs.existsSync(path.join(root, 'process-reference-followup.json')), false);
});

test('file store recovers a proved dead owner lock but never steals a live owner lock', (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reference-followup-lock-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createFileProcessReferenceFollowupStore({ directory: root });
  const lock = path.join(root, '.process-reference-followup.json.lock');
  const owner = ownerPid => ({ schema: 'storylines-process-reference-followup-lock/1.0.0',
    owner_pid: ownerPid, owner_token: '00000000-0000-4000-8000-000000000001' });
  fs.writeFileSync(lock, `${JSON.stringify(owner(process.pid))}\n`, { mode: 0o600 });
  assert.throws(() => store.putRun(run()), /REFERENCE_FOLLOWUP_STORE_WRITE_CONFLICT/);
  assert.equal(fs.existsSync(lock), true);
  fs.unlinkSync(lock);
  fs.writeFileSync(lock, `${JSON.stringify(owner(2147483647))}\n`, { mode: 0o600 });
  store.putRun(run());
  assert.equal(store.getRun(run().reference_followup_run_id).status, 'queued');
  assert.equal(fs.existsSync(lock), false);
});

test('file store refuses an oversized accepted write before replacement', (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reference-followup-size-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createFileProcessReferenceFollowupStore({ directory: root, maxStoreBytes: 1024 });
  store.putRun(run());
  const before = fs.readFileSync(path.join(root, 'process-reference-followup.json'));
  assert.throws(() => store.putBundle({ process_reference_followup_id: 'bundle:large',
    padding: 'x'.repeat(2048) }), /REFERENCE_FOLLOWUP_STORE_SIZE_LIMIT_EXCEEDED/);
  assert.deepEqual(fs.readFileSync(path.join(root, 'process-reference-followup.json')), before);
});

test('file store rejects duplicate model order and inconsistent saved record keys', (t) => {
  for (const mode of ['duplicate-order', 'wrong-key']) {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `reference-followup-corrupt-${mode}-`)));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const store = createFileProcessReferenceFollowupStore({ directory: root });
    store.putRun(run());
    const file = path.join(root, 'process-reference-followup.json');
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    state.model_runs['model-run:one'] = { model_run_id: mode === 'wrong-key' ? 'model-run:other' : 'model-run:one',
      reference_followup_run_id: run().reference_followup_run_id };
    state.model_run_order = mode === 'duplicate-order'
      ? ['model-run:one', 'model-run:one'] : ['model-run:one'];
    fs.writeFileSync(file, `${JSON.stringify(state)}\n`);
    const reopened = createFileProcessReferenceFollowupStore({ directory: root, readOnly: true });
    assert.throws(() => reopened.listRuns(), /REFERENCE_FOLLOWUP_STORE_INVALID/);
  }
});
