const fs = require('node:fs');
const path = require('node:path');
const { STORE_SCHEMA: CONTENT_ADDRESSED_STORE_SCHEMA, createContentAddressedPhase1AStore }
  = require('./phase1a-content-addressed-store');

const STORE_SCHEMA = 'storylines-phase1a-store/1.0.0';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function emptyState() {
  return { schema: STORE_SCHEMA, runs: {}, snapshots: {}, model_runs: {}, model_run_order: [] };
}

function createStore(readState, writeState) {
  function state() {
    const value = readState();
    if (!value || value.schema !== STORE_SCHEMA) throw new Error('PHASE1A_STORE_SCHEMA_MISMATCH');
    return value;
  }
  return {
    listRuns() {
      return Object.values(state().runs).map(clone);
    },
    findRunByIdempotencyKey(key) {
      return clone(Object.values(state().runs).find((run) => run.idempotency_key === key) || null);
    },
    getRun(id) {
      return clone(state().runs[id] || null);
    },
    putRun(run) {
      const next = state();
      if (next.runs[run.analysis_run_id]) throw new Error('ANALYSIS_RUN_ALREADY_EXISTS');
      next.runs[run.analysis_run_id] = clone(run);
      writeState(next);
    },
    updateRun(id, expectedStatus, patch) {
      const next = state();
      const current = next.runs[id];
      if (!current) throw new Error(`UNKNOWN_ANALYSIS_RUN:${id}`);
      if (current.status !== expectedStatus) throw new Error(`ANALYSIS_RUN_STATUS_CONFLICT:${expectedStatus}:${current.status}`);
      next.runs[id] = clone({ ...current, ...patch });
      writeState(next);
    },
    putModelRun(record) {
      const next = state();
      const prior = next.model_runs[record.model_run_id];
      if (prior && JSON.stringify(prior) !== JSON.stringify(record)) throw new Error('MODEL_RUN_ID_COLLISION');
      if (!prior) {
        next.model_runs[record.model_run_id] = clone(record);
        next.model_run_order.push(record.model_run_id);
        writeState(next);
      }
    },
    listModelRuns(analysisRunId) {
      const current = state();
      return current.model_run_order
        .map((id) => current.model_runs[id])
        .filter((record) => record.analysis_run_id === analysisRunId)
        .map(clone);
    },
    putSnapshot(snapshot) {
      const next = state();
      const prior = next.snapshots[snapshot.analysis_snapshot_id];
      if (prior && JSON.stringify(prior) !== JSON.stringify(snapshot)) throw new Error('ANALYSIS_SNAPSHOT_ID_COLLISION');
      if (!prior) {
        next.snapshots[snapshot.analysis_snapshot_id] = clone(snapshot);
        writeState(next);
      }
    },
    getSnapshot(id) {
      return clone(state().snapshots[id] || null);
    }
  };
}

function createMemoryPhase1AStore() {
  let current = emptyState();
  return createStore(() => clone(current), (next) => { current = clone(next); });
}

function readDetectedSchema(file, metadata) {
  let descriptor;
  try {
    descriptor = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)
      | fs.constants.O_NONBLOCK);
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.dev !== metadata.dev || opened.ino !== metadata.ino
      || opened.size !== metadata.size) throw new Error('PHASE1A_STORE_READ_UNSAFE');
    return JSON.parse(fs.readFileSync(descriptor, 'utf8')).schema;
  } catch (error) {
    if (error?.message === 'PHASE1A_STORE_READ_UNSAFE') throw error;
    throw new Error('PHASE1A_STORE_READ_INVALID');
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
}

function createFilePhase1AStore({ directory, readOnly = false, format } = {}) {
  if (typeof directory !== 'string' || directory.length === 0) throw new TypeError('PHASE1A_STORE_DIRECTORY_REQUIRED');
  if (format !== undefined && !['legacy-v1', 'content-addressed-v2'].includes(format)) {
    throw new Error('PHASE1A_STORE_FORMAT_INVALID');
  }
  const file = path.join(directory, 'phase1a-analysis.json');
  let exists = false;
  let existingSchema = null;
  try {
    const metadata = fs.lstatSync(file);
    exists = true;
    if (!metadata.isFile() || metadata.isSymbolicLink()) throw new Error('PHASE1A_STORE_READ_UNSAFE');
    if (metadata.size <= 64 * 1024 * 1024) {
      existingSchema = readDetectedSchema(file, metadata);
    } else existingSchema = STORE_SCHEMA;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (exists && existingSchema !== CONTENT_ADDRESSED_STORE_SCHEMA && existingSchema !== STORE_SCHEMA) {
    throw new Error('PHASE1A_STORE_SCHEMA_MISMATCH');
  }
  if (exists && format === 'content-addressed-v2' && existingSchema !== CONTENT_ADDRESSED_STORE_SCHEMA) {
    throw new Error('PHASE1A_STORE_SCHEMA_MISMATCH');
  }
  if (exists && format === 'legacy-v1' && existingSchema !== STORE_SCHEMA) {
    throw new Error('PHASE1A_STORE_SCHEMA_MISMATCH');
  }
  if (existingSchema === CONTENT_ADDRESSED_STORE_SCHEMA || (!exists && format !== 'legacy-v1')) {
    return createContentAddressedPhase1AStore({ directory, readOnly,
      create: !exists && !readOnly });
  }
  if (!readOnly) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (!fs.existsSync(file)) fs.writeFileSync(file, `${JSON.stringify(emptyState())}\n`, { flag: 'wx', mode: 0o600 });
  }
  function readState() {
    if (readOnly) {
      const parent = fs.lstatSync(directory);
      const metadata = fs.lstatSync(file);
      if (!parent.isDirectory() || parent.isSymbolicLink() || !metadata.isFile()
        || metadata.isSymbolicLink() || metadata.size > 256 * 1024 * 1024) {
        throw new Error('PHASE1A_STORE_READ_UNSAFE');
      }
      const descriptor = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      try {
        const opened = fs.fstatSync(descriptor);
        if (!opened.isFile() || opened.dev !== metadata.dev || opened.ino !== metadata.ino) {
          throw new Error('PHASE1A_STORE_READ_CHANGED');
        }
        try {
          return JSON.parse(fs.readFileSync(descriptor, 'utf8'));
        } catch {
          throw new Error('PHASE1A_STORE_READ_INVALID');
        }
      } finally {
        fs.closeSync(descriptor);
      }
    }
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  function writeState(next) {
    if (readOnly) throw new Error('PHASE1A_STORE_READ_ONLY');
    const temporary = path.join(directory, `.phase1a-analysis.${process.pid}.${Date.now()}.tmp`);
    fs.writeFileSync(temporary, `${JSON.stringify(next)}\n`, { flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, file);
  }
  return createStore(readState, writeState);
}

module.exports = {
  STORE_SCHEMA,
  CONTENT_ADDRESSED_STORE_SCHEMA,
  createFilePhase1AStore,
  createMemoryPhase1AStore
};
