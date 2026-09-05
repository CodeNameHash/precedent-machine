const fs = require('node:fs');
const path = require('node:path');

const PHASE1B_STORE_SCHEMA = 'storylines-phase1b-review-store/1.0.0';

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function initialState(analysisSnapshot) {
  return {
    schema: PHASE1B_STORE_SCHEMA,
    analysis_snapshot: clone(analysisSnapshot),
    overlay_head_id: null,
    review_overlays: [],
    review_comments: [],
    coverage_confirmations: [],
    trust_envelopes: {},
    reviewed_snapshots: {},
    releases: {},
    release_pointer: { active_release_id: null, former_release_id: null },
    replay_issues: []
  };
}

function createMemoryPhase1BStore({ analysisSnapshots = [] } = {}) {
  const states = new Map(analysisSnapshots.map((snapshot) => [
    snapshot.analysis_snapshot_id,
    { version: 0, state: initialState(snapshot) }
  ]));
  return {
    async ensureWorkspace(snapshot) {
      if (!states.has(snapshot.analysis_snapshot_id)) {
        states.set(snapshot.analysis_snapshot_id, { version: 0, state: initialState(snapshot) });
      }
      return clone(states.get(snapshot.analysis_snapshot_id));
    },
    async readByWorkspaceKey(workspaceKey) {
      return workspaceKey === 'metsera-phase1b' ? clone([...states.values()][0] || null) : null;
    },
    async read(key) {
      const entry = states.get(key);
      return entry ? clone(entry.state) : null;
    },
    async readVersioned(key) {
      const entry = states.get(key);
      return entry ? clone(entry) : null;
    },
    async compareAndSwap(key, expectedVersion, nextState) {
      const current = states.get(key);
      if (!current) throw new Error('PHASE1B_WORKSPACE_NOT_FOUND');
      if (current.version !== expectedVersion) throw new Error('PHASE1B_STORE_STALE_VERSION');
      states.set(key, { version: expectedVersion + 1, state: clone(nextState) });
      return expectedVersion + 1;
    },
    async compareAndSwapPair({ sourceKey, expectedSourceVersion, targetKey, expectedTargetVersion, nextTargetState }) {
      if (sourceKey === targetKey) throw new Error('PHASE1B_REPLAY_DISTINCT_WORKSPACES_REQUIRED');
      const source = states.get(sourceKey);
      const target = states.get(targetKey);
      if (!source || !target) throw new Error('PHASE1B_WORKSPACE_NOT_FOUND');
      if (source.version !== expectedSourceVersion || target.version !== expectedTargetVersion) {
        throw new Error('PHASE1B_STORE_STALE_VERSION');
      }
      states.set(targetKey, { version: expectedTargetVersion + 1, state: clone(nextTargetState) });
      return expectedTargetVersion + 1;
    }
  };
}

function createFilePhase1BStore({ directory, analysisSnapshots = [] }) {
  if (typeof directory !== 'string' || directory.length === 0) throw new TypeError('PHASE1B_STORE_DIRECTORY_REQUIRED');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, 'phase1b-review.json');
  if (!fs.existsSync(file)) {
    const workspaces = Object.fromEntries(analysisSnapshots.map((snapshot) => [
      snapshot.analysis_snapshot_id,
      { version: 0, state: initialState(snapshot) }
    ]));
    fs.writeFileSync(file, `${JSON.stringify({ schema: PHASE1B_STORE_SCHEMA, workspaces })}\n`, { flag: 'wx', mode: 0o600 });
  }
  function readFile() {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (value.schema !== PHASE1B_STORE_SCHEMA || !value.workspaces) throw new Error('PHASE1B_STORE_SCHEMA_MISMATCH');
    return value;
  }
  function writeFile(value) {
    const temporary = path.join(directory, `.phase1b-review.${process.pid}.${Date.now()}.tmp`);
    fs.writeFileSync(temporary, `${JSON.stringify(value)}\n`, { flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, file);
  }
  return {
    async ensureWorkspace(snapshot) {
      const value = readFile();
      if (!value.workspaces[snapshot.analysis_snapshot_id]) {
        value.workspaces[snapshot.analysis_snapshot_id] = { version: 0, state: initialState(snapshot) };
        writeFile(value);
      }
      return clone(readFile().workspaces[snapshot.analysis_snapshot_id]);
    },
    async readByWorkspaceKey(workspaceKey) {
      if (workspaceKey !== 'metsera-phase1b') return null;
      return clone(Object.values(readFile().workspaces)[0] || null);
    },
    async read(key) {
      return clone(readFile().workspaces[key]?.state || null);
    },
    async readVersioned(key) {
      return clone(readFile().workspaces[key] || null);
    },
    async compareAndSwap(key, expectedVersion, nextState) {
      const value = readFile();
      const current = value.workspaces[key];
      if (!current) throw new Error('PHASE1B_WORKSPACE_NOT_FOUND');
      if (current.version !== expectedVersion) throw new Error('PHASE1B_STORE_STALE_VERSION');
      value.workspaces[key] = { version: expectedVersion + 1, state: clone(nextState) };
      writeFile(value);
      return expectedVersion + 1;
    },
    async compareAndSwapPair() {
      throw new Error('ATOMIC_REPLAY_STORE_REQUIRED');
    }
  };
}

module.exports = {
  PHASE1B_STORE_SCHEMA,
  createFilePhase1BStore,
  createMemoryPhase1BStore,
  initialState
};
