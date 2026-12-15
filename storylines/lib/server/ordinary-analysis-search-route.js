'use strict';

const { authenticateReviewer, assertSameOriginWrite } = require('./phase1b-review-route');
const { createOrdinaryAnalysisSearchRuntime }
  = require('./ordinary-analysis-search-runtime');

const MAX_BODY_BYTES = 32 * 1024;

function setPrivateHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Vary', 'Authorization');
}

async function loadOrdinaryAnalysisSearchPage({ req, res, env = process.env,
  runtimeProvider } = {}) {
  if (env.VERCEL_ENV === 'production'
    || (env.VERCEL_ENV !== 'preview' && env.NODE_ENV !== 'development')) {
    return { notFound: true };
  }
  setPrivateHeaders(res);
  try { authenticateReviewer(req, env); }
  catch {
    res.statusCode = 401;
    res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
    return { props: { initialCatalogue: null, authenticationRequired: true } };
  }
  const runtime = await (runtimeProvider
    ? runtimeProvider()
    : createOrdinaryAnalysisSearchRuntime({ env }));
  if (typeof runtime?.listScopes !== 'function') throw new Error('RUNTIME_INVALID');
  return { props: { initialCatalogue: {
    schema: 'storylines-ordinary-analysis-search-catalogue/1.0.0',
    scopes: runtime.listScopes()
  }, authenticationRequired: false } };
}

function createOrdinaryAnalysisSearchHandler({ env = process.env, runtimeProvider } = {}) {
  let retained;
  const runtime = runtimeProvider || (() => {
    retained ??= createOrdinaryAnalysisSearchRuntime({ env }); return retained;
  });
  return async function handler(req, res) {
    setPrivateHeaders(res);
    const reject = (status, error) => res.status(status).json({ error });
    if (env.VERCEL_ENV === 'production'
      || (env.VERCEL_ENV !== 'preview' && env.NODE_ENV !== 'development')) {
      return reject(404, 'not_found');
    }
    try { authenticateReviewer(req, env); }
    catch {
      res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
      return reject(401, 'authentication_required');
    }
    if (!['GET', 'POST'].includes(req.method)) {
      res.setHeader('Allow', 'GET, POST'); return reject(405, 'method_not_allowed');
    }
    try {
      const selectedRuntime = await runtime();
      if (typeof selectedRuntime?.listScopes !== 'function'
        || typeof selectedRuntime?.search !== 'function') throw new Error('RUNTIME_INVALID');
      if (req.method === 'GET') {
        const bodyPresent = req.body != null && req.body !== ''
          && (typeof req.body !== 'object' || Array.isArray(req.body)
            || Object.keys(req.body).length !== 0);
        if (Object.keys(req.query || {}).length !== 0 || bodyPresent
          || (req.headers?.['content-length'] != null
            && req.headers['content-length'] !== '0')
          || req.headers?.['transfer-encoding'] != null) {
          return reject(400, 'invalid_request');
        }
        return res.status(200).json({
          schema: 'storylines-ordinary-analysis-search-catalogue/1.0.0',
          scopes: selectedRuntime.listScopes()
        });
      }
      try { assertSameOriginWrite(req); }
      catch { return reject(403, 'forbidden'); }
      if (Object.keys(req.query || {}).length !== 0
        || !/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type'] || '')) {
        return reject(400, 'invalid_request');
      }
      const declared = Number(req.headers?.['content-length']);
      const actual = Buffer.byteLength(JSON.stringify(req.body ?? null), 'utf8');
      if ((Number.isFinite(declared) && declared > MAX_BODY_BYTES) || actual > MAX_BODY_BYTES) {
        return reject(413, 'request_too_large');
      }
      return res.status(200).json(await selectedRuntime.search(req.body));
    } catch (error) {
      if (/_(?:QUERY|INPUT)_INVALID$/.test(error.message || '')) {
        return reject(400, 'invalid_request');
      }
      return reject(503, 'analysis_search_unavailable');
    }
  };
}

module.exports = { createOrdinaryAnalysisSearchHandler, loadOrdinaryAnalysisSearchPage };
