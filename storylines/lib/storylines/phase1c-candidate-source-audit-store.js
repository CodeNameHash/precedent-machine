const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { acquirePrivateKernelLock } = require('./private-kernel-lock');
const { CONCEPT_FIT_SOURCE_AUDIT_ISSUE_PROJECTION_VERSION,
  SOURCE_AUDIT_ISSUE_PROJECTION_VERSION } = require('./phase1c-candidate-source-audit');

const CANDIDATE_SOURCE_AUDIT_STORE_SCHEMA = 'storylines-candidate-source-audit-store/1.0.0';
const FILE_NAME = 'candidate-source-audit.json';
const MAX_STORE_BYTES = 256 * 1024 * 1024;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function emptyState() {
  return { schema: CANDIDATE_SOURCE_AUDIT_STORE_SCHEMA, runs: {}, audits: {},
    model_runs: {}, model_run_order: [] };
}

function validateState(state) {
  if (!state || state.schema !== CANDIDATE_SOURCE_AUDIT_STORE_SCHEMA
    || !state.runs || !state.audits || !state.model_runs || !Array.isArray(state.model_run_order)) {
    throw new Error('CANDIDATE_SOURCE_AUDIT_STORE_SCHEMA_MISMATCH');
  }
  return state;
}

function createStore(readState, mutateState) {
  const read = () => clone(validateState(readState()));
  function updateRun(state, id, expectedVersion, patch) {
    const current = state.runs[id];
    if (!current) throw new Error(`UNKNOWN_AUDIT_RUN:${id}`);
    if (current.version !== expectedVersion) {
      throw new Error(`AUDIT_RUN_VERSION_CONFLICT:${expectedVersion}:${current.version}`);
    }
    if (Object.hasOwn(patch, 'issue_projection_version')
      && (![SOURCE_AUDIT_ISSUE_PROJECTION_VERSION,
        CONCEPT_FIT_SOURCE_AUDIT_ISSUE_PROJECTION_VERSION]
        .includes(patch.issue_projection_version)
        || (Object.hasOwn(current, 'issue_projection_version')
          && current.issue_projection_version !== patch.issue_projection_version))) {
      throw new Error('AUDIT_RUN_ISSUE_PROJECTION_VERSION_IMMUTABLE');
    }
    if (Object.hasOwn(patch, 'recovery_lineage')) {
      const previous = current.recovery_lineage || [];
      const next = patch.recovery_lineage;
      if (!Array.isArray(previous) || !Array.isArray(next)
        || next.length < previous.length || next.length > previous.length + 1
        || next.length === 0
        || JSON.stringify(next.slice(0, previous.length)) !== JSON.stringify(previous)) {
        throw new Error('AUDIT_RUN_RECOVERY_LINEAGE_IMMUTABLE');
      }
    }
    const result = clone({ ...current, ...patch, audit_run_id: current.audit_run_id,
      idempotency_key: current.idempotency_key, version: current.version + 1 });
    state.runs[id] = result;
    return result;
  }
  function putModelRun(state, record) {
    const prior = state.model_runs[record.model_run_id];
    if (prior && JSON.stringify(prior) !== JSON.stringify(record)) {
      throw new Error('AUDIT_MODEL_RUN_ID_COLLISION');
    }
    if (!prior) {
      state.model_runs[record.model_run_id] = clone(record);
      state.model_run_order.push(record.model_run_id);
    }
  }
  function putAudit(state, audit) {
    const prior = state.audits[audit.candidate_source_audit_id];
    if (prior && JSON.stringify(prior) !== JSON.stringify(audit)) {
      throw new Error('CANDIDATE_SOURCE_AUDIT_ID_COLLISION');
    }
    if (!prior) state.audits[audit.candidate_source_audit_id] = clone(audit);
  }
  return {
    listRuns() { return Object.values(read().runs); },
    findRunByIdempotencyKey(key) {
      return clone(Object.values(read().runs).find(row => row.idempotency_key === key) || null);
    },
    getRun(id) { return clone(read().runs[id] || null); },
    putRun(run) {
      mutateState(state => {
        if (state.runs[run.audit_run_id]) throw new Error('AUDIT_RUN_ALREADY_EXISTS');
        if (Object.values(state.runs).some(row => row.idempotency_key === run.idempotency_key)) {
          throw new Error('AUDIT_IDEMPOTENCY_KEY_ALREADY_EXISTS');
        }
        state.runs[run.audit_run_id] = clone(run);
      });
    },
    updateRun(id, expectedVersion, patch) {
      let result;
      mutateState(state => {
        result = updateRun(state, id, expectedVersion, patch);
      });
      return clone(result);
    },
    completeRecoveryBatch(id, expectedVersion, record, patch, audit = null) {
      let result;
      mutateState(state => {
        if (record.audit_run_id !== id || record.status !== 'COMPLETED') {
          throw new Error('AUDIT_RECOVERY_MODEL_RECORD_INVALID');
        }
        if ((patch.status === 'ready') !== Boolean(audit)
          || (audit && (patch.candidate_source_audit_id !== audit.candidate_source_audit_id
            || !Array.isArray(patch.completed_batch_ids)
            || JSON.stringify(patch.completed_batch_ids) !== JSON.stringify(state.runs[id]?.batch_ids)
            || JSON.stringify(audit.batch_ids) !== JSON.stringify(state.runs[id]?.batch_ids)))) {
          throw new Error('AUDIT_RECOVERY_FINAL_AUDIT_INVALID');
        }
        result = updateRun(state, id, expectedVersion, patch);
        putModelRun(state, record);
        if (audit) putAudit(state, audit);
      });
      return clone(result);
    },
    putModelRun(record) {
      mutateState(state => putModelRun(state, record));
    },
    listModelRuns(auditRunId) {
      const state = read();
      return state.model_run_order.map(id => state.model_runs[id])
        .filter(row => row.audit_run_id === auditRunId).map(clone);
    },
    putAudit(audit) {
      mutateState(state => putAudit(state, audit));
    },
    getAudit(id) { return clone(read().audits[id] || null); }
  };
}

function createMemoryCandidateSourceAuditStore() {
  let state = emptyState();
  return createStore(() => state, mutation => {
    const next = clone(state);
    mutation(next);
    state = next;
  });
}

function assertSafeFile(directory, file) {
  if (!path.isAbsolute(directory)) throw new Error('AUDIT_STORE_PATH_UNSAFE');
  const parent = fs.lstatSync(directory);
  if (!parent.isDirectory() || parent.isSymbolicLink() || fs.realpathSync(directory) !== directory) {
    throw new Error('AUDIT_STORE_PATH_UNSAFE');
  }
  if (fs.existsSync(file)) {
    const metadata = fs.lstatSync(file);
    if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > MAX_STORE_BYTES) {
      throw new Error('AUDIT_STORE_PATH_UNSAFE');
    }
  }
}

function createFileCandidateSourceAuditStore({ directory, readOnly = false, faultInjector = () => {} }) {
  if (typeof directory !== 'string' || directory.length === 0) throw new TypeError('AUDIT_STORE_DIRECTORY_REQUIRED');
  if (typeof faultInjector !== 'function') throw new TypeError('AUDIT_STORE_FAULT_INJECTOR_INVALID');
  const file = path.join(directory, FILE_NAME);
  const lock = path.join(directory, `.${FILE_NAME}.lock`);
  assertSafeFile(directory, file);
  if (!fs.existsSync(file) && readOnly) throw new Error('AUDIT_STORE_NOT_FOUND');
  if (!fs.existsSync(file)) {
    let release;
    try {
      release = acquirePrivateKernelLock({ directory,
        name: '.candidate-source-audit.json.kernel-lock-v1', legacy_name: path.basename(lock) });
    } catch (error) {
      throw new Error('AUDIT_STORE_WRITE_CONFLICT');
    }
    try {
      if (!fs.existsSync(file)) {
        const descriptor = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL
          | fs.constants.O_NOFOLLOW, 0o600);
        try {
          fs.writeFileSync(descriptor, `${JSON.stringify(emptyState())}\n`);
          fs.fsyncSync(descriptor);
        } finally { fs.closeSync(descriptor); }
        const parentDescriptor = fs.openSync(directory, fs.constants.O_RDONLY);
        try { fs.fsyncSync(parentDescriptor); } finally { fs.closeSync(parentDescriptor); }
      }
    } finally {
      release();
    }
  }
  function readState() {
    assertSafeFile(directory, file);
    const metadata = fs.lstatSync(file);
    const descriptor = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const opened = fs.fstatSync(descriptor);
      if (!opened.isFile() || opened.size > MAX_STORE_BYTES
        || opened.dev !== metadata.dev || opened.ino !== metadata.ino) {
        throw new Error('AUDIT_STORE_PATH_UNSAFE');
      }
      try { return validateState(JSON.parse(fs.readFileSync(descriptor, 'utf8'))); } catch (error) {
        if (error.message === 'CANDIDATE_SOURCE_AUDIT_STORE_SCHEMA_MISMATCH') throw error;
        throw new Error('CANDIDATE_SOURCE_AUDIT_STORE_INVALID');
      }
    } finally { fs.closeSync(descriptor); }
  }
  function mutateState(mutation) {
    if (readOnly) throw new Error('AUDIT_STORE_READ_ONLY');
    assertSafeFile(directory, file);
    let release;
    try {
      release = acquirePrivateKernelLock({ directory,
        name: '.candidate-source-audit.json.kernel-lock-v1', legacy_name: path.basename(lock) });
    } catch {
      throw new Error('AUDIT_STORE_WRITE_CONFLICT');
    }
    let temporary = null;
    try {
      const next = clone(readState());
      mutation(next);
      faultInjector('before-mutation-commit');
      temporary = path.join(directory, `.${FILE_NAME}.${process.pid}.${crypto.randomUUID()}.tmp`);
      const descriptor = fs.openSync(temporary, fs.constants.O_WRONLY | fs.constants.O_CREAT
        | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
      try {
        fs.writeFileSync(descriptor, `${JSON.stringify(validateState(next))}\n`);
        fs.fsyncSync(descriptor);
      } finally { fs.closeSync(descriptor); }
      const directoryDescriptor = fs.openSync(directory, fs.constants.O_RDONLY);
      try {
        fs.fsyncSync(directoryDescriptor);
        fs.renameSync(temporary, file);
        temporary = null;
        fs.fsyncSync(directoryDescriptor);
      } finally { fs.closeSync(directoryDescriptor); }
    } finally {
      if (temporary) { try { fs.unlinkSync(temporary); } catch {} }
      release?.();
    }
  }
  return createStore(readState, mutateState);
}

module.exports = {
  CANDIDATE_SOURCE_AUDIT_STORE_SCHEMA,
  createMemoryCandidateSourceAuditStore,
  createFileCandidateSourceAuditStore
};
