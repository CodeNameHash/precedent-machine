'use strict';

const { authenticateReviewer, assertSameOriginWrite }
  = require('./phase1b-review-route');
const { createCompiledComparisonAvailabilityRuntime } = require('./compiled-comparison-availability');

const MAX_BODY_BYTES = 32 * 1024;

function setPrivateHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Vary', 'Authorization');
}
function availableEnvironment(env) {
  return env.VERCEL_ENV === 'preview'
    || (env.VERCEL_ENV !== 'production' && env.NODE_ENV === 'development');
}
function defaultRuntime(env) {
  const digest = env.STORYLINES_COMPARISON_COMPILED_SHA256;
  if (digest !== undefined || env.STORYLINES_COMPARISON_COMPILED_PATH !== undefined) {
    if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)
      || ['STORYLINES_COMPARISON_COMPILED_PATH', 'STORYLINES_COMPARISON_PACKAGE_SHA256',
        'STORYLINES_COMPARISON_PACKAGE_PATH', 'STORYLINES_COMPARISON_COLLECTION_SHA256',
        'STORYLINES_COMPARISON_COLLECTION_PATH'].some(key => env[key] !== undefined)) {
      throw Error('ORDINARY_ANALYSIS_COMPARISON_RUNTIME_CONFIG_INVALID');
    }
    return createCompiledComparisonAvailabilityRuntime({ rootDirectory: require('../root').storylinesRoot(),
      compiled: { path: 'server-data/ordinary-analysis-comparison/compiled-availability.json', sha256: digest } });
  }
  const { createOrdinaryAnalysisComparisonRuntime, loadOrdinaryAnalysisComparisonPackage,
    loadOrdinaryAnalysisComparisonCollection } = require('./ordinary-analysis-comparison-runtime');
  const collection = loadOrdinaryAnalysisComparisonCollection(env);
  if (collection) return createOrdinaryAnalysisComparisonRuntime({ env, ...collection });
  return createOrdinaryAnalysisComparisonRuntime({ env,
    comparisonPackage: loadOrdinaryAnalysisComparisonPackage(env) });
}

async function loadOrdinaryAnalysisComparisonPage({ req, res, env = process.env,
  runtimeProvider } = {}) {
  if (!availableEnvironment(env)) return { notFound: true };
  setPrivateHeaders(res);
  try { authenticateReviewer(req, env); }
  catch {
    res.statusCode = 401;
    res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
    return { props: { initialAvailability: null, authenticationRequired: true } };
  }
  const runtime = await (runtimeProvider ? runtimeProvider() : defaultRuntime(env));
  if (typeof runtime?.getAvailability !== 'function') throw new Error('RUNTIME_INVALID');
  return { props: { initialAvailability: await runtime.getAvailability(),
    authenticationRequired: false } };
}

function createOrdinaryAnalysisComparisonHandler({ env = process.env, runtimeProvider } = {}) {
  let retained;
  const provide = runtimeProvider || (() => {
    retained ??= defaultRuntime(env); return retained;
  });
  return async function handler(req, res) {
    setPrivateHeaders(res);
    const reject = (status, error) => res.status(status).json({ error });
    if (!availableEnvironment(env)) return reject(404, 'not_found');
    try { authenticateReviewer(req, env); }
    catch {
      res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
      return reject(401, 'authentication_required');
    }
    if (!['GET', 'POST'].includes(req.method)) {
      res.setHeader('Allow', 'GET, POST'); return reject(405, 'method_not_allowed');
    }
    try {
      const runtime = await provide();
      if (typeof runtime?.getAvailability !== 'function'
        || typeof runtime?.compare !== 'function') throw new Error('RUNTIME_INVALID');
      if (req.method === 'GET') {
        const bodyPresent = req.body != null && req.body !== ''
          && (typeof req.body !== 'object' || Array.isArray(req.body)
            || Object.keys(req.body).length !== 0);
        if (bodyPresent
          || (req.headers?.['content-length'] != null
            && req.headers['content-length'] !== '0')
          || req.headers?.['transfer-encoding'] != null) return reject(400, 'invalid_request');
        if (Object.keys(req.query || {}).length !== 0) {
          if (typeof runtime.readSaved !== 'function') return reject(400, 'invalid_request');
          return res.status(200).json(await runtime.readSaved(req.query));
        }
        return res.status(200).json(await runtime.getAvailability());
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
      return res.status(200).json(await runtime.compare(req.body));
    } catch (error) {
      if (/_QUERY_INVALID$/.test(error.message || '')) return reject(400, 'invalid_request');
      if (/_NOT_AVAILABLE$/.test(error.message || '')) {
        return reject(409, 'comparison_not_available');
      }
      return reject(503, 'analysis_comparison_unavailable');
    }
  };
}

module.exports = { createOrdinaryAnalysisComparisonHandler,
  loadOrdinaryAnalysisComparisonPage };
