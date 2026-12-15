#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { createClient } = require('@supabase/supabase-js');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { readSavedCandidateSourceAudit } = require('../lib/server/phase1c-saved-source-audit');
const { createSavedProcessSourceContextReader } = require('../lib/server/phase1c-saved-source-context');
const {
  METSERA_PHASE1C_WORKSPACE_KEY,
  METSERA_REFINEMENT_WORKSPACE_KEY,
  createSupabasePhase1BStore,
  loadReviewStoreConfig
} = require('../lib/server/phase1b-review-store');

const PREVIEW_PROJECT_REF = 'ioszocoyphyxbgsugumg';
const OPTIONS = new Map([
  ['--source-directory', 'sourceDirectory'],
  ['--source-package-directory', 'sourcePackageDirectory'],
  ['--analysis-snapshot-id', 'analysisSnapshotId']
]);
const SAFE_ERRORS = new Set([
  'PROCESS_REVIEW_CHILD_ARGUMENT_INVALID',
  'PROCESS_REVIEW_CHILD_ARGUMENT_REQUIRED',
  'PROCESS_REVIEW_CHILD_SOURCE_PATH_INVALID',
  'PROCESS_REVIEW_CHILD_PACKAGE_PATH_INVALID',
  'PROCESS_REVIEW_CHILD_PATHS_MUST_DIFFER',
  'PROCESS_REVIEW_CHILD_SNAPSHOT_ID_INVALID',
  'PROCESS_REVIEW_CHILD_SNAPSHOT_NOT_FOUND',
  'PROCESS_REVIEW_CHILD_AUDIT_NOT_READY',
  'PROCESS_REVIEW_CHILD_SOURCE_BUNDLE_INVALID',
  'PROCESS_REVIEW_CHILD_PREVIEW_PROJECT_MISMATCH',
  'PROCESS_REVIEW_CHILD_PARENT_NOT_FOUND',
  'PROCESS_REVIEW_CHILD_PARENT_INVALID',
  'PROCESS_REVIEW_CHILD_RETRY_MISMATCH',
  'PROCESS_REVIEW_CHILD_POST_READ_MISMATCH',
  'PROCESS_REVIEW_CHILD_TRUST_NOT_EMPTY',
  'PROCESS_REVIEW_CHILD_HISTORY_NOT_EMPTY',
  'PROCESS_REVIEW_CHILD_PARENT_CHANGED',
  'PHASE1B_PRODUCTION_WRITES_FORBIDDEN',
  'PHASE1B_NONPRODUCTION_STORE_REQUIRED',
  'PHASE1B_REVIEW_STORE_CREDENTIALS_REQUIRED',
  'PHASE1B_REVIEW_STORE_URL_INVALID',
  'PHASE1B_REVIEW_STORE_MUST_BE_SEPARATE',
  'PARENT_WORKSPACE_NOT_FOUND',
  'PARENT_SNAPSHOT_MISMATCH',
  'PARENT_WORKSPACE_STALE',
  'PARENT_OVERLAY_HEAD_MISMATCH',
  'PARENT_RELEASE_MISMATCH',
  'PARENT_REVIEWED_SNAPSHOT_MISMATCH',
  'PARENT_TRUST_ENVELOPE_MISMATCH',
  'PARENT_INSTALL_CHECKPOINT_MISMATCH',
  'CHILD_TRANSACTION_MISMATCH',
  'CHILD_ADMISSION_LINEAGE_MISMATCH',
  'CHILD_ADMISSION_ID_MISMATCH',
  'CHILD_MULTI_DOCUMENT_INSTALL_UNSUPPORTED',
  'CHILD_SOURCE_INTEGRITY_MISMATCH',
  'CHILD_INHERITED_FACT_REFUSED',
  'CHILD_WORKSPACE_CONFLICT',
  'CHILD_WORKSPACE_STATE_INVALID',
  'CHILD_ANALYSIS_SNAPSHOT_ID_MISMATCH'
]);

function argumentsFrom(argv) {
  if (argv.length === 1 && argv[0] === '--help') return { help: true };
  const values = { apply: false };
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (option === '--apply') {
      if (values.apply) throw new Error('PROCESS_REVIEW_CHILD_ARGUMENT_INVALID');
      values.apply = true;
      continue;
    }
    const field = OPTIONS.get(option);
    if (!field || values[field] != null) throw new Error('PROCESS_REVIEW_CHILD_ARGUMENT_INVALID');
    const value = argv[++index];
    if (!value || value.startsWith('--')) throw new Error('PROCESS_REVIEW_CHILD_ARGUMENT_REQUIRED');
    values[field] = value;
  }
  if ([...OPTIONS.values()].some(field => !values[field])) {
    throw new Error('PROCESS_REVIEW_CHILD_ARGUMENT_REQUIRED');
  }
  return values;
}

function exactDirectory(value, errorCode) {
  if (!path.isAbsolute(value) || path.resolve(value) !== value) throw new Error(errorCode);
  try {
    const metadata = fs.lstatSync(value);
    if (!metadata.isDirectory() || metadata.isSymbolicLink() || fs.realpathSync(value) !== value) {
      throw new Error(errorCode);
    }
  } catch (error) {
    if (error.message === errorCode) throw error;
    throw new Error(errorCode);
  }
  return value;
}

function loadExactPreviewConfig(env) {
  const config = loadReviewStoreConfig(env);
  const parsed = new URL(config.url);
  if (parsed.origin !== `https://${PREVIEW_PROJECT_REF}.supabase.co`
    || parsed.pathname !== '/' || parsed.search || parsed.hash
    || parsed.username || parsed.password) {
    throw new Error('PROCESS_REVIEW_CHILD_PREVIEW_PROJECT_MISMATCH');
  }
  return config;
}

async function readLocalInputs(options, dependencies) {
  const sourceDirectory = exactDirectory(options.sourceDirectory,
    'PROCESS_REVIEW_CHILD_SOURCE_PATH_INVALID');
  const sourcePackageDirectory = exactDirectory(options.sourcePackageDirectory,
    'PROCESS_REVIEW_CHILD_PACKAGE_PATH_INVALID');
  if (sourceDirectory === sourcePackageDirectory) {
    throw new Error('PROCESS_REVIEW_CHILD_PATHS_MUST_DIFFER');
  }
  if (!/^analysis-snapshot:[a-f0-9]{64}$/.test(options.analysisSnapshotId)) {
    throw new Error('PROCESS_REVIEW_CHILD_SNAPSHOT_ID_INVALID');
  }
  const analysisStore = dependencies.createAnalysisStore({
    directory: path.join(sourceDirectory, 'analysis'), readOnly: true
  });
  const snapshot = analysisStore.getSnapshot(options.analysisSnapshotId);
  if (!snapshot) throw new Error('PROCESS_REVIEW_CHILD_SNAPSHOT_NOT_FOUND');
  const audit = dependencies.readAudit({ snapshot, directory: sourcePackageDirectory });
  if (audit.status !== 'ready' || !audit.audit
    || audit.audit.base_analysis_snapshot_id !== snapshot.analysis_snapshot_id) {
    throw new Error('PROCESS_REVIEW_CHILD_AUDIT_NOT_READY');
  }
  try {
    await dependencies.createSourceContextReader({
      snapshot, directory: sourcePackageDirectory
    })();
  } catch {
    throw new Error('PROCESS_REVIEW_CHILD_SOURCE_BUNDLE_INVALID');
  }
  return { snapshot, audit };
}

function expectedParent(parent) {
  if (!parent || typeof parent !== 'object') throw new Error('PROCESS_REVIEW_CHILD_PARENT_NOT_FOUND');
  const expected = {
    analysis_snapshot_id: parent.analysis_snapshot_id,
    version: parent.version,
    overlay_head_id: parent.state?.overlay_head_id,
    active_release_id: parent.state?.release_pointer?.active_release_id
  };
  if (typeof expected.analysis_snapshot_id !== 'string'
    || !Number.isSafeInteger(expected.version)
    || typeof expected.overlay_head_id !== 'string'
    || typeof expected.active_release_id !== 'string') {
    throw new Error('PROCESS_REVIEW_CHILD_PARENT_INVALID');
  }
  return expected;
}

function assertEmptyChildTrust(child, snapshotId) {
  if (!child || child.analysis_snapshot_id !== snapshotId || child.version !== 0
    || child.state?.analysis_snapshot?.analysis_snapshot_id !== snapshotId) {
    throw new Error('PROCESS_REVIEW_CHILD_POST_READ_MISMATCH');
  }
  if (!isDeepStrictEqual(child.state.trust_envelopes, {})
    || !isDeepStrictEqual(child.state.reviewed_snapshots, {})
    || !isDeepStrictEqual(child.state.releases, {})
    || !isDeepStrictEqual(child.state.release_pointer,
      { active_release_id: null, former_release_id: null })) {
    throw new Error('PROCESS_REVIEW_CHILD_TRUST_NOT_EMPTY');
  }
  if (child.state.overlay_head_id !== null
    || !isDeepStrictEqual(child.state.review_overlays, [])
    || !isDeepStrictEqual(child.state.review_comments, [])
    || !isDeepStrictEqual(child.state.coverage_confirmations, [])
    || !isDeepStrictEqual(child.state.replay_issues, [])
    || child.state.parent_workspace_ref !== null) {
    throw new Error('PROCESS_REVIEW_CHILD_HISTORY_NOT_EMPTY');
  }
}

async function applyInstallation(snapshot, dependencies) {
  const config = loadExactPreviewConfig(dependencies.getEnv());
  const client = dependencies.createClient(config.url, config.serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  const store = dependencies.createReviewStore({ client });
  const parentBefore = await store.readByWorkspaceKey(METSERA_REFINEMENT_WORKSPACE_KEY);
  const request = {
    parent_workspace_key: METSERA_REFINEMENT_WORKSPACE_KEY,
    expected_parent: expectedParent(parentBefore),
    child_workspace_key: METSERA_PHASE1C_WORKSPACE_KEY,
    child_analysis_snapshot: snapshot
  };
  const installed = await store.installChildWorkspace(request);
  const retried = await store.installChildWorkspace(request);
  if (!isDeepStrictEqual(installed, retried)) throw new Error('PROCESS_REVIEW_CHILD_RETRY_MISMATCH');
  const childAfter = await store.readByWorkspaceKey(METSERA_PHASE1C_WORKSPACE_KEY);
  const parentAfter = await store.readByWorkspaceKey(METSERA_REFINEMENT_WORKSPACE_KEY);
  if (!isDeepStrictEqual(parentBefore, parentAfter)) throw new Error('PROCESS_REVIEW_CHILD_PARENT_CHANGED');
  if (!isDeepStrictEqual({ analysis_snapshot_id: installed.analysis_snapshot_id,
    version: installed.version, state: installed.state }, childAfter)) {
    throw new Error('PROCESS_REVIEW_CHILD_POST_READ_MISMATCH');
  }
  assertEmptyChildTrust(childAfter, snapshot.analysis_snapshot_id);
  return {
    mode: 'apply',
    workspace_key: METSERA_PHASE1C_WORKSPACE_KEY,
    analysis_snapshot_id: childAfter.analysis_snapshot_id,
    version: childAfter.version,
    identical_retry: true,
    parent_unchanged: true,
    child_trust_empty: true,
    child_review_history_empty: true
  };
}

const DEFAULT_DEPENDENCIES = Object.freeze({
  createAnalysisStore: createFilePhase1AStore,
  readAudit: readSavedCandidateSourceAudit,
  createSourceContextReader: createSavedProcessSourceContextReader,
  getEnv: () => process.env,
  createClient,
  createReviewStore: createSupabasePhase1BStore
});

async function main(argv = process.argv.slice(2), dependencies = DEFAULT_DEPENDENCIES) {
  const options = argumentsFrom(argv);
  if (options.help) {
    process.stdout.write('Usage: node scripts/install-process-review-child.js --source-directory ABSOLUTE_PATH --source-package-directory ABSOLUTE_PATH --analysis-snapshot-id ID [--apply]\n');
    return;
  }
  const { snapshot, audit } = await readLocalInputs(options, dependencies);
  const result = options.apply
    ? await applyInstallation(snapshot, dependencies)
    : {
        mode: 'dry-run',
        analysis_snapshot_id: snapshot.analysis_snapshot_id,
        candidate_source_audit_id: audit.candidate_source_audit_id,
        remote_write_attempted: false
      };
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

function safeError(error) {
  const message = error && typeof error.message === 'string' ? error.message : '';
  return SAFE_ERRORS.has(message) ? message : 'PROCESS_REVIEW_CHILD_INSTALL_FAILED';
}

if (require.main === module) main().catch(error => {
  process.stderr.write(`${safeError(error)}\n`);
  process.exitCode = 1;
});

module.exports = {
  PREVIEW_PROJECT_REF,
  applyInstallation,
  argumentsFrom,
  loadExactPreviewConfig,
  main,
  readLocalInputs,
  safeError
};
