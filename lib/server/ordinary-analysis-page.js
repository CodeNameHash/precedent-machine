'use strict';

const { authenticateReviewer } = require('./phase1b-review-route');

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const RELEASE_ID = /^storyline-release:[a-f0-9]{64}$/;

function linkedSavedScope(query, allowJobLink) {
  const keys = Object.keys(query || {});
  if (keys.length === 0) return null;
  const expected = ['job_id', ...(query.storyline_release_id === undefined
    ? [] : ['storyline_release_id'])];
  if (!allowJobLink || keys.sort().join('\0') !== expected.sort().join('\0')
    || Array.isArray(query.job_id) || !JOB_ID.test(query.job_id || '')
    || (query.storyline_release_id !== undefined
      && (Array.isArray(query.storyline_release_id)
        || !RELEASE_ID.test(query.storyline_release_id || '')))) return undefined;
  return { jobId: query.job_id,
    storylineReleaseId: query.storyline_release_id === undefined
      ? null : query.storyline_release_id };
}

async function resolveOrdinaryAnalysisPage({ req, res, query = {}, env = process.env },
  { allowJobLink = false } = {}) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Vary', 'Authorization');
  if (env.VERCEL_ENV === 'production'
    || (env.VERCEL_ENV !== 'preview' && env.NODE_ENV === 'production')) {
    return { notFound: true };
  }
  try { authenticateReviewer(req, env); } catch {
    res.statusCode = 401;
    res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
    return { props: { unavailable: 'Sign in with an authorised reviewer credential.' } };
  }
  if(Object.hasOwn(query,'evaluation')) {
    const {isInitialRunReviewKey}=require('./initial-run-review');
    if(Object.keys(query).length!==1||!isInitialRunReviewKey(query.evaluation))return {notFound:true};
    return {props:{evaluationKey:query.evaluation,unavailable:env.VERCEL_ENV||env.NODE_ENV!=='development'
      ?'Initial-run review is available only on the local development machine.':null}};
  }
  const selectedScope = linkedSavedScope(query, allowJobLink);
  if (selectedScope === undefined) return { notFound: true };
  return { props: { unavailable: null,
    ...(selectedScope === null ? {} : { linkedJobId: selectedScope.jobId,
      ...(selectedScope.storylineReleaseId === null ? {}
        : { linkedStorylineReleaseId: selectedScope.storylineReleaseId }) }) } };
}

module.exports = { resolveOrdinaryAnalysisPage };
