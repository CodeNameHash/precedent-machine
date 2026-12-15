'use strict';

const { authenticateReviewer, assertSameOriginWrite } = require('./phase1b-review-route');
const { assertOrdinaryAnalysisOutcome } = require('../storylines/ordinary-analysis-job');
const { createOrdinaryAnalysisJobRuntime } = require('./ordinary-analysis-job-runtime');

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const SAFE_NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === [...keys].sort().join(',');
}

function publicResult(job) {
  const retry = Object.hasOwn(job || {}, 'retry_of_job_id');
  if (!exactKeys(job, ['ordinary_analysis_job_id', 'selection_key', 'status', 'version',
    'created_at', 'updated_at', 'outcome', ...(retry ? ['retry_of_job_id'] : [])])
    || !JOB_ID.test(job.ordinary_analysis_job_id)
    || (retry && !JOB_ID.test(job.retry_of_job_id || ''))
    || typeof job.selection_key !== 'string' || !SAFE_NAME.test(job.selection_key)
    || !Number.isSafeInteger(job.version) || job.version < 0
    || typeof job.created_at !== 'string' || Number.isNaN(Date.parse(job.created_at))
    || typeof job.updated_at !== 'string' || Number.isNaN(Date.parse(job.updated_at))) {
    throw new Error('ORDINARY_ANALYSIS_PUBLIC_RESULT_INVALID');
  }
  assertOrdinaryAnalysisOutcome(job.status, job.outcome);
  return job;
}

function createOrdinaryAnalysisJobHandler({ env = process.env,
  runtimeProvider = () => createOrdinaryAnalysisJobRuntime({ env }) } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Vary', 'Authorization');
    const reject = (code, error) => res.status(code).json({ error });
    if (env.VERCEL_ENV === 'production'
      || (env.VERCEL_ENV !== 'preview' && env.NODE_ENV !== 'development')) {
      return reject(404, 'not_found');
    }
    try {
      authenticateReviewer(req, env);
      if (!['GET', 'POST'].includes(req.method)) {
        res.setHeader('Allow', 'GET, POST');
        return reject(405, 'method_not_allowed');
      }
      const query = req.query || {};
      if (req.method === 'GET') {
        const chainRequest = exactKeys(query, ['root_job_id'])
          && typeof query.root_job_id === 'string' && JOB_ID.test(query.root_job_id);
        if (!exactKeys(query, []) && !chainRequest && (!exactKeys(query, ['job_id'])
          || typeof query.job_id !== 'string' || !JOB_ID.test(query.job_id))) {
          return reject(400, 'invalid_request');
        }
        const runtime = await runtimeProvider();
        if (chainRequest) {
          const jobs = await runtime.readRecoveryChain(query.root_job_id);
          if (jobs === null) return reject(404, 'job_not_found');
          return res.status(200).json({ jobs: jobs.map(publicResult) });
        }
        if (!query.job_id) return res.status(200).json({ selections: runtime.listSelections() });
        const job = await runtime.read(query.job_id);
        if (job === null) return reject(404, 'job_not_found');
        const result = publicResult(job);
        if (result.ordinary_analysis_job_id !== query.job_id) {
          throw new Error('ORDINARY_ANALYSIS_PUBLIC_RESULT_INVALID');
        }
        return res.status(200).json(result);
      }
      assertSameOriginWrite(req);
      if (!exactKeys(query, [])) return reject(400, 'invalid_request');
      if (typeof req.headers?.['content-type'] !== 'string'
        || !/^application\/json(?:\s*;[^\r\n]*)?$/i.test(req.headers['content-type'])) {
        return reject(415, 'json_required');
      }
      if (req.body?.action === 'RETRY_FAILED') {
        if (!exactKeys(req.body, ['action', 'ordinary_source_intake_id', 'failed_job_id',
          'request_nonce']) || !/^ordinary-source-intake:[a-f0-9]{64}$/.test(
          req.body.ordinary_source_intake_id || '') || !JOB_ID.test(req.body.failed_job_id || '')
          || !UUID.test(req.body.request_nonce || '')) return reject(400, 'invalid_request');
        const runtime = await runtimeProvider();
        return res.status(202).json(publicResult(await runtime.retryFailed(req.body)));
      }
      if (!exactKeys(req.body, ['selection_key', 'request_nonce'])
        || typeof req.body.selection_key !== 'string' || !SAFE_NAME.test(req.body.selection_key)
        || typeof req.body.request_nonce !== 'string' || !UUID.test(req.body.request_nonce)) {
        return reject(400, 'invalid_request');
      }
      const runtime = await runtimeProvider();
      return res.status(202).json(publicResult(await runtime.enqueue(req.body)));
    } catch (error) {
      if (error.message === 'PHASE1B_AUTH_REQUIRED') {
        res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
        return reject(401, 'authentication_required');
      }
      if (error.message === 'PHASE1B_CROSS_ORIGIN_FORBIDDEN') return reject(403, 'cross_origin_forbidden');
      if (error.message === 'ORDINARY_ANALYSIS_SELECTION_UNKNOWN') return reject(422, 'selection_unavailable');
      return reject(503, 'analysis_jobs_unavailable');
    }
  };
}

module.exports = { createOrdinaryAnalysisJobHandler };
