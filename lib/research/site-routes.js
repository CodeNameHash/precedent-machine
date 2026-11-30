'use strict';

const legacyPage = /^\/(?:admin|analysed|compare|corrections-review|deals|demo|design|frankenstein|library|newhome|provisions|query|review(?:-v[12])?|storylines)(?:\/|$)/;

// Historical bookmarks land on the current cohort. A programmatic request
// cannot use a retired search/export surface to query the archived corpus.
function siteRouteAction(pathname) {
  if (pathname === '/.DS_Store' || pathname.startsWith('/generated/') || pathname.startsWith('/archive/')) return 'gone';
  if (pathname.startsWith('/api/') && ![
    '/api/auth/login','/api/auth/logout','/api/auth/session','/api/research/seed','/api/research/agreement',
    '/api/research/published-agreement','/api/cron/edgar-watch',
  ].includes(pathname)) return 'gone';
  return legacyPage.test(pathname) ? 'redirect' : 'continue';
}

module.exports = { siteRouteAction };
