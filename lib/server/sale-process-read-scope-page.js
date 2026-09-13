'use strict';

const { createClient } = require('@supabase/supabase-js');
const { isDeepStrictEqual } = require('node:util');
const { authenticateReviewer } = require('./phase1b-review-route');
const { assertOrdinaryAnalysisJob } = require('../storylines/ordinary-analysis-job');
const { loadOrdinaryAnalysisJobStoreConfig, createSupabaseOrdinaryAnalysisJobStore }
  = require('./ordinary-analysis-job-store');
const { createOrdinaryAnalysisSelectionCatalogue }
  = require('./ordinary-analysis-job-runtime');
const { createOrdinaryAnalysisResultRuntime } = require('./ordinary-analysis-result-runtime');
const { createOrdinaryAnalysisServingReadRuntime }
  = require('./ordinary-analysis-serving-read-runtime');
const { CATALOGUE: TRUSTED_SAVED_SCOPES } = require('./ordinary-analysis-search-runtime');
const { projectOrdinaryAnalysisReadyResult }
  = require('./ordinary-analysis-result-route');
const { projectOrdinaryChronologicalAccount }
  = require('../client/ordinary-chronological-account');
const { assertOrdinaryChronologicalAccountPage, selectOrdinaryChronologicalAccountPage }
  = require('./ordinary-chronological-account-pages');
const { decodeReadingPage } = require('../client/ordinary-reading-client');
const { selectReadingPage } = require('./ordinary-reading-pages');

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const RELEASE_ID = /^storyline-release:[a-f0-9]{64}$/;
const VIEWS = new Set(['account', 'overview', 'proposals', 'meetings', 'documents', 'advisers', 'inspection']);

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function legacyQuery(query) {
  if (exactKeys(query, ['dealId'])) return true;
  return exactKeys(query, ['dealId', 'page']) && !Array.isArray(query.page)
    && /^[1-9][0-9]*$/.test(query.page || '');
}

function createJobStore(env) {
  const config = loadOrdinaryAnalysisJobStoreConfig(env);
  const client = createClient(config.url, config.serviceKey,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  return createSupabaseOrdinaryAnalysisJobStore({ client });
}

function trustedSavedScopeMetadata(job, catalogue) {
  if (!Array.isArray(catalogue)) throw new Error('SCOPE_INVALID');
  const matches = catalogue.filter(row => row?.ordinary_analysis_job_id
    === job.ordinary_analysis_job_id);
  if (matches.length === 0) return null;
  if (matches.length !== 1) throw new Error('SCOPE_INVALID');
  const row = matches[0];
  if (!exactKeys(row, ['scope_key', 'label', 'lane', 'transaction_id',
    'ordinary_analysis_job_id', 'selection_key', 'source_bundle_id', 'analysis_run_id',
    'analysis_snapshot_id', 'candidate_source_audit_id', 'storyline_release_id'])
    || typeof row.label !== 'string' || !row.label.trim() || row.label.length > 160
    || /[\u0000-\u001f\u007f]/.test(row.label)
    || !['DRAFT', 'REVIEWED'].includes(row.lane)
    || row.selection_key !== job.request.public.selection_key
    || row.source_bundle_id !== job.request.binding.source_bundle_id
    || row.analysis_run_id !== job.outcome.analysis_run_id
    || row.analysis_snapshot_id !== job.outcome.analysis_snapshot_id
    || row.candidate_source_audit_id !== job.outcome.candidate_source_audit_id
    || (row.lane === 'DRAFT' ? row.storyline_release_id !== null
      : !RELEASE_ID.test(row.storyline_release_id || ''))) throw new Error('SCOPE_INVALID');
  const title = row.lane === 'DRAFT' && row.label.endsWith(', saved draft')
    ? row.label.slice(0, -', saved draft'.length) : row.label;
  return { displayMetadata: { sourceSelectionKey: row.selection_key, title },
    trustedScope: row };
}

async function readDisplayMetadata(jobId, env, jobStoreProvider, trustedSavedScopes, requestedReleaseId = null) {
  const job = await (await jobStoreProvider()).readJob(jobId);
  assertOrdinaryAnalysisJob(job);
  if (job.ordinary_analysis_job_id !== jobId || job.status !== 'READY') throw new Error('SCOPE_INVALID');
  const selectionKey = job.request.public.selection_key;
  const catalogue = createOrdinaryAnalysisSelectionCatalogue(
    env.STORYLINES_ANALYSIS_SELECTIONS_JSON);
  const selection = catalogue.listSelections().find(row => row.selection_key === selectionKey);
  if (!selection) return { job, ...(trustedSavedScopeMetadata(job, trustedSavedScopes)
    || { displayMetadata: null, trustedScope: null }) };
  if (!isDeepStrictEqual(catalogue.resolve(selectionKey), job.request.binding)) {
    throw new Error('SCOPE_INVALID');
  }
  const trusted = trustedSavedScopeMetadata(job, trustedSavedScopes);
  if (trusted?.trustedScope.storyline_release_id === requestedReleaseId) return { job, ...trusted };
  return { job, displayMetadata: {
    sourceSelectionKey: selectionKey, title: selection.label }, trustedScope: null };
}

function bindDisplayMetadata(metadata, loaded) {
  if (metadata.job.ordinary_analysis_job_id !== loaded.ordinary_analysis_job_id
    || metadata.job.outcome.analysis_run_id !== loaded.analysis_run_id
    || metadata.job.outcome.analysis_snapshot_id !== loaded.analysis_snapshot_id) {
    throw new Error('SCOPE_INVALID');
  }
  if (metadata.trustedScope) {
    const scope = metadata.trustedScope;
    const expectedReadScope = scope.lane === 'DRAFT'
      ? { analysis_run_id: scope.analysis_run_id }
      : { storyline_release_id: scope.storyline_release_id };
    if (loaded.result?.transaction_id !== scope.transaction_id
      || !isDeepStrictEqual(loaded.result?.read_scope, expectedReadScope)) {
      throw new Error('SCOPE_INVALID');
    }
  }
  return metadata.displayMetadata;
}

async function resolveSaleProcessReadScopePage({ req, res, params = {}, query = {},
  env = process.env } = {}, { runtimeProvider = () => createOrdinaryAnalysisResultRuntime({ env }),
  servingRuntimeProvider = () => createOrdinaryAnalysisServingReadRuntime({ env }),
  jobStoreProvider = () => createJobStore(env),
  displayCatalogue = TRUSTED_SAVED_SCOPES,
  projector = projectOrdinaryAnalysisReadyResult } = {}) {
  const scopedIntent = !exactKeys(query, ['dealId']);
  const privateEnvironment = env.VERCEL_ENV !== 'production'
    && (env.VERCEL_ENV === 'preview' || env.NODE_ENV === 'development');
  if (!privateEnvironment) return legacyQuery(query) ? null : { notFound: true };
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Vary', 'Authorization');
  try { authenticateReviewer(req, env); } catch {
    res.statusCode = 401;
    res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
    return { props: { scopedSaleProcess: null,
      scopedUnavailable: 'Sign in with an authorised reviewer credential.' } };
  }
  if (!scopedIntent) return { props: { scopedSaleProcess: null,
    scopedUnavailable: 'Open Sale Process from a verified saved analysis.' } };
  const keys = ['dealId', 'job_id', ...(query.storyline_release_id === undefined
    ? [] : ['storyline_release_id']), ...(query.view === undefined ? [] : ['view'])];
  if (!exactKeys(query, keys) || Array.isArray(query.job_id) || !JOB_ID.test(query.job_id || '')
    || (query.storyline_release_id !== undefined
      && (Array.isArray(query.storyline_release_id)
        || !RELEASE_ID.test(query.storyline_release_id || '')))
    || (query.view !== undefined && (Array.isArray(query.view) || !VIEWS.has(query.view)))
    || typeof params.dealId !== 'string' || !params.dealId
    || query.dealId !== params.dealId) return { notFound: true };
  const scopedRecovery = { jobId: query.job_id,
    storylineReleaseId: query.storyline_release_id || null, view: query.view || null };
  try {
    const input = { job_id: query.job_id,
      ...(query.storyline_release_id === undefined
        ? {} : { storyline_release_id: query.storyline_release_id }) };
    const metadataPromise = readDisplayMetadata(query.job_id, env, jobStoreProvider,
      displayCatalogue, query.storyline_release_id || null)
      .then(value => ({ value }), error => ({ error }));
    if (query.storyline_release_id === undefined) {
      const serving = await servingRuntimeProvider();
      let loaded = await (typeof serving.readReadingView === 'function'
        ? serving.readReadingView(input) : serving.readChronologicalAccountPage(input));
      let initialReadingPage = null;
      if (loaded?.reading) {
        initialReadingPage = loaded.reading;
        const { reading: omitted, meeting_anchors: omittedAnchors, ...base } = loaded;
        if (omittedAnchors && (omittedAnchors.analysis_snapshot_id !== loaded.analysis_snapshot_id
          || omittedAnchors.ordinary_chronological_account_id !== initialReadingPage.ordinary_chronological_account_id)) {
          throw new Error('SCOPE_INVALID');
        }
        loaded = base;
      }
      if (loaded?.state === 'HISTORICAL_NO_ATTACHMENT') {
        if (!exactKeys(loaded, ['state', 'ordinary_analysis_job_id'])
          || loaded.ordinary_analysis_job_id !== query.job_id) throw new Error('SCOPE_INVALID');
        const historical = await (await runtimeProvider()).read(input);
        loaded = historical?.state === 'READY'
          ? { ...historical, result: selectOrdinaryChronologicalAccountPage(
            projectOrdinaryChronologicalAccount(projector(historical, query).result)) } : historical;
      }
      if (loaded?.state === 'NOT_FOUND') return { notFound: true };
      if (loaded?.state !== 'READY') return { props: { scopedSaleProcess: null,
        scopedUnavailable: 'The saved Sale Process view is not ready.', scopedRecovery } };
      const accountPage = assertOrdinaryChronologicalAccountPage(loaded.result);
      if (!exactKeys(loaded, ['state', 'ordinary_analysis_job_id', 'analysis_run_id',
        'analysis_snapshot_id', 'result']) || loaded.ordinary_analysis_job_id !== query.job_id
        || loaded.analysis_snapshot_id !== accountPage.analysis_snapshot_id
        || !exactKeys(accountPage.read_scope, ['analysis_run_id'])
        || accountPage.read_scope.analysis_run_id !== loaded.analysis_run_id) {
        throw new Error('SCOPE_INVALID');
      }
      if (accountPage.transaction_id !== params.dealId) return { notFound: true };
      if (initialReadingPage) {
        decodeReadingPage({ job_id: query.job_id, result: initialReadingPage }, {
          jobId: query.job_id, accountId: accountPage.ordinary_chronological_account_id,
          snapshotId: accountPage.analysis_snapshot_id, readScope: accountPage.read_scope });
        if (initialReadingPage.transaction_id !== accountPage.transaction_id) throw new Error('SCOPE_INVALID');
      }
      const metadata = await metadataPromise;
      if (metadata.error) throw metadata.error;
      if (query.view === 'overview') return { notFound: true };
      return { props: { scopedUnavailable: null, scopedRecovery, scopedSaleProcess: {
        jobId: query.job_id, displayMetadata: bindDisplayMetadata(metadata.value, loaded),
        storylineReleaseId: null, initialView: query.view || 'account',
        ...(initialReadingPage ? { initialReadingPage } : {}),
        initialAccountPage: accountPage } } };
    }
    const loaded = await (await runtimeProvider()).read(input);
    if (loaded?.state === 'NOT_FOUND') return { notFound: true };
    if (loaded?.state !== 'READY') return { props: { scopedSaleProcess: null,
      scopedUnavailable: 'The saved Sale Process view is not ready.', scopedRecovery } };
    const projected = projector(loaded, query);
    if (projected.result.transaction_id !== params.dealId) return { notFound: true };
    if (projected.result.scope_kind !== 'STORYLINE_RELEASE'
      || !exactKeys(projected.result.read_scope, ['storyline_release_id'])
      || projected.result.read_scope.storyline_release_id !== query.storyline_release_id) {
      throw new Error('SCOPE_INVALID');
    }
    const metadata = await metadataPromise;
    if (metadata.error) throw metadata.error;
    const account = projectOrdinaryChronologicalAccount(projected.result);
    const accountPage = assertOrdinaryChronologicalAccountPage(
      selectOrdinaryChronologicalAccountPage(account));
    const accountAvailable = accountPage.total_occurrences > 0;
    if (query.view === 'account' && !accountAvailable) return { notFound: true };
    return { props: { scopedUnavailable: null, scopedRecovery, scopedSaleProcess: {
      jobId: query.job_id, displayMetadata: bindDisplayMetadata(metadata.value, loaded),
      storylineReleaseId: projected.result.read_scope.storyline_release_id,
      initialView: query.view || (accountAvailable ? 'account' : 'overview'),
      scopeView: projected.result,
      initialReadingPage: selectReadingPage(account, {}, projected.result.facts),
      initialAccountPage: accountAvailable ? accountPage : null } } };
  } catch {
    res.statusCode = 503;
    return { props: { scopedSaleProcess: null,
      scopedUnavailable: 'The saved Sale Process view could not be verified.', scopedRecovery } };
  }
}

module.exports = { resolveSaleProcessReadScopePage };
