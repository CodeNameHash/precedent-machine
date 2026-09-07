#!/usr/bin/env node
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createFilePhase1AStore, STORE_SCHEMA, CONTENT_ADDRESSED_STORE_SCHEMA }
  = require('../lib/storylines/phase1a-store');

const FILE = 'phase1a-analysis.json';
const BACKUP = 'phase1a-analysis.legacy-v1.json';
const LOCK = '.phase1a-store.lock';
const DEFAULT_MAX_LEGACY_BYTES = 256 * 1024 * 1024;
const MAX_MAX_LEGACY_BYTES = 512 * 1024 * 1024;

function exactPrivate(metadata, kind, mode) {
  return metadata[`is${kind}`]() && !metadata.isSymbolicLink()
    && (metadata.mode & 0o777) === mode
    && (typeof process.getuid !== 'function' || metadata.uid === process.getuid());
}

function fsyncDirectory(directory) {
  const descriptor = fs.openSync(directory, 'r');
  try { fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
}

function readPrivateFile(file, maximum, code) {
  let descriptor;
  try {
    const before = fs.lstatSync(file);
    if (!exactPrivate(before, 'File', 0o600) || before.size > maximum) throw new Error(code);
    descriptor = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const opened = fs.fstatSync(descriptor);
    if (!exactPrivate(opened, 'File', 0o600) || opened.dev !== before.dev
      || opened.ino !== before.ino || opened.size !== before.size) throw new Error(code);
    const bytes = fs.readFileSync(descriptor);
    const after = fs.fstatSync(descriptor);
    if (after.dev !== opened.dev || after.ino !== opened.ino || after.size !== opened.size) {
      throw new Error(code);
    }
    return bytes;
  } catch (error) {
    if (error?.message === code) throw error;
    throw new Error(code);
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
}

function legacyState(bytes) {
  let value;
  try { value = JSON.parse(bytes.toString('utf8')); } catch {
    throw new Error('PHASE1A_MIGRATION_LEGACY_INVALID');
  }
  if (!value || value.schema !== STORE_SCHEMA || !value.runs || !value.snapshots
    || !value.model_runs || !Array.isArray(value.model_run_order)
    || Object.keys(value).join('\0') !== ['schema', 'runs', 'snapshots', 'model_runs',
      'model_run_order'].join('\0')) throw new Error('PHASE1A_MIGRATION_LEGACY_INVALID');
  const modelRunIds = Object.keys(value.model_runs);
  if (value.model_run_order.length !== modelRunIds.length
    || new Set(value.model_run_order).size !== value.model_run_order.length
    || value.model_run_order.some(id => !Object.hasOwn(value.model_runs, id))
    || modelRunIds.some(id => !value.model_run_order.includes(id))) {
    throw new Error('PHASE1A_MIGRATION_LEGACY_INVALID');
  }
  return value;
}

function sameJson(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function verifyMigratedState(store, directory, state) {
  if (!sameJson(store.listRuns(), Object.values(state.runs))) return false;
  const analysisRunIds = [...new Set(state.model_run_order.map(id => state.model_runs[id]?.analysis_run_id))];
  if (analysisRunIds.includes(undefined)) return false;
  for (const analysisRunId of analysisRunIds) {
    const expected = state.model_run_order
      .filter(id => state.model_runs[id].analysis_run_id === analysisRunId)
      .map(id => state.model_runs[id]);
    if (!sameJson(store.listModelRuns(analysisRunId), expected)) return false;
  }
  for (const [id, snapshot] of Object.entries(state.snapshots)) {
    if (!sameJson(store.getSnapshot(id), snapshot)) return false;
  }
  const catalogue = JSON.parse(readPrivateFile(path.join(directory, FILE), 256 * 1024 * 1024,
    'PHASE1A_MIGRATION_VERIFICATION_FAILED').toString('utf8'));
  const rows = Object.fromEntries(catalogue.manifest.map(row => [row.key, row]));
  const exactKeys = (actual, expected) => sameJson(actual, expected);
  return catalogue.schema === CONTENT_ADDRESSED_STORE_SCHEMA
    && exactKeys(rows.runs.entries.map(entry => entry.key), Object.keys(state.runs))
    && exactKeys(rows.snapshots.entries.map(entry => entry.key), Object.keys(state.snapshots))
    && exactKeys(rows.model_runs.entries.map(entry => entry.key), Object.keys(state.model_runs))
    && exactKeys(rows.model_run_order.hashes, state.model_run_order
      .map(id => crypto.createHash('sha256').update(JSON.stringify(id)).digest('hex')));
}

function writeBackup(directory, bytes, maxLegacyBytes) {
  const file = path.join(directory, BACKUP);
  let descriptor;
  try {
    descriptor = fs.openSync(file, 'wx', 0o600);
    fs.writeFileSync(descriptor, bytes);
    fs.fsyncSync(descriptor);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const existing = readPrivateFile(file, maxLegacyBytes, 'PHASE1A_MIGRATION_BACKUP_UNSAFE');
    if (!existing.equals(bytes)) throw new Error('PHASE1A_MIGRATION_BACKUP_CONFLICT');
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
  fsyncDirectory(directory);
}

function installObjectDirectory(source, target) {
  if (!fs.existsSync(target)) fs.mkdirSync(target, { mode: 0o700 });
  if (!exactPrivate(fs.lstatSync(target), 'Directory', 0o700)) {
    throw new Error('PHASE1A_MIGRATION_OBJECT_DIRECTORY_UNSAFE');
  }
  for (const shard of fs.readdirSync(source)) {
    if (!/^[a-f0-9]{2}$/.test(shard)) throw new Error('PHASE1A_MIGRATION_OBJECT_INVALID');
    const sourceShard = path.join(source, shard);
    const targetShard = path.join(target, shard);
    if (!fs.existsSync(targetShard)) fs.mkdirSync(targetShard, { mode: 0o700 });
    if (!exactPrivate(fs.lstatSync(sourceShard), 'Directory', 0o700)
      || !exactPrivate(fs.lstatSync(targetShard), 'Directory', 0o700)) {
      throw new Error('PHASE1A_MIGRATION_OBJECT_DIRECTORY_UNSAFE');
    }
    for (const name of fs.readdirSync(sourceShard)) {
      if (!/^[a-f0-9]{64}\.json$/.test(name) || !name.startsWith(shard)) {
        throw new Error('PHASE1A_MIGRATION_OBJECT_INVALID');
      }
      const from = path.join(sourceShard, name);
      const to = path.join(targetShard, name);
      const sourceBytes = readPrivateFile(from, 256 * 1024 * 1024,
        'PHASE1A_MIGRATION_OBJECT_UNSAFE');
      if (crypto.createHash('sha256').update(sourceBytes).digest('hex') !== name.slice(0, 64)) {
        throw new Error('PHASE1A_MIGRATION_OBJECT_INVALID');
      }
      if (fs.existsSync(to)) {
        if (!readPrivateFile(to, 256 * 1024 * 1024,
          'PHASE1A_MIGRATION_OBJECT_UNSAFE').equals(sourceBytes)) {
          throw new Error('PHASE1A_MIGRATION_OBJECT_CONFLICT');
        }
        fs.unlinkSync(from);
      } else fs.renameSync(from, to);
    }
    fsyncDirectory(targetShard);
    fs.rmdirSync(sourceShard);
  }
  fsyncDirectory(target);
  fs.rmdirSync(source);
}

function acquireOwnedLock(file, existsCode, unsafeCode) {
  const lockId = crypto.randomUUID();
  let descriptor;
  try {
    descriptor = fs.openSync(file, 'wx', 0o600);
    fs.writeFileSync(descriptor, JSON.stringify({ lock_id: lockId, pid: process.pid }));
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fsyncDirectory(path.dirname(file));
  } catch (error) {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    if (error.code === 'EEXIST') throw new Error(existsCode);
    throw error;
  }
  return () => {
    const owner = JSON.parse(readPrivateFile(file, 4096, unsafeCode).toString('utf8'));
    if (!owner || Object.keys(owner).join('\0') !== 'lock_id\0pid'
      || owner.lock_id !== lockId || owner.pid !== process.pid) throw new Error(unsafeCode);
    fs.unlinkSync(file);
    fsyncDirectory(path.dirname(file));
  };
}

function migrateUnderOuterLock({ directory, faultInjector, maxLegacyBytes }) {
  const sourceFile = path.join(directory, FILE);
  const sourceBytes = readPrivateFile(sourceFile, maxLegacyBytes,
    'PHASE1A_MIGRATION_SOURCE_UNSAFE');
  const lockFile = path.join(directory, LOCK);
  if (fs.existsSync(lockFile)) throw new Error('PHASE1A_MIGRATION_STORE_LOCKED');
  let parsed;
  try { parsed = JSON.parse(sourceBytes.toString('utf8')); } catch {
    throw new Error('PHASE1A_MIGRATION_LEGACY_INVALID');
  }
  if (parsed.schema === CONTENT_ADDRESSED_STORE_SCHEMA) {
    const store = createFilePhase1AStore({ directory, readOnly: true });
    store.listRuns();
    return { status: 'already-migrated' };
  }
  const state = legacyState(sourceBytes);
  let lock;
  const lockId = crypto.randomUUID();
  try {
    lock = fs.openSync(lockFile, 'wx', 0o600);
    fs.writeFileSync(lock, JSON.stringify({ lock_id: lockId, pid: process.pid }));
    fs.fsyncSync(lock);
    fs.closeSync(lock);
    lock = undefined;
  } catch (error) {
    if (lock !== undefined) fs.closeSync(lock);
    if (error.code === 'EEXIST') throw new Error('PHASE1A_MIGRATION_STORE_LOCKED');
    throw error;
  }
  const staging = path.join(directory, `.phase1a-migration.${crypto.randomUUID()}`);
  try {
    faultInjector('after-source-read');
    const currentBytes = readPrivateFile(sourceFile, maxLegacyBytes,
      'PHASE1A_MIGRATION_SOURCE_UNSAFE');
    if (!currentBytes.equals(sourceBytes)) throw new Error('PHASE1A_MIGRATION_SOURCE_CHANGED');
    writeBackup(directory, sourceBytes, maxLegacyBytes);
    faultInjector('after-backup');
    fs.mkdirSync(staging, { mode: 0o700 });
    const target = createFilePhase1AStore({ directory: staging, format: 'content-addressed-v2' });
    for (const run of Object.values(state.runs)) target.putRun(run);
    for (const modelRunId of state.model_run_order) {
      if (!Object.hasOwn(state.model_runs, modelRunId)) throw new Error('PHASE1A_MIGRATION_LEGACY_INVALID');
      target.putModelRun(state.model_runs[modelRunId]);
    }
    if (Object.keys(state.model_runs).some(id => !state.model_run_order.includes(id))) {
      throw new Error('PHASE1A_MIGRATION_LEGACY_INVALID');
    }
    for (const snapshot of Object.values(state.snapshots)) target.putSnapshot(snapshot);
    if (!verifyMigratedState(target, staging, state)) {
      throw new Error('PHASE1A_MIGRATION_VERIFICATION_FAILED');
    }
    faultInjector('after-verification');
    const objects = path.join(directory, 'phase1a-objects');
    installObjectDirectory(path.join(staging, 'phase1a-objects'), objects);
    fsyncDirectory(directory);
    faultInjector('before-cutover');
    const cutoverSourceBytes = readPrivateFile(sourceFile, maxLegacyBytes,
      'PHASE1A_MIGRATION_SOURCE_UNSAFE');
    if (!cutoverSourceBytes.equals(sourceBytes)) throw new Error('PHASE1A_MIGRATION_SOURCE_CHANGED');
    const stagedCatalogue = path.join(staging, FILE);
    const cutover = path.join(directory, `.phase1a-analysis.${crypto.randomUUID()}.tmp`);
    fs.renameSync(stagedCatalogue, cutover);
    fs.renameSync(cutover, sourceFile);
    fsyncDirectory(directory);
    const reopened = createFilePhase1AStore({ directory, readOnly: true });
    if (!verifyMigratedState(reopened, directory, state)
      || !readPrivateFile(path.join(directory, BACKUP), maxLegacyBytes,
        'PHASE1A_MIGRATION_BACKUP_UNSAFE').equals(sourceBytes)) {
      throw new Error('PHASE1A_MIGRATION_VERIFICATION_FAILED');
    }
    fs.rmdirSync(staging);
    return { status: 'migrated' };
  } finally {
    try {
      const owner = JSON.parse(readPrivateFile(lockFile, 4096,
        'PHASE1A_MIGRATION_LOCK_UNSAFE').toString('utf8'));
      if (owner.lock_id === lockId) fs.unlinkSync(lockFile);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

function migratePhase1AStore({ directory, faultInjector = () => {},
  maxLegacyBytes = DEFAULT_MAX_LEGACY_BYTES } = {}) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) {
    throw new Error('PHASE1A_MIGRATION_DIRECTORY_INVALID');
  }
  if (!Number.isSafeInteger(maxLegacyBytes) || maxLegacyBytes <= 0
    || maxLegacyBytes > MAX_MAX_LEGACY_BYTES) {
    throw new Error('PHASE1A_MIGRATION_MAX_LEGACY_BYTES_INVALID');
  }
  let realDirectory;
  try { realDirectory = fs.realpathSync(directory); } catch {
    throw new Error('PHASE1A_MIGRATION_DIRECTORY_INVALID');
  }
  if (realDirectory !== directory) throw new Error('PHASE1A_MIGRATION_DIRECTORY_INVALID');
  const directoryMetadata = fs.lstatSync(directory);
  if (!exactPrivate(directoryMetadata, 'Directory', 0o700)) {
    throw new Error('PHASE1A_MIGRATION_DIRECTORY_UNSAFE');
  }
  const releaseOuterLock = acquireOwnedLock(path.join(path.dirname(directory), 'local-analysis.lock'),
    'PHASE1A_MIGRATION_OUTER_WRITER_ACTIVE', 'PHASE1A_MIGRATION_OUTER_LOCK_UNSAFE');
  try { return migrateUnderOuterLock({ directory, faultInjector, maxLegacyBytes }); }
  finally { releaseOuterLock(); }
}

function main(argv = process.argv.slice(2)) {
  if (![2, 4].includes(argv.length) || argv[0] !== '--directory'
    || (argv.length === 4 && argv[2] !== '--max-legacy-bytes')) {
    throw new Error('PHASE1A_MIGRATION_ARGUMENT_INVALID');
  }
  const result = migratePhase1AStore({ directory: argv[1],
    ...(argv.length === 4 ? { maxLegacyBytes: Number(argv[3]) } : {}) });
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

if (require.main === module) {
  try { main(); } catch (error) {
    process.stderr.write(`${/^PHASE1A_MIGRATION_[A-Z0-9_]+$/.test(error?.message || '')
      ? error.message : 'PHASE1A_MIGRATION_FAILED'}\n`);
    process.exitCode = 1;
  }
}

module.exports = { migratePhase1AStore };
