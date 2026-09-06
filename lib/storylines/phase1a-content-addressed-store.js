'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const STORE_SCHEMA = 'storylines-phase1a-content-addressed-store/2.0.0';
const LEGACY_SCHEMA = 'storylines-phase1a-store/1.0.0';
const RECORD_SCHEMA = 'storylines-phase1a-content-addressed-record/1.0.0';
const CATALOGUE_FILE = 'phase1a-analysis.json';
const OBJECT_DIRECTORY = 'phase1a-objects';
const LOCK_FILE = '.phase1a-store.lock';
const MAX_CATALOGUE_BYTES = 64 * 1024 * 1024;
const MAX_OBJECT_BYTES = 256 * 1024 * 1024;
const MAX_RECORD_FIELDS = 10_000;
const MAX_ARRAY_ITEMS = 100_000;
const MAX_REHYDRATED_RECORD_BYTES = 256 * 1024 * 1024;
const TOP_LEVEL_KEYS = Object.freeze(['schema', 'runs', 'snapshots', 'model_runs', 'model_run_order']);

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).join('\0') === keys.join('\0');
}

function ownerMatches(metadata) {
  return typeof process.getuid !== 'function' || metadata.uid === process.getuid();
}

function assertDirectory(directory, mode, code) {
  let metadata;
  try { metadata = fs.lstatSync(directory); } catch { throw new Error(code); }
  if (!metadata.isDirectory() || metadata.isSymbolicLink() || !ownerMatches(metadata)
    || (metadata.mode & 0o777) !== mode || fs.realpathSync(directory) !== directory) {
    throw new Error(code);
  }
  return metadata;
}

function readPrivateFile(file, maximum, code) {
  let before;
  let descriptor;
  try {
    before = fs.lstatSync(file);
    if (!before.isFile() || before.isSymbolicLink() || !ownerMatches(before)
      || (before.mode & 0o777) !== 0o600 || before.size > maximum) throw new Error(code);
    descriptor = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino
      || opened.size !== before.size || !ownerMatches(opened) || (opened.mode & 0o777) !== 0o600) {
      throw new Error(code);
    }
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

function parseJson(bytes, code) {
  try { return JSON.parse(bytes.toString('utf8')); } catch { throw new Error(code); }
}

function emptyCatalogue(schemaHash) {
  return { schema: STORE_SCHEMA, generation: 0, manifest: [
    { key: 'schema', kind: 'value', hash: schemaHash },
    { key: 'runs', kind: 'records', entries: [] },
    { key: 'snapshots', kind: 'records', entries: [] },
    { key: 'model_runs', kind: 'records', entries: [] },
    { key: 'model_run_order', kind: 'array', hashes: [] }
  ] };
}

function assertHash(value) {
  if (!/^[a-f0-9]{64}$/.test(value || '')) throw new Error('PHASE1A_STORE_CATALOGUE_INVALID');
}

function assertCatalogue(value) {
  if (!exactKeys(value, ['schema', 'generation', 'manifest']) || value.schema !== STORE_SCHEMA
    || !Number.isSafeInteger(value.generation) || value.generation < 0 || !Array.isArray(value.manifest)
    || value.manifest.length !== TOP_LEVEL_KEYS.length) throw new Error('PHASE1A_STORE_CATALOGUE_INVALID');
  for (let index = 0; index < TOP_LEVEL_KEYS.length; index += 1) {
    const row = value.manifest[index];
    const expectedKey = TOP_LEVEL_KEYS[index];
    if (row?.key !== expectedKey) throw new Error('PHASE1A_STORE_CATALOGUE_INVALID');
    if (expectedKey === 'schema') {
      if (!exactKeys(row, ['key', 'kind', 'hash']) || row.kind !== 'value') {
        throw new Error('PHASE1A_STORE_CATALOGUE_INVALID');
      }
      assertHash(row.hash);
    } else if (expectedKey === 'model_run_order') {
      if (!exactKeys(row, ['key', 'kind', 'hashes']) || row.kind !== 'array'
        || !Array.isArray(row.hashes)) throw new Error('PHASE1A_STORE_CATALOGUE_INVALID');
      row.hashes.forEach(assertHash);
    } else {
      if (!exactKeys(row, ['key', 'kind', 'entries']) || row.kind !== 'records'
        || !Array.isArray(row.entries)) throw new Error('PHASE1A_STORE_CATALOGUE_INVALID');
      const keys = new Set();
      for (const entry of row.entries) {
        const entryKeys = expectedKey === 'runs' ? ['key', 'idempotency_key', 'hash']
          : expectedKey === 'model_runs' ? ['key', 'analysis_run_id', 'hash'] : ['key', 'hash'];
        if (!exactKeys(entry, entryKeys) || typeof entry.key !== 'string' || keys.has(entry.key)
          || (expectedKey === 'runs' && typeof entry.idempotency_key !== 'string')
          || (expectedKey === 'model_runs' && typeof entry.analysis_run_id !== 'string')) {
          throw new Error('PHASE1A_STORE_CATALOGUE_INVALID');
        }
        keys.add(entry.key);
        assertHash(entry.hash);
      }
    }
  }
  return value;
}

function createContentAddressedPhase1AStore({ directory, readOnly = false, create = false,
  faultInjector = () => {} }) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)
    || path.resolve(directory) !== directory) {
    throw new TypeError('PHASE1A_STORE_DIRECTORY_REQUIRED');
  }
  if (fs.existsSync(directory)) {
    if (fs.lstatSync(directory).isSymbolicLink()) throw new Error('PHASE1A_STORE_READ_UNSAFE');
    directory = fs.realpathSync(directory);
  } else {
    const parent = fs.realpathSync(path.dirname(directory));
    directory = path.join(parent, path.basename(directory));
  }
  const catalogueFile = path.join(directory, CATALOGUE_FILE);
  const objectDirectory = path.join(directory, OBJECT_DIRECTORY);
  const lockFile = path.join(directory, LOCK_FILE);
  if (create) {
    if (!fs.existsSync(directory)) fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    assertDirectory(directory, 0o700, 'PHASE1A_STORE_WRITE_UNSAFE');
    fs.mkdirSync(objectDirectory, { mode: 0o700 });
    const schemaBytes = Buffer.from(JSON.stringify(LEGACY_SCHEMA));
    const schemaHash = sha256(schemaBytes);
    const schemaShard = path.join(objectDirectory, schemaHash.slice(0, 2));
    fs.mkdirSync(schemaShard, { mode: 0o700 });
    const schemaDescriptor = fs.openSync(path.join(schemaShard, `${schemaHash}.json`), 'wx', 0o600);
    try {
      fs.writeFileSync(schemaDescriptor, schemaBytes);
      fs.fsyncSync(schemaDescriptor);
    } finally { fs.closeSync(schemaDescriptor); }
    for (const durableDirectory of [schemaShard, objectDirectory]) {
      const descriptor = fs.openSync(durableDirectory, 'r');
      try { fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
    }
    const catalogueDescriptor = fs.openSync(catalogueFile, 'wx', 0o600);
    try {
      fs.writeFileSync(catalogueDescriptor, `${JSON.stringify(emptyCatalogue(schemaHash))}\n`);
      fs.fsyncSync(catalogueDescriptor);
    } finally { fs.closeSync(catalogueDescriptor); }
    const directoryDescriptor = fs.openSync(directory, 'r');
    try { fs.fsyncSync(directoryDescriptor); } finally { fs.closeSync(directoryDescriptor); }
  }

  function readCatalogue() {
    assertDirectory(directory, 0o700, 'PHASE1A_STORE_READ_UNSAFE');
    assertDirectory(objectDirectory, 0o700, 'PHASE1A_STORE_READ_UNSAFE');
    return assertCatalogue(parseJson(readPrivateFile(catalogueFile, MAX_CATALOGUE_BYTES,
      'PHASE1A_STORE_READ_UNSAFE'), 'PHASE1A_STORE_READ_INVALID'));
  }

  function objectPath(hash) {
    assertHash(hash);
    return path.join(objectDirectory, hash.slice(0, 2), `${hash}.json`);
  }

  function readObjectBytes(hash) {
    const shard = path.join(objectDirectory, hash.slice(0, 2));
    assertDirectory(shard, 0o700, 'PHASE1A_STORE_OBJECT_UNSAFE');
    const bytes = readPrivateFile(objectPath(hash), MAX_OBJECT_BYTES, 'PHASE1A_STORE_OBJECT_UNSAFE');
    if (sha256(bytes) !== hash) throw new Error('PHASE1A_STORE_OBJECT_HASH_MISMATCH');
    return bytes;
  }

  function readObject(hash) {
    return parseJson(readObjectBytes(hash), 'PHASE1A_STORE_OBJECT_INVALID');
  }

  function writeObject(value) {
    const bytes = Buffer.from(JSON.stringify(value));
    if (bytes.length > MAX_OBJECT_BYTES) throw new Error('PHASE1A_STORE_OBJECT_SIZE_EXCEEDED');
    const hash = sha256(bytes);
    const shard = path.join(objectDirectory, hash.slice(0, 2));
    try { fs.mkdirSync(shard, { mode: 0o700 }); } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    assertDirectory(shard, 0o700, 'PHASE1A_STORE_OBJECT_UNSAFE');
    const file = objectPath(hash);
    let descriptor;
    try {
      descriptor = fs.openSync(file, 'wx', 0o600);
      fs.writeFileSync(descriptor, bytes);
      fs.fsyncSync(descriptor);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const existing = readObjectBytes(hash);
      if (!existing.equals(bytes)) throw new Error('PHASE1A_STORE_OBJECT_HASH_COLLISION');
    } finally {
      if (descriptor !== undefined) fs.closeSync(descriptor);
    }
    const shardDescriptor = fs.openSync(shard, 'r');
    try { fs.fsyncSync(shardDescriptor); } finally { fs.closeSync(shardDescriptor); }
    const objectDirectoryDescriptor = fs.openSync(objectDirectory, 'r');
    try { fs.fsyncSync(objectDirectoryDescriptor); } finally { fs.closeSync(objectDirectoryDescriptor); }
    return hash;
  }

  function encodeRecord(record) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw new Error('PHASE1A_STORE_RECORD_INVALID');
    }
    const fields = Object.entries(record);
    if (fields.length > MAX_RECORD_FIELDS) throw new Error('PHASE1A_STORE_REHYDRATION_LIMIT_EXCEEDED');
    let reconstructedBytes = 0;
    const entries = fields.map(([key, value]) => {
      if (Array.isArray(value)) {
        if (value.length > MAX_ARRAY_ITEMS) throw new Error('PHASE1A_STORE_REHYDRATION_LIMIT_EXCEEDED');
        const hashes = value.map(item => {
          reconstructedBytes += Buffer.byteLength(JSON.stringify(item));
          if (reconstructedBytes > MAX_REHYDRATED_RECORD_BYTES) {
            throw new Error('PHASE1A_STORE_REHYDRATION_LIMIT_EXCEEDED');
          }
          return writeObject(item);
        });
        return { key, kind: 'array', hashes };
      }
      reconstructedBytes += Buffer.byteLength(JSON.stringify(value));
      if (reconstructedBytes > MAX_REHYDRATED_RECORD_BYTES) {
        throw new Error('PHASE1A_STORE_REHYDRATION_LIMIT_EXCEEDED');
      }
      return { key, kind: 'value', hash: writeObject(value) };
    });
    return writeObject({ schema: RECORD_SCHEMA, kind: 'object', entries });
  }

  function decodeRecord(hash, budget = { bytes: 0 }) {
    const manifestBytes = readObjectBytes(hash);
    budget.bytes += manifestBytes.length;
    if (budget.bytes > MAX_REHYDRATED_RECORD_BYTES) {
      throw new Error('PHASE1A_STORE_REHYDRATION_LIMIT_EXCEEDED');
    }
    const manifest = parseJson(manifestBytes, 'PHASE1A_STORE_OBJECT_INVALID');
    if (!exactKeys(manifest, ['schema', 'kind', 'entries']) || manifest.schema !== RECORD_SCHEMA
      || manifest.kind !== 'object' || !Array.isArray(manifest.entries)
      || manifest.entries.length > MAX_RECORD_FIELDS) {
      throw new Error('PHASE1A_STORE_RECORD_INVALID');
    }
    const result = {};
    function readBounded(hashValue) {
      const bytes = readObjectBytes(hashValue);
      budget.bytes += bytes.length;
      if (budget.bytes > MAX_REHYDRATED_RECORD_BYTES) {
        throw new Error('PHASE1A_STORE_REHYDRATION_LIMIT_EXCEEDED');
      }
      return parseJson(bytes, 'PHASE1A_STORE_OBJECT_INVALID');
    }
    for (const entry of manifest.entries) {
      if (Object.hasOwn(result, entry?.key) || typeof entry?.key !== 'string') {
        throw new Error('PHASE1A_STORE_RECORD_INVALID');
      }
      if (entry.kind === 'value' && exactKeys(entry, ['key', 'kind', 'hash'])) {
        Object.defineProperty(result, entry.key, { value: readBounded(entry.hash),
          enumerable: true, configurable: true, writable: true });
      } else if (entry.kind === 'array' && exactKeys(entry, ['key', 'kind', 'hashes'])
        && Array.isArray(entry.hashes) && entry.hashes.length <= MAX_ARRAY_ITEMS) {
        Object.defineProperty(result, entry.key, { value: entry.hashes.map(readBounded),
          enumerable: true, configurable: true, writable: true });
      } else throw new Error('PHASE1A_STORE_RECORD_INVALID');
    }
    return result;
  }

  function manifestRow(catalogue, key) {
    return catalogue.manifest[TOP_LEVEL_KEYS.indexOf(key)];
  }

  function validatedModelOrder(catalogue) {
    const entries = manifestRow(catalogue, 'model_runs').entries;
    const known = new Set(entries.map(entry => entry.key));
    const hashes = manifestRow(catalogue, 'model_run_order').hashes;
    if (hashes.length !== entries.length) {
      throw new Error('PHASE1A_STORE_CATALOGUE_INVALID');
    }
    const order = [];
    const seen = new Set();
    let reconstructedBytes = 0;
    for (const hash of hashes) {
      const bytes = readObjectBytes(hash);
      reconstructedBytes += bytes.length;
      if (reconstructedBytes > MAX_REHYDRATED_RECORD_BYTES) {
        throw new Error('PHASE1A_STORE_REHYDRATION_LIMIT_EXCEEDED');
      }
      const id = parseJson(bytes, 'PHASE1A_STORE_OBJECT_INVALID');
      if (typeof id !== 'string' || seen.has(id) || !known.has(id)) {
        throw new Error('PHASE1A_STORE_CATALOGUE_INVALID');
      }
      seen.add(id);
      order.push(id);
    }
    return order;
  }

  function withLock(operation) {
    if (readOnly) throw new Error('PHASE1A_STORE_READ_ONLY');
    let descriptor;
    const lockId = crypto.randomUUID();
    try {
      descriptor = fs.openSync(lockFile, 'wx', 0o600);
      fs.writeFileSync(descriptor, JSON.stringify({ lock_id: lockId, pid: process.pid }));
      fs.fsyncSync(descriptor);
      fs.closeSync(descriptor);
      descriptor = undefined;
    } catch (error) {
      if (descriptor !== undefined) fs.closeSync(descriptor);
      if (error.code === 'EEXIST') throw new Error('PHASE1A_STORE_LOCK_EXISTS');
      throw error;
    }
    try { return operation(readCatalogue()); }
    finally {
      try {
        const metadata = fs.lstatSync(lockFile);
        const owner = parseJson(readPrivateFile(lockFile, 4096, 'PHASE1A_STORE_LOCK_UNSAFE'),
          'PHASE1A_STORE_LOCK_UNSAFE');
        if (metadata.isFile() && owner.lock_id === lockId) fs.unlinkSync(lockFile);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }

  function commit(catalogue) {
    const next = clone(catalogue);
    next.generation += 1;
    const bytes = Buffer.from(`${JSON.stringify(next)}\n`);
    if (bytes.length > MAX_CATALOGUE_BYTES) throw new Error('PHASE1A_STORE_CATALOGUE_SIZE_EXCEEDED');
    const temporary = path.join(directory, `.phase1a-analysis.${process.pid}.${crypto.randomUUID()}.tmp`);
    let descriptor;
    try {
      descriptor = fs.openSync(temporary, 'wx', 0o600);
      fs.writeFileSync(descriptor, bytes);
      fs.fsyncSync(descriptor);
      fs.closeSync(descriptor);
      descriptor = undefined;
      faultInjector('before-catalogue-rename');
      fs.renameSync(temporary, catalogueFile);
      const directoryDescriptor = fs.openSync(directory, 'r');
      try { fs.fsyncSync(directoryDescriptor); } finally { fs.closeSync(directoryDescriptor); }
      faultInjector('after-catalogue-rename');
    } finally {
      if (descriptor !== undefined) fs.closeSync(descriptor);
      try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }

  function findEntry(catalogue, collection, id) {
    return manifestRow(catalogue, collection).entries.find(entry => entry.key === id) || null;
  }

  function putRecord(collection, id, record, collisionCode) {
    if (typeof id !== 'string') throw new Error('PHASE1A_STORE_RECORD_INVALID');
    return withLock(catalogue => {
      const row = manifestRow(catalogue, collection);
      const prior = row.entries.find(entry => entry.key === id);
      if (prior) {
        if (JSON.stringify(decodeRecord(prior.hash)) !== JSON.stringify(record)) throw new Error(collisionCode);
        return;
      }
      row.entries.push({ key: id, hash: encodeRecord(record) });
      commit(catalogue);
    });
  }

  function getRecord(collection, id) {
    const entry = findEntry(readCatalogue(), collection, id);
    if (!entry) return null;
    const record = decodeRecord(entry.hash);
    const identityField = collection === 'runs' ? 'analysis_run_id'
      : collection === 'snapshots' ? 'analysis_snapshot_id' : 'model_run_id';
    if (record[identityField] !== id) throw new Error('PHASE1A_STORE_RECORD_IDENTITY_MISMATCH');
    if (collection === 'runs' && record.idempotency_key !== entry.idempotency_key) {
      throw new Error('PHASE1A_STORE_RECORD_IDENTITY_MISMATCH');
    }
    if (collection === 'model_runs' && record.analysis_run_id !== entry.analysis_run_id) {
      throw new Error('PHASE1A_STORE_RECORD_IDENTITY_MISMATCH');
    }
    return clone(record);
  }

  function assertEntryRecord(collection, entry, record) {
    const identityField = collection === 'runs' ? 'analysis_run_id'
      : collection === 'snapshots' ? 'analysis_snapshot_id' : 'model_run_id';
    if (record[identityField] !== entry.key
      || (collection === 'runs' && record.idempotency_key !== entry.idempotency_key)
      || (collection === 'model_runs' && record.analysis_run_id !== entry.analysis_run_id)) {
      throw new Error('PHASE1A_STORE_RECORD_IDENTITY_MISMATCH');
    }
    return record;
  }

  function exportLegacyState() {
    const catalogue = readCatalogue();
    validatedModelOrder(catalogue);
    const result = {};
    const budget = { bytes: 0 };
    for (const row of catalogue.manifest) {
      if (row.kind === 'value') result[row.key] = readObject(row.hash);
      else if (row.kind === 'records') result[row.key] = Object.fromEntries(
        row.entries.map(entry => [entry.key,
          assertEntryRecord(row.key, entry, decodeRecord(entry.hash, budget))]));
      else result[row.key] = row.hashes.map(readObject);
    }
    if (result.schema !== LEGACY_SCHEMA) throw new Error('PHASE1A_STORE_SCHEMA_MISMATCH');
    return clone(result);
  }

  return {
    listRuns() {
      const row = manifestRow(readCatalogue(), 'runs');
      const budget = { bytes: 0 };
      return row.entries.map(entry => {
        const record = decodeRecord(entry.hash, budget);
        return clone(assertEntryRecord('runs', entry, record));
      });
    },
    findRunByIdempotencyKey(key) {
      const catalogue = readCatalogue();
      const entries = manifestRow(catalogue, 'runs').entries
        .filter(entry => entry.idempotency_key === key);
      if (entries.length > 1) throw new Error('PHASE1A_STORE_RECORD_IDENTITY_MISMATCH');
      return entries.length === 0 ? null : getRecord('runs', entries[0].key);
    },
    getRun(id) { return getRecord('runs', id); },
    putRun(run) {
      if (typeof run?.analysis_run_id !== 'string' || typeof run.idempotency_key !== 'string') {
        throw new Error('PHASE1A_STORE_RECORD_INVALID');
      }
      withLock(catalogue => {
        if (findEntry(catalogue, 'runs', run.analysis_run_id)) {
          throw new Error('ANALYSIS_RUN_ALREADY_EXISTS');
        }
        manifestRow(catalogue, 'runs').entries.push({ key: run.analysis_run_id,
          idempotency_key: run.idempotency_key, hash: encodeRecord(clone(run)) });
        commit(catalogue);
      });
    },
    updateRun(id, expectedStatus, patch) {
      withLock(catalogue => {
        const entry = findEntry(catalogue, 'runs', id);
        if (!entry) throw new Error(`UNKNOWN_ANALYSIS_RUN:${id}`);
        const current = decodeRecord(entry.hash);
        if (current.status !== expectedStatus) {
          throw new Error(`ANALYSIS_RUN_STATUS_CONFLICT:${expectedStatus}:${current.status}`);
        }
        const updated = { ...current, ...clone(patch) };
        if (typeof updated.idempotency_key !== 'string') throw new Error('PHASE1A_STORE_RECORD_INVALID');
        entry.idempotency_key = updated.idempotency_key;
        entry.hash = encodeRecord(updated);
        commit(catalogue);
      });
    },
    putModelRun(record) {
      if (typeof record?.model_run_id !== 'string' || typeof record.analysis_run_id !== 'string') {
        throw new Error('PHASE1A_STORE_RECORD_INVALID');
      }
      withLock(catalogue => {
        const prior = findEntry(catalogue, 'model_runs', record.model_run_id);
        if (prior) {
          if (JSON.stringify(decodeRecord(prior.hash)) !== JSON.stringify(record)) {
            throw new Error('MODEL_RUN_ID_COLLISION');
          }
          return;
        }
        manifestRow(catalogue, 'model_runs').entries.push({ key: record.model_run_id,
          analysis_run_id: record.analysis_run_id, hash: encodeRecord(clone(record)) });
        manifestRow(catalogue, 'model_run_order').hashes.push(writeObject(record.model_run_id));
        commit(catalogue);
      });
    },
    listModelRuns(analysisRunId) {
      const catalogue = readCatalogue();
      const records = new Map(manifestRow(catalogue, 'model_runs').entries
        .filter(entry => entry.analysis_run_id === analysisRunId)
        .map(entry => [entry.key, entry.hash]));
      const budget = { bytes: 0 };
      return validatedModelOrder(catalogue)
        .filter(id => records.has(id)).map(id => {
          const record = decodeRecord(records.get(id), budget);
          if (record.model_run_id !== id || record.analysis_run_id !== analysisRunId) {
            throw new Error('PHASE1A_STORE_RECORD_IDENTITY_MISMATCH');
          }
          return clone(record);
        });
    },
    putSnapshot(snapshot) {
      if (typeof snapshot?.analysis_snapshot_id !== 'string') {
        throw new Error('PHASE1A_STORE_RECORD_INVALID');
      }
      putRecord('snapshots', snapshot.analysis_snapshot_id, clone(snapshot),
        'ANALYSIS_SNAPSHOT_ID_COLLISION');
    },
    getSnapshot(id) { return getRecord('snapshots', id); },
    exportLegacyState
  };
}

module.exports = { CATALOGUE_FILE, LEGACY_SCHEMA, OBJECT_DIRECTORY, STORE_SCHEMA,
  createContentAddressedPhase1AStore };
