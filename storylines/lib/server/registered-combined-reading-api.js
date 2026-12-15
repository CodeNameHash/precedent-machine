'use strict';

const path = require('node:path');

const { authenticateReviewer, assertSameOriginWrite }
  = require('./phase1b-review-route');
const { createDraftNoteStore } = require('./lawyer-reading-notes');
const { createHostedRegisteredReadingNoteStore } = require('./registered-reading-note-store');
const { SOURCE_DIRECTORY }
  = require('./registered-combined-reading-runtime');
const { privateEnvironment, selectionFromQuery, readingRuntimeForSelection }
  = require('./registered-combined-reading-page');
const { isPublicCombinedPreviewRead } = require('./public-combined-preview-read-access');

const SELECTION_KEYS = ['selection_kind', 'registration_key', 'transaction_id',
  'reading_revision'];

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function splitDemandQuery(query) {
  if (!query || typeof query !== 'object' || Array.isArray(query)
    || SELECTION_KEYS.some(key => Array.isArray(query[key]))
    || ['job_id', 'storyline_release_id', 'title', 'latest']
      .some(key => query[key] !== undefined)) {
    throw new Error('REGISTERED_COMBINED_READING_API_QUERY_INVALID');
  }
  const selection = selectionFromQuery(query, query.transaction_id);
  const demand = Object.fromEntries(Object.entries(query)
    .filter(([key]) => !SELECTION_KEYS.includes(key)));
  return { selection, demand };
}

function secure(req, res, env, authenticate, allowPublicRead = false) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Vary', 'Authorization');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (!privateEnvironment(env)) return false;
  try { return authenticate(req, env) || true; } catch {
    if (allowPublicRead && isPublicCombinedPreviewRead(req, env, req.query)) return true;
    res.statusCode = 401;
    res.setHeader('WWW-Authenticate',
      'Basic realm="Deal Storylines review", charset="UTF-8"');
    res.json({ error: 'Sign in with an authorised reviewer credential.' });
    return false;
  }
}

function demandError(error) {
  if (error.message === 'READING_DEMAND_QUERY_INVALID'
    || error.message === 'REGISTERED_COMBINED_READING_API_QUERY_INVALID') {
    return [400, 'The reading request is invalid.'];
  }
  if (error.message === 'READING_DEMAND_REVISION_CHANGED') {
    return [409, 'The saved reading version changed. Reload this page.'];
  }
  if (['READING_DEMAND_EVENT_UNKNOWN', 'READING_DEMAND_SOURCE_UNKNOWN']
    .includes(error.message)) return [404, 'This saved reading item is unavailable.'];
  if (/_SELECTION_MISMATCH$|_EVENT_NOT_BOUND$|_SOURCE_NOT_BOUND$/.test(error.message)) {
    return [404, 'This saved reading item is unavailable.'];
  }
  if (error.message === 'READING_DEMAND_RESPONSE_TOO_LARGE') {
    return [413, 'This saved detail exceeds the display limit.'];
  }
  return [503, 'The saved detail could not be verified. No substitute data was loaded.'];
}

function createRegisteredCombinedReadingDemandHandler({ environment = () => process.env,
  authenticate = authenticateReviewer,
  runtimeProvider = readingRuntimeForSelection,
  processLoader = runtimeProvider === readingRuntimeForSelection
    ? require('./prepared-process-summary').loadPreparedProcessSummary : null } = {}) {
  return async (req, res) => {
    const env = environment();
    if (!privateEnvironment(env)) {
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      return res.status(404).json({ error: 'Unavailable' });
    }
    if (!secure(req, res, env, authenticate, true)) return res;
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return res.status(405).json({ error: 'Method not allowed' });
    }
    try {
      const { selection, demand } = splitDemandQuery(req.query);
      if (demand.mode === 'view' && processLoader
        && (demand.view === 'process' || demand.view === 'documents')) {
        const query = require('./lawyer-reading-demand').parseDemandQuery(demand);
        const prepared = await processLoader(selection);
        if (prepared) {
          const cached = query.view === 'process' ? prepared.process : prepared.documents;
          if (!cached) return res.status(200).json(await (await runtimeProvider(selection)).demand(selection,
            demand));
          if (query.revision !== cached.revision || query.preview_id !== cached.preview_id) {
            throw Error('READING_DEMAND_REVISION_CHANGED');
          }
          return res.status(200).json(cached);
        }
      }
      return res.status(200).json(await (await runtimeProvider(selection)).demand(selection,
        demand));
    } catch (error) {
      const [status, message] = demandError(error);
      return res.status(status).json({ error: message });
    }
  };
}

function noteInput(req) {
  const value = req.method === 'GET' ? req.query : req.body;
  const keys = [...SELECTION_KEYS, 'eventId', ...(req.method === 'PUT'
    ? ['text', 'version'] : [])];
  if (!exactKeys(value, keys) || SELECTION_KEYS.some(key =>
    typeof value[key] !== 'string') || typeof value.eventId !== 'string') {
    throw new Error('NOTE_INVALID');
  }
  return { selection: selectionFromQuery(value, value.transaction_id),
    eventId: value.eventId, ...(req.method === 'PUT'
      ? { text: value.text, version: value.version } : {}) };
}

function registeredReadingNoteStore(env) {
  if (env.VERCEL || env.VERCEL_ENV || env.NODE_ENV === 'production') {
    return createHostedRegisteredReadingNoteStore(env);
  }
  return createDraftNoteStore(path.join(require('../root').storylinesRoot(), SOURCE_DIRECTORY, 'lawyer-reading-notes'));
}

function createRegisteredCombinedReadingNotesHandler({ environment = () => process.env,
  authenticate = authenticateReviewer, sameOrigin = assertSameOriginWrite,
  runtimeProvider = readingRuntimeForSelection,
  storeProvider = registeredReadingNoteStore } = {}) {
  return async (req, res) => {
    const env = environment();
    if (!privateEnvironment(env)) {
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      return res.status(404).json({ error: 'Unavailable' });
    }
    const reviewer = secure(req, res, env, authenticate);
    if (!reviewer) return res;
    if (!['GET', 'PUT'].includes(req.method)) {
      res.setHeader('Allow', 'GET, PUT');
      return res.status(405).json({ error: 'Method not allowed' });
    }
    try {
      if (req.method === 'PUT') sameOrigin(req);
      const input = noteInput(req);
      const bound = await (await runtimeProvider(input.selection)).resolveCommentTarget(
        input.selection, input.eventId);
      const store = await storeProvider(env);
      const target = { revision: bound.event_binding.reading_revision,
        eventId: bound.event_binding.event_id };
      const result = req.method === 'GET' ? await store.load(target)
        : await store.save({ ...target, text: input.text, version: input.version,
          ...(reviewer.reviewer_id ? { reviewer_id: reviewer.reviewer_id } : {}) });
      return res.status(result.conflict ? 409 : 200).json({ ...result,
        registration_id: bound.binding.registration_id,
        binding_id: bound.binding.binding_id });
    } catch (error) {
      if (/_SELECTION_MISMATCH$|_EVENT_NOT_BOUND$/.test(error.message)) {
        return res.status(404).json({ error: 'Unknown saved reading event.' });
      }
      const invalid = ['NOTE_INVALID', 'NOTE_ID_INVALID',
        'PHASE1B_CROSS_ORIGIN_FORBIDDEN'].includes(error.message);
      return res.status(invalid ? 400 : 503).json({ error:
        'Comment could not be saved or loaded. Your draft text has not been replaced.' });
    }
  };
}

module.exports = { SELECTION_KEYS, splitDemandQuery, secure,
  createRegisteredCombinedReadingDemandHandler,
  createRegisteredCombinedReadingNotesHandler };
