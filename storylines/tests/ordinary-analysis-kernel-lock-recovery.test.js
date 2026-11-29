'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createOrdinaryAnalysisWorker } = require('../lib/storylines/ordinary-analysis-worker');
const { runOrdinaryAnalysisService } = require('../lib/server/ordinary-analysis-service');
const { createFileCodexCliResponseJournal }
  = require('../lib/storylines/codex-cli-response-journal');

function privateDirectory(t, prefix) {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  fs.chmodSync(directory, 0o700);
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('process death preserves a pending journal attempt and restart refuses transport', t => {
  const root = privateDirectory(t, 'ordinary-pending-restart-');
  const journalDirectory = path.join(root, 'journal');
  const modulePath = path.resolve(__dirname, '../lib/storylines/codex-cli-response-journal.js');
  const requestDigest = 'a'.repeat(64);
  const invocation = { schema: 'test-provider-invocation/1.0.0', model: 'fixture' };
  const child = spawnSync(process.execPath, ['-e', `
    const {createFileCodexCliResponseJournal}=require(${JSON.stringify(modulePath)});
    const journal=createFileCodexCliResponseJournal({directory:process.argv[1]});
    journal.prepareAttempt({request_digest:${JSON.stringify(requestDigest)},
      provider_invocation:${JSON.stringify(invocation)}});
    process.kill(process.pid,'SIGKILL');
  `, journalDirectory], { encoding: 'utf8' });
  assert.equal(child.signal, 'SIGKILL', child.stderr);
  const before = fs.readdirSync(journalDirectory).map(name => [name,
    fs.readFileSync(path.join(journalDirectory, name))]);
  const journal = createFileCodexCliResponseJournal({ directory: journalDirectory });
  let transportCalls = 0;
  assert.throws(() => {
    journal.prepareAttempt({ request_digest: requestDigest, provider_invocation: invocation });
    transportCalls += 1;
  }, /CODEX_CLI_JOURNAL_ATTEMPT_PENDING/);
  assert.equal(transportCalls, 0);
  assert.deepEqual(fs.readdirSync(journalDirectory).map(name => [name,
    fs.readFileSync(path.join(journalDirectory, name))]), before);
});

test('process death preserves source quarantine and a source-disabled restart stays blocked', async t => {
  const root = privateDirectory(t, 'ordinary-quarantine-restart-');
  const stateDirectory = path.join(root, 'state');
  const modulePath = path.resolve(__dirname, '../lib/storylines/ordinary-analysis-worker.js');
  const child = spawnSync(process.execPath, ['-e', `
    const {createOrdinaryAnalysisWorker}=require(${JSON.stringify(modulePath)});
    const worker=createOrdinaryAnalysisWorker({store:{ensureJob(){},claimNext(){},readJob(){},
      readJobByClaimToken(){},compareAndSwapClaim(){}},catalogue:{resolve(){}},
      executionCatalogue:{resolve(){}},hostId:'host',workerId:'worker',providerTimeoutMs:60000,
      leaseMs:120000,stateDirectory:process.argv[1]});
    worker.withExclusiveSession(session=>{session.quarantineSourceCapture();
      process.kill(process.pid,'SIGKILL');});
  `, stateDirectory], { encoding: 'utf8' });
  assert.equal(child.signal, 'SIGKILL', child.stderr);
  const quarantine = path.join(stateDirectory, 'ordinary-analysis-worker.lock');
  const before = fs.readFileSync(quarantine);
  let claimCalls = 0;
  const restarted = createOrdinaryAnalysisWorker({ store: { ensureJob() {},
    claimNext() { claimCalls += 1; }, readJob() {}, readJobByClaimToken() {}, compareAndSwapClaim() {} },
  catalogue: { resolve() {} }, executionCatalogue: { resolve() {} }, hostId: 'host', workerId: 'worker',
  providerTimeoutMs: 60_000, leaseMs: 120_000, stateDirectory });
  let transportCalls = 0;
  await assert.rejects(restarted.withExclusiveSession(() => { transportCalls += 1; }),
    /ORDINARY_ANALYSIS_WORKER_LOCK_ACTIVE/);
  assert.equal(claimCalls, 0);
  assert.equal(transportCalls, 0);
  assert.deepEqual(fs.readFileSync(quarantine), before);
});

test('parent SIGKILL during source work leaves a live child guarded from restart', async t => {
  const root = privateDirectory(t, 'ordinary-source-parent-death-');
  const stateDirectory = path.join(root, 'state');
  const childPidFile = path.join(root, 'source-child.pid');
  const workerPath = path.resolve(__dirname, '../lib/storylines/ordinary-analysis-worker.js');
  const servicePath = path.resolve(__dirname, '../lib/server/ordinary-analysis-service.js');
  const child = spawnSync(process.execPath, ['-e', `
    const fs=require('node:fs');const {spawn}=require('node:child_process');
    const {createOrdinaryAnalysisWorker}=require(${JSON.stringify(workerPath)});
    const {runOrdinaryAnalysisService}=require(${JSON.stringify(servicePath)});
    const worker=createOrdinaryAnalysisWorker({store:{ensureJob(){},claimNext(){},readJob(){},
      readJobByClaimToken(){},compareAndSwapClaim(){}},catalogue:{resolve(){}},
      executionCatalogue:{resolve(){}},hostId:'host',workerId:'worker',providerTimeoutMs:60000,
      leaseMs:120000,stateDirectory:process.argv[1]});
    runOrdinaryAnalysisService({worker,publisher:{publish(){}},maxTotalReservedCalls:1,maxIterations:1,
      sourceIntakeDriver:{runOneIteration(){const source=spawn(process.execPath,['-e',
        'setInterval(()=>{},1000)'],{stdio:'ignore'});source.unref();
        fs.writeFileSync(process.argv[2],String(source.pid));process.kill(process.pid,'SIGKILL');}},
      wait:async()=>{}});
  `, stateDirectory, childPidFile], { encoding: 'utf8' });
  assert.equal(child.signal, 'SIGKILL', child.stderr);
  const sourceChildPid = Number(fs.readFileSync(childPidFile, 'utf8'));
  assert.doesNotThrow(() => process.kill(sourceChildPid, 0));
  t.after(() => { try { process.kill(sourceChildPid, 'SIGKILL'); } catch {} });
  const guard = path.join(stateDirectory, 'ordinary-analysis-worker.lock');
  const before = fs.readFileSync(guard);
  let claimCalls = 0;
  const restarted = createOrdinaryAnalysisWorker({ store: { ensureJob() {},
    claimNext() { claimCalls += 1; }, readJob() {}, readJobByClaimToken() {}, compareAndSwapClaim() {} },
  catalogue: { resolve() {} }, executionCatalogue: { resolve() {} }, hostId: 'host', workerId: 'worker',
  providerTimeoutMs: 60_000, leaseMs: 120_000, stateDirectory });
  await assert.rejects(runOrdinaryAnalysisService({ worker: restarted, publisher: { publish() {} },
    maxTotalReservedCalls: 1, maxIterations: 1, wait: async () => {} }),
  /ORDINARY_ANALYSIS_SERVICE_SESSION_FAILED/);
  assert.equal(claimCalls, 0);
  assert.deepEqual(fs.readFileSync(guard), before);
});
