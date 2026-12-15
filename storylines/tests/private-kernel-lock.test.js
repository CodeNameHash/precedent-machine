'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { acquirePrivateKernelLock, acquireScopedPrivateKernelLock,
  privateKernelLockPresent, scopedPrivateKernelLockPresent }
  = require('../lib/storylines/private-kernel-lock');

test('an availability probe does not create a missing kernel-lock file', t => {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'private-kernel-probe-')));
  fs.chmodSync(directory, 0o700);
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  assert.equal(privateKernelLockPresent({ directory,
    name: 'writer.kernel-lock-v1', legacy_name: 'writer.lock' }), false);
  assert.deepEqual(fs.readdirSync(directory), []);
});

test('a dangling legacy sentinel fails closed without being followed or deleted', t => {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'private-kernel-lock-')));
  fs.chmodSync(directory, 0o700);
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const legacy = path.join(directory, 'writer.lock');
  fs.symlinkSync(path.join(directory, 'missing-target'), legacy);
  assert.throws(() => acquirePrivateKernelLock({ directory,
    name: 'writer.kernel-lock-v1', legacy_name: 'writer.lock' }),
  /PRIVATE_KERNEL_LOCK_LEGACY_PRESENT/);
  assert.equal(fs.lstatSync(legacy).isSymbolicLink(), true);
  assert.equal(fs.existsSync(path.join(directory, 'writer.kernel-lock-v1')), false);
});

test('the platform-native descriptor lock excludes a real process and releases cleanly', t => {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'private-kernel-native-')));
  fs.chmodSync(directory, 0o700);
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const release = acquirePrivateKernelLock({ directory,
    name: 'writer.kernel-lock-v1', legacy_name: 'writer.lock' });
  const modulePath = path.resolve(__dirname, '../lib/storylines/private-kernel-lock.js');
  const source = `
    const {acquirePrivateKernelLock}=require(${JSON.stringify(modulePath)});
    try { const release=acquirePrivateKernelLock({directory:process.argv[1],
      name:'writer.kernel-lock-v1',legacy_name:'writer.lock'}); release(); }
    catch(error) { process.stderr.write(error.message); process.exitCode=3; }
  `;
  const blocked = spawnSync(process.execPath, ['-e', source, directory], { encoding: 'utf8' });
  assert.equal(blocked.status, 3);
  assert.equal(blocked.stderr, 'PRIVATE_KERNEL_LOCK_ACTIVE');
  release();
  const acquired = spawnSync(process.execPath, ['-e', source, directory], { encoding: 'utf8' });
  assert.equal(acquired.status, 0, acquired.stderr);
});

test('a scoped lock supports a private target below a public parent without leaving package state', t => {
  const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'private-kernel-public-parent-')));
  fs.chmodSync(parent, 0o755);
  fs.mkdirSync(path.join(parent, 'private-source'), { mode: 0o700 });
  const target = path.join(parent, 'private-source');
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));

  const release = acquireScopedPrivateKernelLock({ directory: target,
    scope: 'local-analysis', legacy_name: 'local-analysis.lock' });
  assert.equal(scopedPrivateKernelLockPresent({ directory: target,
    scope: 'local-analysis', legacy_name: 'local-analysis.lock' }), true);
  assert.deepEqual(fs.readdirSync(parent).sort(), ['private-source']);
  assert.deepEqual(fs.readdirSync(target).sort(), ['.local-analysis.kernel-lock-v1']);

  release();
  assert.equal(scopedPrivateKernelLockPresent({ directory: target,
    scope: 'local-analysis', legacy_name: 'local-analysis.lock' }), false);
  assert.deepEqual(fs.readdirSync(target), []);
});
