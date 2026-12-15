'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function fail(code) { throw new Error(`PRIVATE_KERNEL_LOCK_${code}`); }
function checkedDirectory(directory) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) fail('DIRECTORY_UNSAFE');
  const canonical = fs.realpathSync(directory);
  const metadata = fs.lstatSync(canonical);
  if (canonical !== directory || !metadata.isDirectory() || metadata.isSymbolicLink()
    || (metadata.mode & 0o077) !== 0
    || (typeof process.getuid === 'function' && metadata.uid !== process.getuid())) {
    fail('DIRECTORY_UNSAFE');
  }
  return canonical;
}
function checkedName(value) {
  if (typeof value !== 'string' || ['.', '..'].includes(value)
    || !/^[a-z0-9.][a-z0-9.-]{0,127}$/.test(value)) fail('NAME_UNSAFE');
  return value;
}
function checkedDescriptor(descriptor, filename) {
  const opened = fs.fstatSync(descriptor);
  if (!opened.isFile() || opened.nlink !== 1 || opened.size !== 0
    || (opened.mode & 0o777) !== 0o600
    || (typeof process.getuid === 'function' && opened.uid !== process.getuid())) fail('FILE_UNSAFE');
  const selected = fs.lstatSync(filename);
  if (!selected.isFile() || selected.isSymbolicLink()
    || selected.dev !== opened.dev || selected.ino !== opened.ino) fail('FILE_UNSAFE');
  return opened;
}
function pathEntryExists(filename) {
  try { fs.lstatSync(filename); return true; }
  catch (error) { if (error?.code === 'ENOENT') return false; throw error; }
}
function nativeLock(platform) {
  if (platform === 'darwin') return { command: '/usr/bin/lockf', arguments: ['-s', '-t', '0', '3'] };
  if (platform === 'linux') return { command: '/usr/bin/flock', arguments: ['-n', '3'] };
  fail('PLATFORM_UNSUPPORTED');
}
function acquirePrivateKernelLock({ directory, name, legacy_name: legacyName,
  legacy_directory: legacyDirectory = directory,
  platform = process.platform, lock_command: lockCommand = null,
  spawn_lock: spawnLock = spawnSync, create = true } = {}) {
  const canonical = checkedDirectory(directory);
  const canonicalLegacy = checkedDirectory(legacyDirectory);
  const filename = path.join(canonical, checkedName(name));
  const legacy = path.join(canonicalLegacy, checkedName(legacyName));
  const selected = nativeLock(platform);
  if ((lockCommand !== null && (typeof lockCommand !== 'string' || !path.isAbsolute(lockCommand)))
    || typeof spawnLock !== 'function' || typeof create !== 'boolean') fail('CONFIG_INVALID');
  if (lockCommand !== null) selected.command = lockCommand;
  let descriptor;
  let opened;
  try {
    if (pathEntryExists(legacy)) fail('LEGACY_PRESENT');
    descriptor = fs.openSync(filename, (create ? fs.constants.O_CREAT : 0) | fs.constants.O_RDWR
      | fs.constants.O_NOFOLLOW, 0o600);
    opened = checkedDescriptor(descriptor, filename);
    const result = spawnLock(selected.command, selected.arguments, {
      stdio: ['ignore', 'ignore', 'ignore', descriptor], timeout: 5000
    });
    if (!result || result.error || result.signal || result.status === null) fail('HELPER_FAILED');
    if (result.status !== 0) fail('ACTIVE');
    if (pathEntryExists(legacy)) fail('LEGACY_PRESENT');
    checkedDescriptor(descriptor, filename);
  } catch (error) {
    if (descriptor !== undefined) { try { fs.closeSync(descriptor); } catch {} }
    if (!create && error?.code === 'ENOENT') fail('MISSING');
    if (error?.message?.startsWith('PRIVATE_KERNEL_LOCK_')) throw error;
    fail('FILE_UNSAFE');
  }
  let released = false;
  const release = () => {
    if (released) return;
    let valid = false;
    try {
      const current = checkedDescriptor(descriptor, filename);
      valid = current.dev === opened.dev && current.ino === opened.ino;
    }
    catch {} finally {
      fs.closeSync(descriptor);
      released = true;
    }
    if (!valid) fail('FILE_UNSAFE');
  };
  release.blockPermanently = reason => {
    if (released || typeof reason !== 'string' || !/^[A-Z_]{1,64}$/.test(reason)) {
      fail('BLOCK_INVALID');
    }
    let failure = null;
    try {
      const bytes = Buffer.from(`${JSON.stringify({
        schema: 'storylines-private-kernel-lock-block/1.0.0', reason
      })}\n`);
      fs.ftruncateSync(descriptor, 0);
      if (fs.writeSync(descriptor, bytes, 0, bytes.length, 0) !== bytes.length) fail('FILE_UNSAFE');
      fs.fsyncSync(descriptor);
      const selected = fs.lstatSync(filename);
      const current = fs.fstatSync(descriptor);
      if (!selected.isFile() || selected.isSymbolicLink()
        || selected.dev !== opened.dev || selected.ino !== opened.ino
        || current.dev !== opened.dev || current.ino !== opened.ino
        || current.size !== bytes.length) fail('FILE_UNSAFE');
    } catch (error) { failure = error; }
    finally { fs.closeSync(descriptor); released = true; }
    if (failure) fail('FILE_UNSAFE');
  };
  release.retire = () => {
    if (released) fail('RETIRE_INVALID');
    let failure = null;
    try {
      const current = checkedDescriptor(descriptor, filename);
      if (current.dev !== opened.dev || current.ino !== opened.ino) fail('FILE_UNSAFE');
      fs.unlinkSync(filename);
      const parent = fs.openSync(canonical, fs.constants.O_RDONLY);
      try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
    } catch (error) { failure = error; }
    finally { fs.closeSync(descriptor); released = true; }
    if (failure) fail('FILE_UNSAFE');
  };
  return release;
}

function scopedInput({ directory, scope, legacy_name: legacyName }) {
  const target = checkedDirectory(directory);
  if (typeof scope !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(scope)) fail('NAME_UNSAFE');
  return { directory: target, name: `.${scope}.kernel-lock-v1`,
    legacy_directory: target, legacy_name: checkedName(legacyName) };
}

function acquireScopedPrivateKernelLock(input) {
  const held = acquirePrivateKernelLock({ ...input, ...scopedInput(input) });
  const release = () => held.retire();
  release.retire = held.retire;
  release.blockPermanently = held.blockPermanently;
  return release;
}

function privateKernelLockPresent(input) {
  let release;
  try {
    release = acquirePrivateKernelLock({ ...input, create: false });
    return false;
  } catch (error) {
    if (['PRIVATE_KERNEL_LOCK_ACTIVE', 'PRIVATE_KERNEL_LOCK_LEGACY_PRESENT']
      .includes(error?.message)) return true;
    if (error?.message === 'PRIVATE_KERNEL_LOCK_MISSING') {
      const legacy = path.join(checkedDirectory(input.directory), checkedName(input.legacy_name));
      return pathEntryExists(legacy);
    }
    throw error;
  } finally { release?.(); }
}

function scopedPrivateKernelLockPresent(input) {
  return privateKernelLockPresent({ ...input, ...scopedInput(input) });
}

function retirePrivateKernelLock(input) {
  const release = acquirePrivateKernelLock(input);
  release.retire();
}

module.exports = { acquirePrivateKernelLock, acquireScopedPrivateKernelLock,
  privateKernelLockPresent, retirePrivateKernelLock, scopedPrivateKernelLockPresent };
