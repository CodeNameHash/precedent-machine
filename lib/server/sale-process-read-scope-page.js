'use strict';

const { authenticateReviewer } = require('./phase1b-review-route');
const { createOrdinaryAnalysisResultRuntime } = require('./ordinary-analysis-result-runtime');
const { createOrdinaryAnalysisServingReadRuntime }
  = require('./ordinary-analysis-serving-read-runtime');
const { projectOrdinaryAnalysisReadyResult }
  = require('./ordinary-analysis-result-route');
const { projectOrdinaryChronologicalAccount }
  = require('../client/ordinary-chronological-account');
const { assertOrdinaryChronologicalAccountPage, selectOrdinaryChronologicalAccountPage }
  = require('./ordinary-chronological-account-pages');

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const RELEASE_ID = /^storyline-release:[a-f0-9]{64}$/;

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

async function resolveSaleProcessReadScopePage({ req, res, params = {}, query = {},
  env = process.env } = {}, { runtimeProvider = () => createOrdinaryAnalysisResultRuntime({ env }),
  servingRuntimeProvider = () => createOrdinaryAnalysisServingReadRuntime({ env }),
  projector = projectOrdinaryAnalysisReadyResult } = {}) {
  if (env.VERCEL_ENV === 'production'
    || (env.VERCEL_ENV !== 'preview' && env.NODE_ENV !== 'development')) return null;
  const scopedIntent = ['job_id', 'storyline_release_id'].some(key => Object.hasOwn(query, key));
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
    ? [] : ['storyline_release_id'])];
  if (!exactKeys(query, keys) || Array.isArray(query.job_id) || !JOB_ID.test(query.job_id || '')
    || (query.storyline_release_id !== undefined
      && (Array.isArray(query.storyline_release_id)
        || !RELEASE_ID.test(query.storyline_release_id || '')))
    || typeof params.dealId !== 'string' || !params.dealId
    || query.dealId !== params.dealId) return { notFound: true };
  try {
    const input = { job_id: query.job_id,
      ...(query.storyline_release_id === undefined
        ? {} : { storyline_release_id: query.storyline_release_id }) };
    if (query.storyline_release_id === undefined) {
      let loaded = await (await servingRuntimeProvider()).readChronologicalAccountPage(input);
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
        scopedUnavailable: 'The saved Sale Process view is not ready.' } };
      const accountPage = assertOrdinaryChronologicalAccountPage(loaded.result);
      if (!exactKeys(loaded, ['state', 'ordinary_analysis_job_id', 'analysis_run_id',
        'analysis_snapshot_id', 'result']) || loaded.ordinary_analysis_job_id !== query.job_id
        || loaded.analysis_snapshot_id !== accountPage.analysis_snapshot_id
        || !exactKeys(accountPage.read_scope, ['analysis_run_id'])
        || accountPage.read_scope.analysis_run_id !== loaded.analysis_run_id) {
        throw new Error('SCOPE_INVALID');
      }
      if (accountPage.transaction_id !== params.dealId) return { notFound: true };
      return { props: { scopedUnavailable: null, scopedSaleProcess: {
        jobId: query.job_id, initialAccountPage: accountPage } } };
    }
    const loaded = await (await runtimeProvider()).read(input);
    if (loaded?.state === 'NOT_FOUND') return { notFound: true };
    if (loaded?.state !== 'READY') return { props: { scopedSaleProcess: null,
      scopedUnavailable: 'The saved Sale Process view is not ready.' } };
    const projected = projector(loaded, query);
    if (projected.result.transaction_id !== params.dealId) return { notFound: true };
    const accountPage = assertOrdinaryChronologicalAccountPage(
      selectOrdinaryChronologicalAccountPage(
        projectOrdinaryChronologicalAccount(projected.result)));
    return { props: { scopedUnavailable: null, scopedSaleProcess: {
      jobId: query.job_id, scopeView: projected.result,
      initialAccountPage: accountPage.total_occurrences > 0 ? accountPage : null } } };
  } catch {
    res.statusCode = 503;
    return { props: { scopedSaleProcess: null,
      scopedUnavailable: 'The saved Sale Process view could not be verified.' } };
  }
}

module.exports = { resolveSaleProcessReadScopePage };
