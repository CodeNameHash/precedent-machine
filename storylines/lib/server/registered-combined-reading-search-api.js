'use strict';

const { authenticateReviewer } = require('./phase1b-review-route');
const { privateEnvironment, selectionFromQuery, searchRuntimeForSelection }
  = require('./registered-combined-reading-page');
const { isPublicCombinedPreviewRead } = require('./public-combined-preview-read-access');

const SELECTION_KEYS = ['selection_kind', 'registration_key', 'transaction_id',
  'reading_revision'];

function splitQuery(query) {
  if (!query || typeof query !== 'object' || Array.isArray(query)
    || SELECTION_KEYS.some(key => typeof query[key] !== 'string')
    || ['job_id', 'storyline_release_id', 'title', 'latest']
      .some(key => query[key] !== undefined)) {
    throw new Error('REGISTERED_COMBINED_READING_SEARCH_QUERY_INVALID');
  }
  return { selection: selectionFromQuery(query, query.transaction_id),
    search: Object.fromEntries(Object.entries(query)
      .filter(([key]) => !SELECTION_KEYS.includes(key))) };
}

function createRegisteredCombinedReadingSearchHandler({
  environment = () => process.env, authenticate = authenticateReviewer,
  runtimeProvider = searchRuntimeForSelection
} = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Vary', 'Authorization');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const env = environment();
    if (!privateEnvironment(env)) return res.status(404).json({ error: 'Unavailable' });
    try { authenticate(req, env); } catch {
      if (!isPublicCombinedPreviewRead(req, env, req.query)) {
        res.setHeader('WWW-Authenticate',
          'Basic realm="Deal Storylines review", charset="UTF-8"');
        return res.status(401).json({ error:
          'Sign in with an authorised reviewer credential.' });
      }
    }
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return res.status(405).json({ error: 'Method not allowed' });
    }
    try {
      const input = splitQuery(req.query);
      return res.status(200).json(await (await runtimeProvider(input.selection)).search(
        input.selection, input.search));
    } catch (error) {
      if(error.message.endsWith('_SIMILARITY_QUERY_UNAVAILABLE')){
        return res.status(422).json({error:'No saved similarity search is available for this question. Literal search remains available.'});
      }
      if(error.message.endsWith('_SIMILARITY_UNAVAILABLE')){
        return res.status(503).json({error:'Meaning-based search is not enabled for this reader. Literal search remains available.'});
      }
      if (error.message.includes('QUERY_INVALID')
        || error.message.includes('CURSOR_INVALID')) {
        return res.status(400).json({ error: 'Check the search fields and try again.' });
      }
      if (error.message.includes('DETAIL_UNKNOWN')
        || error.message.endsWith('_SELECTION_MISMATCH')) {
        return res.status(404).json({ error: 'This saved result is unavailable.' });
      }
      if (error.message.includes('INDEX_CHANGED')) {
        return res.status(409).json({ error:
          'The saved search version changed. Reload this page.' });
      }
      if (error.message.includes('RESPONSE_TOO_LARGE')) {
        return res.status(413).json({ error:
          'These results exceed the display limit. Narrow the search.' });
      }
      return res.status(503).json({ error:
        'The saved search could not be verified. No substitute data was loaded.' });
    }
  };
}

module.exports = { SELECTION_KEYS, splitQuery,
  createRegisteredCombinedReadingSearchHandler };
