'use strict';

// A storyline deal page is served at /storylines/deals/<id> by Sale Process
// and at /research/storylines/deals/<id> by the owner-only research release.
// Links returned by the server are checked against both, and nothing else.
const DEAL_PAGE_BASES = Object.freeze(['/storylines/deals', '/research/storylines/deals']);

function isDealPagePath(pathname, transactionId) {
  return DEAL_PAGE_BASES.some(base => pathname === `${base}/${encodeURIComponent(transactionId)}`);
}

module.exports = { DEAL_PAGE_BASES, isDealPagePath };
