const fs = require('node:fs');
const path = require('node:path');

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

function createFilePhase1AStore({ directory }) {
  if (typeof directory !== 'string' || directory.length === 0) throw new TypeError('PHASE1A_STORE_DIRECTORY_REQUIRED');
  const file = path.join(directory, 'phase1a-analysis.json');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(file)) fs.writeFileSync(file, `${JSON.stringify(emptyState())}\n`, { flag: 'wx', mode: 0o600 });
  function readState() {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  function writeState(next) {
    const temporary = path.join(directory, `.phase1a-analysis.${process.pid}.${Date.now()}.tmp`);
    fs.writeFileSync(temporary, `${JSON.stringify(next)}\n`, { flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, file);
  }
  return createStore(readState, writeState);
}

module.exports = {
  STORE_SCHEMA,
  createFilePhase1AStore,
  createMemoryPhase1AStore
};
