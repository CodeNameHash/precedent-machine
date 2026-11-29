'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const modulePath = path.resolve(__dirname, '../lib/server/ordinary-analysis-service-supervisor.js');

function directory(t) {
  const value = fs.mkdtempSync(path.join(os.tmpdir(), 'supervisor-process-lock-'));
  fs.chmodSync(value, 0o700);
  t.after(() => fs.rmSync(value, { recursive: true, force: true }));
  return value;
}

function child(t, selectedDirectory, pauseBeforeKernelLock = false) {
  const source = `
    const {createFileSupervisorStore}=require(${JSON.stringify(modulePath)});
    process.on('message', message => {
      if (message === 'start') {
        try {
          const options={directory:${JSON.stringify(selectedDirectory)}};
          if (${JSON.stringify(pauseBeforeKernelLock)}) options.spawnLock=()=>{
            process.send({state:'FILE_OPENED'});
            process.kill(process.pid, 'SIGSTOP');
            return {status:0,error:null,signal:null};
          };
          const release=createFileSupervisorStore(options).acquire();
          process.send({state:'ACQUIRED',pid:process.pid});
          process.on('message', next => { if (next === 'release') { release(); process.exit(0); } });
        } catch (error) { process.send({state:'REFUSED',code:error.message}); process.exit(3); }
      }
    });
    process.send({state:'READY'});
  `;
  const processChild = spawn(process.execPath, ['-e', source], {
    env: { PATH: process.env.PATH, CI: 'true' }, stdio: ['ignore', 'ignore', 'ignore', 'ipc']
  });
  t.after(async () => {
    if (processChild.exitCode === null && processChild.signalCode === null) processChild.kill('SIGKILL');
    await closed(processChild);
  });
  const messages = [];
  const waiters = [];
  let failure = null;
  processChild.on('message', message => {
    messages.push(message);
    for (const waiter of waiters.splice(0)) waiter();
  });
  processChild.on('error', error => { failure = error; for (const waiter of waiters.splice(0)) waiter(); });
  processChild.on('exit', (code, signal) => {
    if (!failure && !messages.some(message => ['ACQUIRED', 'REFUSED'].includes(message.state))) {
      failure = new Error(`SUPERVISOR_TEST_CHILD_EXITED:${code}:${signal}`);
    }
    for (const waiter of waiters.splice(0)) waiter();
  });
  async function next(states) {
    while (true) {
      if (failure) throw failure;
      const found = messages.find(message => states.includes(message.state));
      if (found) return found;
      await new Promise(resolve => waiters.push(resolve));
    }
  }
  return { process: processChild, next };
}

test('SIGKILL after lock-file open but before kernel lock permits a clean restart',
  { timeout: 10000 }, async t => {
    const selectedDirectory = directory(t);
    const first = child(t, selectedDirectory, true);
    await first.next(['READY']); first.process.send('start');
    assert.equal((await first.next(['FILE_OPENED'])).state, 'FILE_OPENED');
    first.process.kill('SIGKILL');
    assert.equal((await closed(first.process)).signal, 'SIGKILL');
    const lockfile = path.join(selectedDirectory,
      'ordinary-analysis-service-supervisor.kernel-lock-v1');
    assert.equal(fs.existsSync(lockfile), true);
    assert.equal(fs.statSync(lockfile).size, 0);
    const replacement = child(t, selectedDirectory);
    await replacement.next(['READY']); replacement.process.send('start');
    assert.equal((await replacement.next(['ACQUIRED', 'REFUSED'])).state, 'ACQUIRED');
    replacement.process.send('release');
    assert.deepEqual(await closed(replacement.process), { code: 0, signal: null });
  });

function closed(processChild) {
  if (processChild.exitCode !== null || processChild.signalCode !== null) {
    return Promise.resolve({ code: processChild.exitCode, signal: processChild.signalCode });
  }
  return new Promise(resolve => processChild.once('close',
    (code, signal) => resolve({ code, signal })));
}

test('SIGKILL releases kernel supervisor ownership for a real replacement process',
  { timeout: 10000 }, async t => {
    const selectedDirectory = directory(t);
    const first = child(t, selectedDirectory);
    await first.next(['READY']); first.process.send('start');
    assert.equal((await first.next(['ACQUIRED', 'REFUSED'])).state, 'ACQUIRED');
    first.process.kill('SIGKILL');
    assert.equal((await closed(first.process)).signal, 'SIGKILL');
    const replacement = child(t, selectedDirectory);
    await replacement.next(['READY']); replacement.process.send('start');
    assert.equal((await replacement.next(['ACQUIRED', 'REFUSED'])).state, 'ACQUIRED');
    replacement.process.send('release');
    assert.deepEqual(await closed(replacement.process), { code: 0, signal: null });
  });

test('two competing real processes permit exactly one supervisor owner',
  { timeout: 10000 }, async t => {
    const selectedDirectory = directory(t);
    const contenders = [child(t, selectedDirectory), child(t, selectedDirectory)];
    await Promise.all(contenders.map(value => value.next(['READY'])));
    contenders.forEach(value => value.process.send('start'));
    const results = await Promise.all(contenders.map(value => value.next(['ACQUIRED', 'REFUSED'])));
    assert.equal(results.filter(value => value.state === 'ACQUIRED').length, 1);
    assert.equal(results.filter(value => value.state === 'REFUSED').length, 1);
    const winner = contenders[results.findIndex(value => value.state === 'ACQUIRED')];
    const loser = contenders[results.findIndex(value => value.state === 'REFUSED')];
    assert.match(results.find(value => value.state === 'REFUSED').code,
      /SUPERVISOR_(?:ALREADY_RUNNING|STORE_INVALID)/);
    assert.deepEqual(await closed(loser.process), { code: 3, signal: null });
    winner.process.send('release');
    assert.deepEqual(await closed(winner.process), { code: 0, signal: null });
  });
