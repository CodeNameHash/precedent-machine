'use strict';

const { authenticateReviewer } = require('./phase1b-review-route');

async function resolveOrdinaryAnalysisPage({ req, res, env = process.env }) {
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
  return { props: { unavailable: null } };
}

module.exports = { resolveOrdinaryAnalysisPage };
