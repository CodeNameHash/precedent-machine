'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const path = require('node:path');

const command = path.resolve(__dirname, '../scripts/run-ordinary-analysis-service.js');
const serviceModule = path.resolve(__dirname, '../lib/server/ordinary-analysis-service-cli.js');

test('real foreground process drains after repeated stop signals and then exits cleanly',
  { timeout: 10000 }, async t => {
    const code = `
      const { main } = require(${JSON.stringify(serviceModule)});
      const result = {status:'STOPPED',reason:'SIGNAL',iterations:1,
        total_durable_reserved_calls:0,last_job_id:null};
      main(['--serve'], {runtimeFactory: () => ({checkConfig: () => ({status:'CONFIG_OK'}),
        run: ({signal}) => new Promise(resolve => {
          signal.addEventListener('abort', () => process.send({state:'ABORTED'}), {once:true});
          const receive = message => {
            if (message === 'inspect') process.send({state:'WAITING',aborted:signal.aborted,
              interruptHandlers:process.listenerCount('SIGINT'),termHandlers:process.listenerCount('SIGTERM')});
            if (message === 'release') {process.off('message',receive);resolve(result);}
          };
          process.on('message',receive);process.send({state:'READY'});
        })})}).then(() => process.disconnect()).catch(() => process.exit(2));
    `;
    const child = spawn(process.execPath, ['-e', code], {
      env: { PATH: process.env.PATH, CI: 'true' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc']
    });
    t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); });
    let output = ''; let errors = ''; let exited = false;
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { errors += chunk; });
    const closed = new Promise(resolve => child.on('close', (code, signal) => {
      exited = true; resolve({ code, signal });
    }));
    const messages = [];
    const waiting = new Map();
    child.on('message', message => {
      messages.push(message);
      waiting.get(message.state)?.(message);
    });
    const next = state => messages.find(message => message.state === state)
      || new Promise(resolve => waiting.set(state, resolve));
    await next('READY');
    child.kill('SIGTERM');
    await next('ABORTED');
    child.kill('SIGINT');
    child.send('inspect');
    assert.deepEqual(await next('WAITING'), { state: 'WAITING', aborted: true,
      interruptHandlers: 1, termHandlers: 1 });
    assert.equal(exited, false);
    assert.equal(output, '');
    child.send('release');
    assert.deepEqual(await closed, { code: 0, signal: null });
    assert.equal(errors, '');
    assert.deepEqual(JSON.parse(output), { status: 'STOPPED', reason: 'SIGNAL',
      iterations: 1, total_durable_reserved_calls: 0, last_job_id: null });
  });

test('actual command refuses missing mode and missing configuration without raw error output', () => {
  for (const args of [[], ['--check-config'], ['--serve']]) {
    const child = spawnSync(process.execPath, [command, ...args], {
      env: { PATH: process.env.PATH, CI: 'true' }, encoding: 'utf8', timeout: 5000
    });
    assert.equal(child.status, 1);
    assert.equal(child.stdout, '');
    assert.equal(child.stderr, 'ORDINARY_ANALYSIS_SERVICE_FAILED\n');
  }
});
