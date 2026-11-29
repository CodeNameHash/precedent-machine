'use strict';

const { authenticateReviewer, assertSameOriginWrite }
  = require('./phase1b-review-route');
const { createOrdinaryItemCommentsRuntime }
  = require('./ordinary-item-comments-runtime');

function reject(res, status, error) {
  if (status === 401) res.setHeader('WWW-Authenticate',
    'Basic realm="Deal Storylines review", charset="UTF-8"');
  return res.status(status).json({ error });
}
function one(value) { return Array.isArray(value) ? null : value; }
function release(value) { return value === undefined || value === '' ? null : value; }
function header(req, name) {
  const value = req.headers?.[name] ?? req.headers?.[name.toLowerCase()];
  return Array.isArray(value) ? null : value;
}
function createOrdinaryItemCommentsHandler({ env = process.env,
  runtimeProvider = () => createOrdinaryItemCommentsRuntime({ env }) } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Vary', 'Authorization');
    if (env.VERCEL_ENV !== 'preview') return reject(res, 404, 'not_found');
    try {
      const reviewer = authenticateReviewer(req, env);
      if (!['GET', 'POST'].includes(req.method)) {
        res.setHeader('Allow', 'GET, POST');
        return reject(res, 405, 'method_not_allowed');
      }
      if (req.method === 'GET') {
        const query = req.query || {};
        const allowed = new Set(['job_id', 'analysis_snapshot_id',
          'ordinary_chronological_account_id', 'occurrence_id', 'storyline_release_id',
          'after', 'limit']);
        if (Object.keys(query).some(key => !allowed.has(key))
          || Object.values(query).some(Array.isArray)
          || (query.limit !== undefined && !/^(?:[1-9]|1\d|20)$/.test(query.limit))) {
          throw new Error('INPUT_INVALID');
        }
        const limit = query.limit === undefined ? 20 : Number(query.limit);
        const runtime = await runtimeProvider();
        return res.status(200).json(await runtime.list({ job_id: one(query.job_id),
          analysis_snapshot_id: one(query.analysis_snapshot_id),
          ordinary_chronological_account_id: one(query.ordinary_chronological_account_id),
          occurrence_id: one(query.occurrence_id),
          storyline_release_id: release(one(query.storyline_release_id)),
          after: query.after === undefined || query.after === '' ? null : one(query.after), limit }));
      }
      assertSameOriginWrite(req);
      const input = req.body;
      const postKeys = ['job_id', 'analysis_snapshot_id',
        'ordinary_chronological_account_id', 'occurrence_id', 'storyline_release_id',
        'comment_request_id', 'text'];
      if (!/^application\/json(?:\s*;|$)/i.test(header(req, 'content-type') || '')
        || !input || typeof input !== 'object' || Array.isArray(input)
        || Reflect.ownKeys(input).length !== postKeys.length
        || !postKeys.every(key => Object.hasOwn(input, key))) throw new Error('INPUT_INVALID');
      const runtime = await runtimeProvider();
      return res.status(200).json(await runtime.append({ ...input,
        reviewer_id: reviewer.reviewer_id }));
    } catch (error) {
      const message = error?.message || String(error);
      if (message === 'PHASE1B_AUTH_REQUIRED') return reject(res, 401, 'authentication_required');
      if (message === 'PHASE1B_CROSS_ORIGIN_FORBIDDEN') return reject(res, 403, 'cross_origin_forbidden');
      if (/OCCURRENCE_NOT_FOUND/.test(message)) return reject(res, 404, 'item_not_found');
      if (/REQUEST_CONFLICT|BINDING_MISMATCH|CURSOR_INVALID/.test(message)) {
        return reject(res, 409, message);
      }
      if (/INPUT_INVALID/.test(message)) return reject(res, 422, 'invalid_request');
      return reject(res, 503, 'item_comments_unavailable');
    }
  };
}

module.exports = { createOrdinaryItemCommentsHandler };
