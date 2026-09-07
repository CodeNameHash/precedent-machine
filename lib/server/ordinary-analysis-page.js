'use strict';

const { authenticateReviewer } = require('./phase1b-review-route');

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;

function linkedJobId(query, allowJobLink) {
  const keys = Object.keys(query || {});
  if (keys.length === 0) return null;
  if (!allowJobLink || keys.length !== 1 || keys[0] !== 'job_id'
    || Array.isArray(query.job_id) || !JOB_ID.test(query.job_id || '')) return undefined;
  return query.job_id;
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
  const selectedJobId = linkedJobId(query, allowJobLink);
  if (selectedJobId === undefined) return { notFound: true };
  return { props: { unavailable: null,
    ...(selectedJobId === null ? {} : { linkedJobId: selectedJobId }) } };
}

module.exports = { resolveOrdinaryAnalysisPage };
