'use strict';

const { authenticateReviewer } = require('./phase1b-review-route');
const { createOrdinaryAnalysisWorkerHealthRuntime, validatePublicWorkerHealth }
  = require('./ordinary-analysis-worker-health-store');

function createOrdinaryAnalysisWorkerHealthHandler({ env = process.env,
  runtimeProvider = () => createOrdinaryAnalysisWorkerHealthRuntime({ env }) } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Vary', 'Authorization');
    const reject = (status, error) => res.status(status).json({ error });
    if (env.VERCEL_ENV === 'production'
      || (env.VERCEL_ENV !== 'preview' && env.NODE_ENV !== 'development')) {
      return reject(404, 'not_found');
    }
    try {
      authenticateReviewer(req, env);
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        return reject(405, 'method_not_allowed');
      }
      if (req.body != null || (req.headers?.['content-length'] != null
        && req.headers['content-length'] !== '0') || req.headers?.['transfer-encoding'] != null) {
        return reject(400, 'invalid_request');
      }
      if (!req.query || Reflect.ownKeys(req.query).length !== 0) return reject(400, 'invalid_request');
      const health = await (await runtimeProvider()).read();
      return res.status(200).json(health === null ? {
        schema: 'storylines-ordinary-analysis-worker-health-public/1.0.0',
        status: 'OFFLINE', checked_at: null, expires_at: null,
        total_durable_reserved_calls: null, absolute_call_ceiling: null, stop_reason: null
      } : validatePublicWorkerHealth(health));
    } catch (error) {
      if (error.message === 'PHASE1B_AUTH_REQUIRED') {
        res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
        return reject(401, 'authentication_required');
      }
      return reject(503, 'worker_health_unavailable');
    }
  };
}

module.exports = { createOrdinaryAnalysisWorkerHealthHandler };
