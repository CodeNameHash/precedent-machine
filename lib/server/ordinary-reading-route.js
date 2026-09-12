'use strict';

const { authenticateReviewer } = require('./phase1b-review-route');
const { createOrdinaryAnalysisServingReadRuntime } = require('./ordinary-analysis-serving-read-runtime');
const { createOrdinaryAnalysisResultRuntime } = require('./ordinary-analysis-result-runtime');
const { projectOrdinaryChronologicalAccount } = require('../client/ordinary-chronological-account');
const { selectReadingPage } = require('./ordinary-reading-pages');

function createOrdinaryReadingHandler({ env = process.env,
  servingProvider = () => createOrdinaryAnalysisServingReadRuntime({ env }),
  resultProvider = () => createOrdinaryAnalysisResultRuntime({ env }) } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Vary', 'Authorization');
    if (env.VERCEL_ENV !== 'preview') return res.status(404).json({ error: 'not_found' });
    try {
      authenticateReviewer(req, env);
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        return res.status(405).json({ error: 'method_not_allowed' });
      }
      const q = req.query || {};
      if (Object.keys(q).some(key => !['job_id', 'storyline_release_id', 'bidder', 'event',
        'cursor', 'topic'].includes(key)) || Object.values(q).some(value => typeof value !== 'string')
        || !/^ordinary-analysis-job:[a-f0-9]{64}$/.test(q.job_id || '')
        || (q.storyline_release_id !== undefined
          && !/^storyline-release:[a-f0-9]{64}$/.test(q.storyline_release_id))
        || (q.cursor !== undefined && !/^reading-cursor:[a-f0-9]{64}$/.test(q.cursor))
        || ['bidder', 'event', 'topic'].some(key => (q[key] || '').length > 1000)) {
        return res.status(400).json({ error: 'invalid_request' });
      }
      let loaded = q.storyline_release_id
        ? await (await resultProvider()).read({ job_id: q.job_id,
          storyline_release_id: q.storyline_release_id })
        : await (await servingProvider()).readDraft({ job_id: q.job_id });
      if (loaded?.state === 'HISTORICAL_NO_ATTACHMENT') {
        loaded = await (await resultProvider()).read({ job_id: q.job_id });
      }
      if (loaded?.state === 'NOT_FOUND') return res.status(404).json({ error: 'not_found' });
      if (loaded?.state === 'PENDING') return res.status(202).json({ error: 'not_ready' });
      if (loaded?.state !== 'READY' || loaded.ordinary_analysis_job_id !== q.job_id
        || loaded.analysis_snapshot_id !== loaded.result?.analysis_snapshot_id
        || JSON.stringify(loaded.result?.read_scope) !== JSON.stringify(q.storyline_release_id
          ? { storyline_release_id: q.storyline_release_id }
          : { analysis_run_id: loaded.analysis_run_id })) throw new Error('READING_BINDING_INVALID');
      const account = projectOrdinaryChronologicalAccount(loaded.result);
      return res.status(200).json({ job_id: q.job_id, result: selectReadingPage(account, {
        bidder: q.bidder || '', event: q.event || '', topic: q.topic || '', cursor: q.cursor || null },
      loaded.result.facts) });
    } catch (error) {
      if (error.message === 'PHASE1B_AUTH_REQUIRED') {
        res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
        return res.status(401).json({ error: 'authentication_required' });
      }
      if (error.message === 'READING_CURSOR_INVALID') return res.status(409).json({ error: 'invalid_cursor' });
      return res.status(503).json({ error: 'reading_unavailable' });
    }
  };
}
module.exports = { createOrdinaryReadingHandler };
