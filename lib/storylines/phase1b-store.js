const fs = require('node:fs');
const path = require('node:path');
const { prepareChildWorkspaceInstallation } = require('./phase1c-child-workspace');
const { contentId } = require('./phase0-analysis');

const PHASE1B_STORE_SCHEMA = 'storylines-phase1b-review-store/1.0.0';

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function initialState(analysisSnapshot, { parentWorkspaceRef = null, baseReleaseRef, parentInstallCheckpoint } = {}) {
  const state = {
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
    replay_issues: [],
    parent_workspace_ref: clone(parentWorkspaceRef)
  };
  if (baseReleaseRef) state.base_release_ref = clone(baseReleaseRef);
  if (parentInstallCheckpoint) state.parent_install_checkpoint = clone(parentInstallCheckpoint);
  return state;
}

function createMemoryPhase1BStore({ analysisSnapshots = [] } = {}) {
  const states = new Map(analysisSnapshots.map((snapshot) => [
    snapshot.analysis_snapshot_id,
    { version: 0, state: initialState(snapshot) }
  ]));
  const workspaceKeys = new Map(analysisSnapshots.map((snapshot, index) => [
    index === 0 ? 'metsera-phase1b' : `workspace-${index + 1}`, snapshot.analysis_snapshot_id
  ]));
  return {
    async ensureWorkspace(snapshot, workspaceKey = 'metsera-phase1b', options = {}) {
      const selectedId = workspaceKeys.get(workspaceKey);
      if (selectedId) return clone(states.get(selectedId));
      if (!states.has(snapshot.analysis_snapshot_id)) {
        states.set(snapshot.analysis_snapshot_id, { version: 0, state: initialState(snapshot, options) });
      }
      workspaceKeys.set(workspaceKey, snapshot.analysis_snapshot_id);
      return clone(states.get(snapshot.analysis_snapshot_id));
    },
    async readByWorkspaceKey(workspaceKey) {
      const id = workspaceKeys.get(workspaceKey);
      const entry = id && states.get(id);
      return entry ? { analysis_snapshot_id: id, ...clone(entry) } : null;
    },
    async readByStorylineReleaseId(storylineReleaseId) {
      const match = releaseMatch([...states.entries()], storylineReleaseId);
      return match ? { analysis_snapshot_id: match[0], ...clone(match[1]) } : null;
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
    },
    async installChildWorkspace(input) {
      const parentId = workspaceKeys.get(input?.parent_workspace_key);
      const parentEntry = parentId && states.get(parentId);
      const prepared = prepareChildWorkspaceInstallation(input, parentEntry && {
        workspace_key: input.parent_workspace_key, analysis_snapshot_id: parentId, ...clone(parentEntry)
      });
      const childId = prepared.child_analysis_snapshot.analysis_snapshot_id;
      const childState = initialState(prepared.child_analysis_snapshot, {
        baseReleaseRef: prepared.base_release_ref,
        parentInstallCheckpoint: prepared.parent_install_checkpoint
      });
      const keyedId = workspaceKeys.get(prepared.child_workspace_key);
      const existingWorkspaceKey = [...workspaceKeys.entries()].find(([, id]) => id === childId)?.[0];
      const existingId = keyedId || (states.has(childId) ? childId : null);
      if (existingId) {
        const existing = states.get(existingId);
        if (existingId !== childId || existingWorkspaceKey !== prepared.child_workspace_key
          || existing.version !== 0 || !sameState(existing.state, childState)) {
          throw new Error('CHILD_WORKSPACE_CONFLICT');
        }
        return { workspace_key: prepared.child_workspace_key, analysis_snapshot_id: childId, ...clone(existing) };
      }
      states.set(childId, { version: 0, state: clone(childState) });
      workspaceKeys.set(prepared.child_workspace_key, childId);
      return { workspace_key: prepared.child_workspace_key, analysis_snapshot_id: childId,
        version: 0, state: clone(childState) };
    }
  };
}

function sameState(left, right) {
  return contentId('phase1b-state-equivalence', left) === contentId('phase1b-state-equivalence', right);
}

function releaseMatch(entries, storylineReleaseId) {
  if (typeof storylineReleaseId !== 'string' || storylineReleaseId.trim().length === 0) {
    throw new Error('PHASE1B_RELEASE_ID_REQUIRED');
  }
  const matches = entries.filter(([, entry]) => entry?.state?.releases
    && Object.hasOwn(entry.state.releases, storylineReleaseId));
  if (matches.length > 1) throw new Error('PHASE1B_RELEASE_LOCATION_AMBIGUOUS');
  return matches[0] || null;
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
    async ensureWorkspace(snapshot, workspaceKey = 'metsera-phase1b', options = {}) {
      const value = readFile();
      const selected = Object.entries(value.workspaces).find(([, entry], index) => entry.workspace_key === workspaceKey
        || (workspaceKey === 'metsera-phase1b' && index === 0 && entry.workspace_key == null));
      if (selected) return clone(selected[1]);
      if (!value.workspaces[snapshot.analysis_snapshot_id]) {
        value.workspaces[snapshot.analysis_snapshot_id] = { workspace_key: workspaceKey, version: 0, state: initialState(snapshot, options) };
        writeFile(value);
      }
      return clone(readFile().workspaces[snapshot.analysis_snapshot_id]);
    },
    async readByWorkspaceKey(workspaceKey) {
      const entries = Object.entries(readFile().workspaces);
      const match = entries.find(([, entry], index) => entry.workspace_key === workspaceKey
        || (workspaceKey === 'metsera-phase1b' && index === 0 && entry.workspace_key == null));
      return match ? { analysis_snapshot_id: match[0], ...clone(match[1]) } : null;
    },
    async readByStorylineReleaseId(storylineReleaseId) {
      const match = releaseMatch(Object.entries(readFile().workspaces), storylineReleaseId);
      return match ? { analysis_snapshot_id: match[0], ...clone(match[1]) } : null;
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
      value.workspaces[key] = { ...current, version: expectedVersion + 1, state: clone(nextState) };
      writeFile(value);
      return expectedVersion + 1;
    },
    async compareAndSwapPair() {
      throw new Error('ATOMIC_REPLAY_STORE_REQUIRED');
    },
    async installChildWorkspace() {
      throw new Error('ATOMIC_CHILD_INSTALL_STORE_REQUIRED');
    }
  };
}

module.exports = {
  PHASE1B_STORE_SCHEMA,
  createFilePhase1BStore,
  createMemoryPhase1BStore,
  initialState
};
