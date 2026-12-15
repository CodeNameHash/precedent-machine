const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const STORE_SCHEMA = 'storylines-process-reference-followup-store/1.0.0';
const FILE_NAME = 'process-reference-followup.json';
const MAX_STORE_BYTES = 64 * 1024 * 1024;
const LOCK_SCHEMA = 'storylines-process-reference-followup-lock/1.0.0';
const IMMUTABLE_RUN_FIELDS = Object.freeze(['runner_version', 'contract_version',
  'provider_output_contract_version', 'provider_output_contract_digest',
  'base_analysis_snapshot_id', 'base_analysis_snapshot_digest', 'candidate_source_audit_id',
  'candidate_source_audit_digest', 'limits', 'provider_identity', 'created_at']);

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function emptyState() {
  return { schema: STORE_SCHEMA, runs: {}, model_runs: {}, model_run_order: [], bundles: {} };
}

function validateState(state) {
  if (!state || state.schema !== STORE_SCHEMA || !state.runs || !state.model_runs
    || !Array.isArray(state.model_run_order) || !state.bundles) {
    throw new Error('REFERENCE_FOLLOWUP_STORE_SCHEMA_MISMATCH');
  }
  const order = state.model_run_order;
  if (new Set(order).size !== order.length
    || Object.entries(state.runs).some(([id, row]) => row?.reference_followup_run_id !== id)
    || Object.entries(state.model_runs).some(([id, row]) => row?.model_run_id !== id
      || !state.runs[row.reference_followup_run_id])
    || order.some(id => !state.model_runs[id])
    || Object.keys(state.model_runs).some(id => !order.includes(id))
    || Object.entries(state.bundles).some(([id, row]) => row?.process_reference_followup_id !== id)) {
    throw new Error('REFERENCE_FOLLOWUP_STORE_STATE_INVALID');
  }
  return state;
}

function createStore(readState, mutateState) {
  const read = () => clone(validateState(readState()));
  return {
    listRuns() { return Object.values(read().runs); },
    findRunByIdempotencyKey(key) {
      return clone(Object.values(read().runs).find(row => row.idempotency_key === key) || null);
    },
    getRun(id) { return clone(read().runs[id] || null); },
    putRun(run) {
      mutateState(state => {
        if (state.runs[run.reference_followup_run_id]) throw new Error('REFERENCE_FOLLOWUP_RUN_ALREADY_EXISTS');
        if (Object.values(state.runs).some(row => row.idempotency_key === run.idempotency_key)) {
          throw new Error('REFERENCE_FOLLOWUP_IDEMPOTENCY_KEY_ALREADY_EXISTS');
        }
        state.runs[run.reference_followup_run_id] = clone(run);
      });
    },
    updateRun(id, expectedVersion, patch) {
      let result;
      mutateState(state => {
        const current = state.runs[id];
        if (!current) throw new Error(`UNKNOWN_REFERENCE_FOLLOWUP_RUN:${id}`);
        if (current.version !== expectedVersion) {
          throw new Error(`REFERENCE_FOLLOWUP_RUN_VERSION_CONFLICT:${expectedVersion}:${current.version}`);
        }
        if (IMMUTABLE_RUN_FIELDS.some(field => Object.hasOwn(patch, field)
          && JSON.stringify(patch[field]) !== JSON.stringify(current[field]))) {
          throw new Error('REFERENCE_FOLLOWUP_RUN_BINDING_IMMUTABLE');
        }
        result = clone({ ...current, ...patch,
          reference_followup_run_id: current.reference_followup_run_id,
          idempotency_key: current.idempotency_key, version: current.version + 1 });
        state.runs[id] = result;
      });
      return clone(result);
    },
    putModelRun(record) {
      mutateState(state => {
        const prior = state.model_runs[record.model_run_id];
        if (prior && JSON.stringify(prior) !== JSON.stringify(record)) {
          throw new Error('REFERENCE_FOLLOWUP_MODEL_RUN_ID_COLLISION');
        }
        if (!prior) {
          state.model_runs[record.model_run_id] = clone(record);
          state.model_run_order.push(record.model_run_id);
        }
      });
    },
    listModelRuns(runId) {
      const state = read();
      return state.model_run_order.map(id => state.model_runs[id])
        .filter(row => row.reference_followup_run_id === runId).map(clone);
    },
    putBundle(bundle) {
      mutateState(state => {
        const prior = state.bundles[bundle.process_reference_followup_id];
        if (prior && JSON.stringify(prior) !== JSON.stringify(bundle)) {
          throw new Error('PROCESS_REFERENCE_FOLLOWUP_ID_COLLISION');
        }
        if (!prior) state.bundles[bundle.process_reference_followup_id] = clone(bundle);
      });
    },
    getBundle(id) { return clone(read().bundles[id] || null); }
  };
}

function createMemoryProcessReferenceFollowupStore() {
  let state = emptyState();
  return createStore(() => state, mutation => {
    const next = clone(state);
    mutation(next);
    state = next;
  });
}

function assertSafeFile(directory, file, maxStoreBytes) {
  if (!path.isAbsolute(directory)) throw new Error('REFERENCE_FOLLOWUP_STORE_PATH_UNSAFE');
  const parent = fs.lstatSync(directory);
  if (!parent.isDirectory() || parent.isSymbolicLink() || fs.realpathSync(directory) !== directory) {
    throw new Error('REFERENCE_FOLLOWUP_STORE_PATH_UNSAFE');
  }
  if (fs.existsSync(file)) {
    const metadata = fs.lstatSync(file);
    if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > maxStoreBytes) {
      throw new Error('REFERENCE_FOLLOWUP_STORE_PATH_UNSAFE');
    }
  }
}

function readLock(lock) {
  const metadata = fs.lstatSync(lock);
  if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > 1024
    || (metadata.mode & 0o077) !== 0) throw new Error('REFERENCE_FOLLOWUP_STORE_LOCK_UNSAFE');
  const descriptor = fs.openSync(lock, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const opened = fs.fstatSync(descriptor);
    if (opened.dev !== metadata.dev || opened.ino !== metadata.ino) {
      throw new Error('REFERENCE_FOLLOWUP_STORE_LOCK_UNSAFE');
    }
    const owner = JSON.parse(fs.readFileSync(descriptor, 'utf8'));
    if (Object.keys(owner).sort().join(',') !== 'owner_pid,owner_token,schema'
      || owner.schema !== LOCK_SCHEMA || !Number.isSafeInteger(owner.owner_pid)
      || owner.owner_pid <= 0 || typeof owner.owner_token !== 'string'
      || !/^[a-f0-9-]{36}$/.test(owner.owner_token)) {
      throw new Error('REFERENCE_FOLLOWUP_STORE_LOCK_UNSAFE');
    }
    return { owner, dev: opened.dev, ino: opened.ino };
  } catch (error) {
    if (error.message === 'REFERENCE_FOLLOWUP_STORE_LOCK_UNSAFE') throw error;
    throw new Error('REFERENCE_FOLLOWUP_STORE_LOCK_UNSAFE');
  } finally { fs.closeSync(descriptor); }
}

function ownerIsDead(owner) {
  try { process.kill(owner.owner_pid, 0); return false; } catch (error) {
    if (error.code === 'ESRCH') return true;
    if (error.code === 'EPERM') return false;
    throw new Error('REFERENCE_FOLLOWUP_STORE_LOCK_UNSAFE');
  }
}

function recoverDeadLock(lock) {
  const observed = readLock(lock);
  if (!ownerIsDead(observed.owner)) return false;
  const current = fs.lstatSync(lock);
  if (current.dev !== observed.dev || current.ino !== observed.ino) return false;
  const confirmed = readLock(lock);
  if (confirmed.dev !== observed.dev || confirmed.ino !== observed.ino
    || JSON.stringify(confirmed.owner) !== JSON.stringify(observed.owner)) return false;
  fs.unlinkSync(lock);
  return true;
}

function acquireLock(directory, lock) {
  const owner = { schema: LOCK_SCHEMA, owner_pid: process.pid, owner_token: crypto.randomUUID() };
  const claim = path.join(directory, `.${FILE_NAME}.lock.${owner.owner_token}.owner`);
  const descriptor = fs.openSync(claim, fs.constants.O_WRONLY | fs.constants.O_CREAT
    | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
  try {
    fs.writeFileSync(descriptor, `${JSON.stringify(owner)}\n`);
    fs.fsyncSync(descriptor);
  } finally { fs.closeSync(descriptor); }
  try {
    try { fs.linkSync(claim, lock); } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (!recoverDeadLock(lock)) throw new Error('REFERENCE_FOLLOWUP_STORE_WRITE_CONFLICT');
      fs.linkSync(claim, lock);
    }
  } catch (error) {
    if (error.message === 'REFERENCE_FOLLOWUP_STORE_WRITE_CONFLICT') throw error;
    throw new Error('REFERENCE_FOLLOWUP_STORE_WRITE_CONFLICT');
  } finally { try { fs.unlinkSync(claim); } catch {} }
  return owner;
}

function releaseLock(lock, owner) {
  try {
    const current = readLock(lock);
    if (JSON.stringify(current.owner) === JSON.stringify(owner)) fs.unlinkSync(lock);
  } catch {}
}

function createFileProcessReferenceFollowupStore({ directory, readOnly = false,
  maxStoreBytes = MAX_STORE_BYTES }) {
  if (typeof directory !== 'string' || directory.length === 0) {
    throw new TypeError('REFERENCE_FOLLOWUP_STORE_DIRECTORY_REQUIRED');
  }
  if (!Number.isSafeInteger(maxStoreBytes) || maxStoreBytes <= 0 || maxStoreBytes > MAX_STORE_BYTES) {
    throw new TypeError('REFERENCE_FOLLOWUP_STORE_SIZE_LIMIT_INVALID');
  }
  const file = path.join(directory, FILE_NAME);
  const lock = path.join(directory, `.${FILE_NAME}.lock`);
  assertSafeFile(directory, file, maxStoreBytes);
  if (!fs.existsSync(file) && readOnly) throw new Error('REFERENCE_FOLLOWUP_STORE_NOT_FOUND');
  if (!fs.existsSync(file)) {
    const owner = acquireLock(directory, lock);
    try {
      if (!fs.existsSync(file)) {
        const initialState = `${JSON.stringify(emptyState())}\n`;
        if (Buffer.byteLength(initialState, 'utf8') > maxStoreBytes) {
          throw new Error('REFERENCE_FOLLOWUP_STORE_SIZE_LIMIT_EXCEEDED');
        }
        const output = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT
          | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
        try {
          fs.writeFileSync(output, initialState);
          fs.fsyncSync(output);
        } finally { fs.closeSync(output); }
        const parent = fs.openSync(directory, fs.constants.O_RDONLY);
        try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
      }
    } finally {
      releaseLock(lock, owner);
    }
  }
  function readState() {
    assertSafeFile(directory, file, maxStoreBytes);
    const metadata = fs.lstatSync(file);
    const descriptor = fs.openSync(file, fs.constants.O_RDONLY
      | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const opened = fs.fstatSync(descriptor);
      if (!opened.isFile() || opened.size > maxStoreBytes
        || opened.dev !== metadata.dev || opened.ino !== metadata.ino) {
        throw new Error('REFERENCE_FOLLOWUP_STORE_PATH_UNSAFE');
      }
      try { return validateState(JSON.parse(fs.readFileSync(descriptor, 'utf8'))); } catch (error) {
        if (error.message === 'REFERENCE_FOLLOWUP_STORE_SCHEMA_MISMATCH') throw error;
        throw new Error('REFERENCE_FOLLOWUP_STORE_INVALID');
      }
    } finally { fs.closeSync(descriptor); }
  }
  function mutateState(mutation) {
    if (readOnly) throw new Error('REFERENCE_FOLLOWUP_STORE_READ_ONLY');
    assertSafeFile(directory, file, maxStoreBytes);
    const owner = acquireLock(directory, lock);
    let temporary = null;
    try {
      const next = clone(readState());
      mutation(next);
      const serialised = `${JSON.stringify(validateState(next))}\n`;
      if (Buffer.byteLength(serialised, 'utf8') > maxStoreBytes) {
        throw new Error('REFERENCE_FOLLOWUP_STORE_SIZE_LIMIT_EXCEEDED');
      }
      temporary = path.join(directory, `.${FILE_NAME}.${process.pid}.${crypto.randomUUID()}.tmp`);
      const output = fs.openSync(temporary, fs.constants.O_WRONLY | fs.constants.O_CREAT
        | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
      try {
        fs.writeFileSync(output, serialised);
        fs.fsyncSync(output);
      } finally { fs.closeSync(output); }
      const parent = fs.openSync(directory, fs.constants.O_RDONLY);
      try {
        fs.fsyncSync(parent);
        fs.renameSync(temporary, file);
        temporary = null;
        fs.fsyncSync(parent);
      } finally { fs.closeSync(parent); }
    } finally {
      if (temporary) { try { fs.unlinkSync(temporary); } catch {} }
      releaseLock(lock, owner);
    }
  }
  return createStore(readState, mutateState);
}

module.exports = { STORE_SCHEMA, createMemoryProcessReferenceFollowupStore,
  createFileProcessReferenceFollowupStore };
