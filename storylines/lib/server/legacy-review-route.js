'use strict';

// The older correction, feedback, event-history, drafting, review and export
// APIs (pages/api/storylines/legacy/*) use privileged database and model
// clients. Standalone Deal Storylines closed them with this wrapper on
// 2026-10-29 (codex/readiness-fixes-20261028, 843a70b). Here the host session
// gate (middleware.js, lib/auth/gate.js) is the login: each route passes the
// host's lib/auth/session-reviewer.js as `authenticate`, which reads the
// signed-in identity from the session cookie rather than a second reviewer
// password. This module keeps the rest of the standalone boundary:
//   - production never serves these routes;
//   - responses are private and uncached;
//   - writes must come from the same origin;
//   - corrections and feedback are attributed to the session, never to a
//     submitted identity field;
//   - the legacy model tools also need STORYLINES_LEGACY_PUBLIC_RESEARCH_ENABLED=1,
//     because they are for public or synthetic research only.

const { assertSameOriginWrite } = require('./phase1b-review-route');

function withLegacyReviewer(handler, options = {}) {
  return async function legacyReviewRoute(req, res) {
    const env = options.env || process.env;
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Vary', 'Cookie');
    if (env.VERCEL_ENV === 'production'
      || (env.VERCEL_ENV !== 'preview' && env.NODE_ENV !== 'development')) {
      return res.status(404).json({ error: 'Unavailable' });
    }
    // No authenticate function means no identity: refuse rather than run.
    const reviewer = options.authenticate ? await options.authenticate(req, env) : null;
    if (!reviewer || typeof reviewer.reviewer_id !== 'string' || !reviewer.reviewer_id) return res.status(401).json({ error: 'authentication_required' });
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      try { assertSameOriginWrite(req); } catch {
        return res.status(403).json({ error: 'cross_origin_forbidden' });
      }
    }
    if (options.publicResearchOnly && env.STORYLINES_LEGACY_PUBLIC_RESEARCH_ENABLED !== '1') {
      return res.status(503).json({ error: 'Public or synthetic research tools are not enabled.' });
    }
    return handler(req, res, reviewer);
  };
}

module.exports = { withLegacyReviewer };
