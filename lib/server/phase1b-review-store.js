'use strict';

const { createClient } = require('@supabase/supabase-js');
const { createReviewWorkflow } = require('../storylines/phase1b-review');
const { initialState, prepareSelectedReviewBatchStoreInput, sameSelectedReviewRequest }
  = require('../storylines/phase1b-store');
const { assertSelectedReviewBatch } = require('../storylines/ordinary-selected-review-batch');
const { createFilePhase1BStore } = require('../storylines/phase1b-store');
const { createMetseraPhase1BSnapshot, loadMetseraPhase1BSource } = require('../storylines/metsera-phase1b-seed');
const { createVerifiedSourceContextReader } = require('../storylines/phase1b-source-context');
const { prepareChildWorkspaceInstallation } = require('../storylines/phase1c-child-workspace');
const { createSavedProcessSourceContextReader } = require('./phase1c-saved-source-context');
const { readSavedCandidateSourceAudit } = require('./phase1c-saved-source-audit');
const { createSavedStorylineReadScopeReader } = require('./storyline-read-scope');
const path = require('node:path');

const TABLE = 'storyline_review_workspaces';
const METSERA_WORKSPACE_KEY = 'metsera-phase1b';
const METSERA_REFINEMENT_WORKSPACE_KEY = 'metsera-phase1b-bid-refinement';
const METSERA_PHASE1C_WORKSPACE_KEY = 'metsera-phase1c-process';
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
    async appendSelectedReviewBatch(input) {
      const prepared = prepareSelectedReviewBatchStoreInput(input);
      if (typeof client.rpc !== 'function') throw new Error('ATOMIC_SELECTED_REVIEW_BATCH_STORE_REQUIRED');
      let reply;
      try {
        reply = await client.rpc('storyline_append_selected_review_batch', {
          p_initial_state: clone(prepared.initial_state), p_batch: clone(prepared.batch)
        });
      } catch { throw new Error('SELECTED_REVIEW_BATCH_SAVE_UNCERTAIN'); }
      if (reply?.error) {
        const known = reply.error.message?.match(/\b(SELECTED_REVIEW_(?:BATCH_INPUT_INVALID|WORKSPACE_CONFLICT|BATCH_STATE_INVALID|BATCH_REQUEST_CONFLICT|BATCH_PARTITION_CONFLICT|BATCH_OVERLAP))\b/)?.[1];
        throw new Error(known || 'SELECTED_REVIEW_BATCH_SAVE_UNCERTAIN');
      }
      const result = reply?.data;
      if (!result || typeof result !== 'object' || Array.isArray(result)
        || Object.keys(result).sort().join(',') !== 'analysis_snapshot_id,batch,version,workspace_key'
        || result.workspace_key !== prepared.workspace_key
        || result.analysis_snapshot_id !== prepared.analysis_snapshot_id
        || !Number.isSafeInteger(result.version) || result.version < 1) {
        throw new Error('SELECTED_REVIEW_BATCH_RESPONSE_INVALID');
      }
      let batch;
      try {
        batch = assertSelectedReviewBatch(result.batch, prepared.initial_state.analysis_snapshot);
      } catch {
        throw new Error('SELECTED_REVIEW_BATCH_RESPONSE_INVALID');
      }
      if (!sameSelectedReviewRequest(batch, prepared.batch)) {
        throw new Error('SELECTED_REVIEW_BATCH_RESPONSE_INVALID');
      }
      return { workspace_key: result.workspace_key, analysis_snapshot_id: result.analysis_snapshot_id,
        version: result.version, batch };
    },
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
    async readByStorylineReleaseId(storylineReleaseId) {
      if (typeof storylineReleaseId !== 'string' || storylineReleaseId.trim().length === 0) {
        throw new Error('PHASE1B_RELEASE_ID_REQUIRED');
      }
      const { data, error } = await client.rpc('storyline_review_workspace_by_release', {
        p_storyline_release_id: storylineReleaseId
      });
      if (error) throw new Error(`PHASE1B_RELEASE_LOCATION_READ_FAILED:${error.code || error.message}`);
      const rows = Array.isArray(data) ? data : data ? [data] : [];
      if (rows.length > 1) throw new Error('PHASE1B_RELEASE_LOCATION_AMBIGUOUS');
      const row = rows[0];
      return row ? { analysis_snapshot_id: row.analysis_snapshot_id,
        version: Number(row.version), state: clone(row.state) } : null;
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
    },
    async installChildWorkspace(input) {
      if (typeof client.rpc !== 'function') throw new Error('ATOMIC_CHILD_INSTALL_STORE_REQUIRED');
      const parent = await this.readByWorkspaceKey(input?.parent_workspace_key);
      const prepared = prepareChildWorkspaceInstallation(input, parent && {
        workspace_key: input.parent_workspace_key,
        ...parent
      });
      const childState = initialState(prepared.child_analysis_snapshot, {
        baseReleaseRef: prepared.base_release_ref,
        parentInstallCheckpoint: prepared.parent_install_checkpoint
      });
      const { data, error } = await client.rpc('storyline_install_child_workspace', {
        p_parent_workspace_key: input.parent_workspace_key,
        p_parent_analysis_snapshot_id: input.expected_parent.analysis_snapshot_id,
        p_expected_parent_version: input.expected_parent.version,
        p_expected_overlay_head_id: input.expected_parent.overlay_head_id,
        p_expected_active_release_id: input.expected_parent.active_release_id,
        p_parent_install_checkpoint: clone(prepared.parent_install_checkpoint),
        p_child_workspace_key: prepared.child_workspace_key,
        p_child_analysis_snapshot_id: prepared.child_analysis_snapshot.analysis_snapshot_id,
        p_child_transaction_id: prepared.child_analysis_snapshot.transaction_id,
        p_child_state: clone(childState)
      });
      if (error) {
        const message = error.message || '';
        const known = message.match(/(PARENT_WORKSPACE_NOT_FOUND|PARENT_SNAPSHOT_MISMATCH|PARENT_WORKSPACE_STALE|PARENT_OVERLAY_HEAD_MISMATCH|PARENT_RELEASE_MISMATCH|PARENT_REVIEWED_SNAPSHOT_MISMATCH|PARENT_TRUST_ENVELOPE_MISMATCH|PARENT_INSTALL_CHECKPOINT_MISMATCH|CHILD_TRANSACTION_MISMATCH|CHILD_ADMISSION_LINEAGE_MISMATCH|CHILD_ADMISSION_ID_MISMATCH|CHILD_MULTI_DOCUMENT_INSTALL_UNSUPPORTED|CHILD_SOURCE_INTEGRITY_MISMATCH|CHILD_INHERITED_FACT_REFUSED|CHILD_WORKSPACE_CONFLICT|CHILD_WORKSPACE_STATE_INVALID)/)?.[1];
        if (known) throw new Error(known);
        throw new Error(`PHASE1B_CHILD_INSTALL_FAILED:${error.code || 'UNKNOWN'}:${message}`);
      }
      return {
        workspace_key: data.workspace_key,
        analysis_snapshot_id: data.analysis_snapshot_id,
        version: Number(data.version),
        state: clone(data.state)
      };
    }
  };
}

const runtimePromises = new Map();

async function createPhase1BReviewRuntime({ env = process.env, client, snapshot, snapshotFactory = createMetseraPhase1BSnapshot, sourceLoader = loadMetseraPhase1BSource, workspaceKey = METSERA_WORKSPACE_KEY } = {}) {
  if (![METSERA_WORKSPACE_KEY, METSERA_REFINEMENT_WORKSPACE_KEY, METSERA_PHASE1C_WORKSPACE_KEY].includes(workspaceKey)) {
    throw new Error('PHASE1B_WORKSPACE_KEY_INVALID');
  }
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
  const processSourceDirectory = env.STORYLINES_PROCESS_SOURCE_BUNDLE_DIR
    ? path.resolve(env.STORYLINES_PROCESS_SOURCE_BUNDLE_DIR) : undefined;
  const review = createReviewWorkflow({ store,
    ...(workspaceKey === METSERA_PHASE1C_WORKSPACE_KEY ? {
      loadCandidateSourceAudit: snapshot => readSavedCandidateSourceAudit({ snapshot,
        directory: processSourceDirectory })
    } : {}) });
  let storylineReadScope;
  function readScope() {
    if (!processSourceDirectory) throw new Error('STORYLINE_READ_SCOPE_SOURCE_NOT_AVAILABLE');
    if (!storylineReadScope) storylineReadScope = createSavedStorylineReadScopeReader({
      directory: processSourceDirectory, reviewStore: store
    });
    return storylineReadScope;
  }
  function assertSelectedReadScope(scope) {
    if (scope.analysis_run_id
      && scope.analysis_run_id !== selected.state.analysis_snapshot.analysis_run_id) {
      throw new Error('READ_SCOPE_WORKSPACE_RUN_MISMATCH');
    }
    if (scope.storyline_release_id
      && scope.storyline_release_id !== selected.state.base_release_ref?.storyline_release_id) {
      throw new Error('READ_SCOPE_WORKSPACE_RELEASE_MISMATCH');
    }
  }
  async function readStorylineScope(scope) {
    assertSelectedReadScope(scope);
    const result = await readScope().read(scope);
    if (scope.analysis_run_id && result.analysis_snapshot_id !== selectedSnapshotId) {
      throw new Error('READ_SCOPE_WORKSPACE_RUN_MISMATCH');
    }
    return result;
  }
  async function readStorylineEvidence(scope, evidenceSpanId) {
    assertSelectedReadScope(scope);
    if (scope.analysis_run_id) await readStorylineScope(scope);
    return readScope().readEvidence(scope, evidenceSpanId, { before_bytes: 1024, after_bytes: 1024 });
  }
  async function getReadScopeNavigation(loadedWorkspace) {
    if (workspaceKey !== METSERA_PHASE1C_WORKSPACE_KEY) return null;
    const analysisRunId = selected.state.analysis_snapshot.analysis_run_id;
    if (typeof analysisRunId !== 'string' || analysisRunId.trim().length === 0) {
      throw new Error('READ_SCOPE_WORKSPACE_RUN_MISMATCH');
    }
    const storylineReleaseId = selected.state.base_release_ref?.storyline_release_id || null;
    if (loadedWorkspace && (loadedWorkspace.base_release_view?.storyline_release_id || null)
      !== storylineReleaseId) throw new Error('READ_SCOPE_WORKSPACE_RELEASE_MISMATCH');
    if (storylineReleaseId) await readScope().read({ storyline_release_id: storylineReleaseId });
    return {
      analysis_run_id: analysisRunId,
      storyline_release_id: storylineReleaseId
    };
  }
  return {
    analysis_snapshot_id: selectedSnapshotId,
    workspace_key: workspaceKey,
    readSourceContext: workspaceKey === METSERA_PHASE1C_WORKSPACE_KEY
      ? createSavedProcessSourceContextReader({ snapshot: selected.state.analysis_snapshot,
        directory: processSourceDirectory })
      : createVerifiedSourceContextReader({ snapshot: selected.state.analysis_snapshot, loadSource: sourceLoader }),
    getReadScopeNavigation,
    readStorylineEvidence,
    readStorylineScope,
    review,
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
  METSERA_PHASE1C_WORKSPACE_KEY,
  PRODUCTION_PROJECT_REF,
  createPhase1BReviewRuntime,
  createSupabasePhase1BStore,
  getPhase1BReviewRuntime,
  loadReviewStoreConfig,
  resetPhase1BReviewRuntime
};
