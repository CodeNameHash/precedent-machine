'use strict';

// The signed-in subject of a request, for a handler that must attribute a
// write to the person rather than to a field the request supplied.
// middleware.js has already refused requests without a valid session; this
// reads the same signed cookie again to learn who it is. Used by the older
// Sale Process APIs (storylines/lib/server/legacy-review-route.js).

const { extractSessionCookie } = require('./cookies');
const { verifySessionToken } = require('./session');

async function sessionReviewer(req, env = process.env) {
  const token = extractSessionCookie((req.headers || {}).cookie);
  if (!token || !env.SESSION_SECRET) return null;
  const result = await verifySessionToken(token, { secret: env.SESSION_SECRET });
  if (!result.valid || typeof result.claims?.sub !== 'string' || !result.claims.sub) return null;
  return { reviewer_id: result.claims.sub };
}

module.exports = { sessionReviewer };
