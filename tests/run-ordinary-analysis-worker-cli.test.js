const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { argumentsFrom, main } = require('../scripts/run-ordinary-analysis-worker');

test('local worker command performs exactly one iteration and does not acknowledge it', async () => {
  assert.deepEqual(argumentsFrom([]), { acknowledge: false });
  assert.deepEqual(argumentsFrom(['--acknowledge-result', '/private/result.json']), {
    acknowledge: true, resultFile: '/private/result.json'
  });
  for (const argv of [['--unknown'], ['--acknowledge'], ['--acknowledge-result', 'relative.json'],
    ['--acknowledge-result', '/one', 'extra']]) {
    assert.throws(() => argumentsFrom(argv), /ORDINARY_ANALYSIS_WORKER_ARGUMENT_INVALID/);
  }

  let runs = 0;
  let acknowledgements = 0;
  let output = '';
  const result = { status: 'IDLE', outcome: null,
    ordinary_analysis_job_id: null, version: null };
  const runtimeFactory = () => ({
    async runOneIteration() { runs += 1; return structuredClone(result); },
    acknowledgeFinalised() { acknowledgements += 1; throw new Error('MUST_NOT_ACKNOWLEDGE'); }
  });
  await main([], { runtimeFactory, stdout: { write(value) { output += value; } }, env: {} });
  assert.equal(runs, 1);
  assert.equal(acknowledgements, 0);
  assert.equal(output, `${JSON.stringify(result)}\n`);
  for (const status of ['QUEUED', 'RUNNING']) {
    await assert.rejects(main([], { env: {}, stdout: { write() {} },
      runtimeFactory: () => ({ async runOneIteration() {
        return { status, outcome: null,
          ordinary_analysis_job_id: `ordinary-analysis-job:${'b'.repeat(64)}`, version: 2 };
      } }) }), /RESULT_INVALID/);
  }
});

test('local worker command reports exact recovery results before database finalisation', async () => {
  const recovery = { status: 'RECOVERY_REQUIRED',
    outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' } };
  const results = [
    { ...recovery, ordinary_analysis_job_id: null, version: null },
    { ...recovery, ordinary_analysis_job_id: `ordinary-analysis-job:${'d'.repeat(64)}`, version: 1 }
  ];
  for (const result of results) {
    let output = '';
    assert.deepEqual(await main([], { env: {}, stdout: { write(value) { output += value; } },
      runtimeFactory: () => ({ async runOneIteration() { return structuredClone(result); } }) }), result);
    assert.equal(output, `${JSON.stringify(result)}\n`);
  }

  for (const result of [
    { ...recovery, ordinary_analysis_job_id: null, version: 1 },
    { ...recovery, ordinary_analysis_job_id: `ordinary-analysis-job:${'d'.repeat(64)}`, version: null }
  ]) {
    await assert.rejects(main([], { env: {}, stdout: { write() {} },
      runtimeFactory: () => ({ async runOneIteration() { return result; } }) }), /RESULT_INVALID/);
  }
});

test('acknowledgement archives only the exact saved terminal result', async () => {
  let runs = 0;
  let acknowledged;
  let output = '';
  const result = { status: 'PAUSED', outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE',
    completed_source_units: 1, total_source_units: 120 },
  ordinary_analysis_job_id: `ordinary-analysis-job:${'a'.repeat(64)}`, version: 2 };
  const archive = '/private/state/ordinary-analysis-worker-state.json.abc.completed';
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-worker-ack-')));
  try {
    const resultFile = path.join(root, 'result.json');
    fs.writeFileSync(resultFile, JSON.stringify(result), { mode: 0o600 });
    await main(['--acknowledge-result', resultFile], {
      env: {}, stdout: { write(value) { output += value; } },
      runtimeFactory: () => ({
        async runOneIteration() { runs += 1; throw new Error('MUST_NOT_RUN'); },
        acknowledgeFinalised(value) { acknowledged = structuredClone(value); return archive; }
      })
    });
    assert.equal(runs, 0);
    assert.deepEqual(acknowledged, result);
    assert.deepEqual(JSON.parse(output), { status: 'ACKNOWLEDGED',
      archived_record: path.basename(archive),
      terminal: result });
    assert.equal(output.includes('/private/'), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('acknowledgement refuses unsafe or non-terminal result files before runtime use', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-worker-ack-')));
  try {
    const invalid = path.join(root, 'invalid.json');
    fs.writeFileSync(invalid, JSON.stringify({ status: 'IDLE', outcome: null,
      ordinary_analysis_job_id: null, version: null, private: 'extra' }), { mode: 0o600 });
    const open = path.join(root, 'open.json');
    fs.writeFileSync(open, '{}', { mode: 0o644 });
    const linked = path.join(root, 'linked.json');
    fs.symlinkSync(invalid, linked);
    const running = path.join(root, 'running.json');
    fs.writeFileSync(running, JSON.stringify({ status: 'RUNNING', outcome: null,
      ordinary_analysis_job_id: `ordinary-analysis-job:${'c'.repeat(64)}`, version: 2 }),
    { mode: 0o600 });
    const localRecovery = path.join(root, 'local-recovery.json');
    fs.writeFileSync(localRecovery, JSON.stringify({ status: 'RECOVERY_REQUIRED',
      outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' },
      ordinary_analysis_job_id: null, version: null }), { mode: 0o600 });
    const claimedRecovery = path.join(root, 'claimed-recovery.json');
    fs.writeFileSync(claimedRecovery, JSON.stringify({ status: 'RECOVERY_REQUIRED',
      outcome: { code: 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' },
      ordinary_analysis_job_id: `ordinary-analysis-job:${'c'.repeat(64)}`, version: 1 }),
    { mode: 0o600 });
    for (const file of [invalid, open, linked, running, localRecovery, claimedRecovery,
      path.join(root, 'missing.json')]) {
      let created = 0;
      await assert.rejects(main(['--acknowledge-result', file], {
        env: {}, stdout: { write() {} }, runtimeFactory() {
          created += 1;
          return { acknowledgeFinalised() { throw new Error('MUST_NOT_ACKNOWLEDGE'); } };
        }
      }), /RESULT_(?:FILE_)?INVALID/);
      assert.equal(created, 0);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
