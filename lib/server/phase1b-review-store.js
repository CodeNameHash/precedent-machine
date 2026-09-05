'use strict';

const { createClient } = require('@supabase/supabase-js');
const { createReviewWorkflow } = require('../storylines/phase1b-review');
const { initialState } = require('../storylines/phase1b-store');
const { createFilePhase1BStore } = require('../storylines/phase1b-store');
const { createMetseraPhase1BSnapshot, loadMetseraPhase1BSource } = require('../storylines/metsera-phase1b-seed');
const { createVerifiedSourceContextReader } = require('../storylines/phase1b-source-context');

const TABLE = 'storyline_review_workspaces';
const METSERA_WORKSPACE_KEY = 'metsera-phase1b';
const METSERA_REFINEMENT_WORKSPACE_KEY = 'metsera-phase1b-bid-refinement';
const PRODUCTION_PROJECT_REF = 'ngbhshfsnghfwsoemshf';

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function assertServerSide() {
  if (typeof window !== 'undefined') throw new Error('PHASE1B_REVIEW_STORE_SERVER_ONLY');
}

function loadReviewStoreConfig(env = process.env) {
  assertServerSide();
  if (env.VERCEL_ENV === 'production') throw new Error('PHASE1B_PRODUCTION_WRITES_FORBIDDEN');
  if (env.STORYLINES_REVIEW_STORE_ENV !== 'preview') throw new Error('PHASE1B_NONPRODUCTION_STORE_REQUIRED');
  const url = env.STORYLINES_REVIEW_SUPABASE_URL;
  const serviceKey = env.STORYLINES_REVIEW_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error('PHASE1B_REVIEW_STORE_CREDENTIALS_REQUIRED');
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.supabase.co')) {
    throw new Error('PHASE1B_REVIEW_STORE_URL_INVALID');
  }
  if (parsed.hostname.split('.')[0] === PRODUCTION_PROJECT_REF) {
    throw new Error('PHASE1B_REVIEW_STORE_MUST_BE_SEPARATE');
  }
  return { url, serviceKey };
}

function createSupabasePhase1BStore({ client }) {
  if (!client || typeof client.from !== 'function') throw new TypeError('PHASE1B_SUPABASE_CLIENT_REQUIRED');

  async function readVersioned(key) {
    const { data, error } = await client
      .from(TABLE)
      .select('version,state')
      .eq('analysis_snapshot_id', key)
      .maybeSingle();
    if (error) throw new Error(`PHASE1B_STORE_READ_FAILED:${error.code || error.message}`);
    return data ? { version: Number(data.version), state: clone(data.state) } : null;
  }

  return {
    async ensureWorkspace(snapshot, workspaceKey = METSERA_WORKSPACE_KEY, options = {}) {
      const row = {
        workspace_key: workspaceKey,
        analysis_snapshot_id: snapshot.analysis_snapshot_id,
        transaction_id: snapshot.transaction_id,
        version: 0,
        state: initialState(snapshot, options)
      };
      const { error } = await client.from(TABLE).upsert(row, {
        onConflict: 'workspace_key',
        ignoreDuplicates: true
      });
      if (error) throw new Error(`PHASE1B_STORE_INITIALISE_FAILED:${error.code || error.message}`);
      return this.readByWorkspaceKey(workspaceKey);
    },
    async readByWorkspaceKey(workspaceKey) {
      const { data, error } = await client
        .from(TABLE)
        .select('analysis_snapshot_id,version,state')
        .eq('workspace_key', workspaceKey)
        .maybeSingle();
      if (error) throw new Error(`PHASE1B_STORE_READ_FAILED:${error.code || error.message}`);
      return data ? {
        analysis_snapshot_id: data.analysis_snapshot_id,
        version: Number(data.version),
        state: clone(data.state)
      } : null;
    },
    async read(key) {
      return clone((await readVersioned(key))?.state || null);
    },
    readVersioned,
    async compareAndSwap(key, expectedVersion, nextState) {
      const { data, error } = await client
        .from(TABLE)
        .update({
          version: expectedVersion + 1,
          state: clone(nextState),
          updated_at: new Date().toISOString()
        })
        .eq('analysis_snapshot_id', key)
        .eq('version', expectedVersion)
        .select('version')
        .maybeSingle();
      if (error) throw new Error(`PHASE1B_STORE_WRITE_FAILED:${error.code || error.message}`);
      if (!data) throw new Error('PHASE1B_STORE_STALE_VERSION');
      return Number(data.version);
    },
    async compareAndSwapPair({ sourceKey, expectedSourceVersion, targetKey, expectedTargetVersion, nextTargetState }) {
      const { data, error } = await client.rpc('storyline_replay_compare_and_swap', {
        p_source_id: sourceKey,
        p_expected_source_version: expectedSourceVersion,
        p_target_id: targetKey,
        p_expected_target_version: expectedTargetVersion,
        p_next_target_state: clone(nextTargetState)
      });
      if (error) {
        if (error.code === '40001' || /PHASE1B_STORE_STALE_VERSION/.test(error.message || '')) {
          throw new Error('PHASE1B_STORE_STALE_VERSION');
        }
        throw new Error(`PHASE1B_STORE_REPLAY_FAILED:${error.code || error.message}`);
      }
      return Number(data);
    }
  };
}

const runtimePromises = new Map();

async function createPhase1BReviewRuntime({ env = process.env, client, snapshot, snapshotFactory = createMetseraPhase1BSnapshot, sourceLoader = loadMetseraPhase1BSource, workspaceKey = METSERA_WORKSPACE_KEY } = {}) {
  if (![METSERA_WORKSPACE_KEY, METSERA_REFINEMENT_WORKSPACE_KEY].includes(workspaceKey)) throw new Error('PHASE1B_WORKSPACE_KEY_INVALID');
  const localDirectory = env.NODE_ENV === 'development' && env.STORYLINES_REVIEW_STORE_ENV === 'local'
    ? env.STORYLINES_REVIEW_FILE_STORE_DIR
    : null;
  if (env.STORYLINES_REVIEW_STORE_ENV === 'local' && (!localDirectory || env.NODE_ENV !== 'development')) {
    throw new Error('PHASE1B_LOCAL_STORE_FORBIDDEN');
  }
  let store;
  if (localDirectory) {
    store = createFilePhase1BStore({ directory: localDirectory });
  } else {
    const config = client ? null : loadReviewStoreConfig(env);
    const storeClient = client || createClient(config.url, config.serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
    store = createSupabasePhase1BStore({ client: storeClient });
  }
  const existing = await store.readByWorkspaceKey(workspaceKey);
  if (!existing && workspaceKey !== METSERA_WORKSPACE_KEY) throw new Error('PHASE1B_WORKSPACE_NOT_FOUND');
  const analysisSnapshot = existing?.state?.analysis_snapshot || snapshot || await snapshotFactory();
  const selected = existing || await store.ensureWorkspace(analysisSnapshot, workspaceKey);
  const selectedSnapshotId = selected.analysis_snapshot_id || selected.state.analysis_snapshot.analysis_snapshot_id;
  return {
    analysis_snapshot_id: selectedSnapshotId,
    workspace_key: workspaceKey,
    readSourceContext: createVerifiedSourceContextReader({ snapshot: selected.state.analysis_snapshot, loadSource: sourceLoader }),
    review: createReviewWorkflow({ store }),
    store
  };
}

function getPhase1BReviewRuntime(workspaceKey = METSERA_WORKSPACE_KEY) {
  assertServerSide();
  if (!runtimePromises.has(workspaceKey)) {
    runtimePromises.set(workspaceKey, createPhase1BReviewRuntime({ workspaceKey }).catch((error) => {
      runtimePromises.delete(workspaceKey);
      throw error;
    }));
  }
  return runtimePromises.get(workspaceKey);
}

function resetPhase1BReviewRuntime() {
  runtimePromises.clear();
}

module.exports = {
  TABLE,
  METSERA_WORKSPACE_KEY,
  METSERA_REFINEMENT_WORKSPACE_KEY,
  PRODUCTION_PROJECT_REF,
  createPhase1BReviewRuntime,
  createSupabasePhase1BStore,
  getPhase1BReviewRuntime,
  loadReviewStoreConfig,
  resetPhase1BReviewRuntime
};
