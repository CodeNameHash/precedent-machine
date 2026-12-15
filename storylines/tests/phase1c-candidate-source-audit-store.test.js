const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const {
  createMemoryCandidateSourceAuditStore,
  createFileCandidateSourceAuditStore
} = require('../lib/storylines/phase1c-candidate-source-audit-store');
const { SOURCE_AUDIT_ISSUE_PROJECTION_VERSION }
  = require('../lib/storylines/phase1c-candidate-source-audit');

function run() {
  return { audit_run_id: 'audit-run:one', idempotency_key: 'request:one', version: 0,
    status: 'queued', completed_batch_ids: [] };
}

test('memory store keeps immutable history and rejects stale run updates', () => {
  const store = createMemoryCandidateSourceAuditStore();
  store.putRun(run());
  assert.equal(store.findRunByIdempotencyKey('request:one').audit_run_id, 'audit-run:one');
  const updated = store.updateRun('audit-run:one', 0, { status: 'partial', completed_batch_ids: ['batch:one'] });
  assert.equal(updated.version, 1);
  assert.throws(() => store.updateRun('audit-run:one', 0, { status: 'ready' }), /AUDIT_RUN_VERSION_CONFLICT/);
  const pinned = store.updateRun('audit-run:one', 1,
    { issue_projection_version: SOURCE_AUDIT_ISSUE_PROJECTION_VERSION });
  for (const version of ['storylines-candidate-source-audit-issue-projection/1.0.0', undefined]) {
    assert.throws(() => store.updateRun('audit-run:one', pinned.version,
      { issue_projection_version: version }), /AUDIT_RUN_ISSUE_PROJECTION_VERSION_IMMUTABLE/);
  }

  const model = { model_run_id: 'model-run:one', audit_run_id: 'audit-run:one', status: 'COMPLETED' };
  store.putModelRun(model);
  store.putModelRun(model);
  assert.equal(store.listModelRuns('audit-run:one').length, 1);
  assert.throws(() => store.putModelRun({ ...model, status: 'FAILED' }), /AUDIT_MODEL_RUN_ID_COLLISION/);

  const audit = { candidate_source_audit_id: 'audit:one', base_analysis_snapshot_id: 'snapshot:one' };
  store.putAudit(audit);
  store.putAudit(audit);
  assert.deepEqual(store.getAudit('audit:one'), audit);
  assert.throws(() => store.putAudit({ ...audit, base_analysis_snapshot_id: 'snapshot:two' }),
    /CANDIDATE_SOURCE_AUDIT_ID_COLLISION/);
});

test('file store is durable, atomic and refuses stale writers and symbolic links', (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'source-audit-store-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const directory = path.join(root, 'analysis');
  fs.mkdirSync(directory, { mode: 0o700 });
  const first = createFileCandidateSourceAuditStore({ directory });
  const second = createFileCandidateSourceAuditStore({ directory });
  first.putRun(run());
  const stale = second.getRun('audit-run:one');
  first.updateRun('audit-run:one', 0, { status: 'partial' });
  assert.equal(stale.version, 0);
  assert.throws(() => second.updateRun('audit-run:one', stale.version, { status: 'ready' }),
    /AUDIT_RUN_VERSION_CONFLICT/);
  assert.equal(createFileCandidateSourceAuditStore({ directory }).getRun('audit-run:one').status, 'partial');
  const readOnly = createFileCandidateSourceAuditStore({ directory, readOnly: true });
  assert.equal(readOnly.listRuns().length, 1);
  assert.throws(() => readOnly.putRun({ ...run(), audit_run_id: 'audit-run:two', idempotency_key: 'request:two' }),
    /AUDIT_STORE_READ_ONLY/);
  assert.equal(fs.statSync(path.join(directory, 'candidate-source-audit.json')).mode & 0o777, 0o600);

  const outside = path.join(root, 'outside');
  fs.mkdirSync(outside);
  const linked = path.join(root, 'linked');
  fs.symlinkSync(outside, linked);
  assert.throws(() => createFileCandidateSourceAuditStore({ directory: linked }), /AUDIT_STORE_PATH_UNSAFE/);

  const unsafeDirectory = path.join(root, 'unsafe-file');
  fs.mkdirSync(unsafeDirectory);
  fs.symlinkSync(path.join(directory, 'candidate-source-audit.json'),
    path.join(unsafeDirectory, 'candidate-source-audit.json'));
  assert.throws(() => createFileCandidateSourceAuditStore({ directory: unsafeDirectory }),
    /AUDIT_STORE_PATH_UNSAFE/);
});

test('read-only file store never creates a missing audit file', (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'source-audit-readonly-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.throws(() => createFileCandidateSourceAuditStore({ directory: root, readOnly: true }),
    /AUDIT_STORE_NOT_FOUND/);
  assert.equal(fs.existsSync(path.join(root, 'candidate-source-audit.json')), false);
});

test('SIGKILL during an audit mutation releases ownership for a clean writer restart', t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'source-audit-crash-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  createFileCandidateSourceAuditStore({ directory: root });
  const modulePath = path.resolve(__dirname,
    '../lib/storylines/phase1c-candidate-source-audit-store.js');
  const child = spawnSync(process.execPath, ['-e', `
    const {createFileCandidateSourceAuditStore}=require(${JSON.stringify(modulePath)});
    const store=createFileCandidateSourceAuditStore({directory:process.argv[1],
      faultInjector(stage){if(stage==='before-mutation-commit')process.kill(process.pid,'SIGKILL');}});
    store.putRun({audit_run_id:'crashed',idempotency_key:'crashed',version:0,
      status:'queued',completed_batch_ids:[]});
  `, root], { encoding: 'utf8' });
  assert.equal(child.signal, 'SIGKILL', child.stderr);
  assert.equal(fs.existsSync(path.join(root, '.candidate-source-audit.json.lock')), false);
  const reopened = createFileCandidateSourceAuditStore({ directory: root });
  reopened.putRun(run());
  assert.equal(reopened.getRun('audit-run:one').status, 'queued');
});
