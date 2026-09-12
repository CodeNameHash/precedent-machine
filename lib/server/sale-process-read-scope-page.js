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
const VIEWS = new Set(['account', 'overview', 'proposals', 'documents', 'advisers', 'inspection']);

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

async function readDisplayMetadata(jobId, env, jobStoreProvider) {
  const job = await (await jobStoreProvider()).readJob(jobId);
  assertOrdinaryAnalysisJob(job);
  if (job.ordinary_analysis_job_id !== jobId || job.status !== 'READY') throw new Error('SCOPE_INVALID');
  const selectionKey = job.request.public.selection_key;
  const catalogue = createOrdinaryAnalysisSelectionCatalogue(
    env.STORYLINES_ANALYSIS_SELECTIONS_JSON);
  const selection = catalogue.listSelections().find(row => row.selection_key === selectionKey);
  if (!selection) return { job, displayMetadata: null };
  if (!isDeepStrictEqual(catalogue.resolve(selectionKey), job.request.binding)) {
    throw new Error('SCOPE_INVALID');
  }
  return { job, displayMetadata: {
    sourceSelectionKey: selectionKey, title: selection.label } };
}

function bindDisplayMetadata(metadata, loaded) {
  if (metadata.job.ordinary_analysis_job_id !== loaded.ordinary_analysis_job_id
    || metadata.job.outcome.analysis_run_id !== loaded.analysis_run_id
    || metadata.job.outcome.analysis_snapshot_id !== loaded.analysis_snapshot_id) {
    throw new Error('SCOPE_INVALID');
  }
  return metadata.displayMetadata;
}

async function resolveSaleProcessReadScopePage({ req, res, params = {}, query = {},
  env = process.env } = {}, { runtimeProvider = () => createOrdinaryAnalysisResultRuntime({ env }),
  servingRuntimeProvider = () => createOrdinaryAnalysisServingReadRuntime({ env }),
  jobStoreProvider = () => createJobStore(env),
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
    const metadataPromise = readDisplayMetadata(query.job_id, env, jobStoreProvider)
      .then(value => ({ value }), error => ({ error }));
    if (query.storyline_release_id === undefined) {
      const serving = await servingRuntimeProvider();
      let loaded = await (typeof serving.readReadingView === 'function'
        ? serving.readReadingView(input) : serving.readChronologicalAccountPage(input));
      let initialReadingPage = null;
      if (loaded?.reading) {
        initialReadingPage = loaded.reading;
        const { reading: omitted, ...base } = loaded;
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
