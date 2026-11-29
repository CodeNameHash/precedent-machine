'use strict';

const { authenticateReviewer } = require('./phase1b-review-route');
const { loadCompiledSavedNarrative } = require('./compiled-saved-narrative');

async function loadSavedNarrativePage({ req, res, query = {}, env = process.env,
  rootDirectory = require('../root').storylinesRoot() } = {}) {
  if (!(env.VERCEL_ENV === 'preview'
    || (env.VERCEL_ENV !== 'production' && env.NODE_ENV === 'development'))) return { notFound: true };
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Vary', 'Authorization');
  res.setHeader('Pragma', 'no-cache');
  try { authenticateReviewer(req, env); }
  catch {
    res.statusCode = 401;
    res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
    return { props: { authenticationRequired: true, narrative: null } };
  }
  if (Object.keys(query).length) return { notFound: true };
  if (env.STORYLINES_SAVED_NARRATIVE_COMPILED_SHA256 === undefined) return { notFound: true };
  try {
    if (env.STORYLINES_SAVED_NARRATIVE_SHA256 !== undefined) throw Error('SAVED_NARRATIVE_CONFIG_AMBIGUOUS');
    const narrative = loadCompiledSavedNarrative({ rootDirectory,
      compiled: { path: 'server-data/saved-narrative/compiled.json',
        sha256: env.STORYLINES_SAVED_NARRATIVE_COMPILED_SHA256 } });
    return { props: { authenticationRequired: false, narrative } };
  } catch {
    res.statusCode = 503;
    return { props: { authenticationRequired: false, narrative: null } };
  }
}

module.exports = { loadSavedNarrativePage };
