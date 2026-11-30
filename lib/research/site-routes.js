'use strict';

const legacyPage = /^\/(?:admin|analysed|compare|corrections-review|deals|demo|design|frankenstein|library|newhome|provisions|query|review(?:-v[12])?|storylines)(?:\/|$)/;

// Historical bookmarks land on the current cohort. A programmatic request
// cannot use a retired search/export surface to query the archived corpus.
function siteRouteAction(pathname) {
  if (pathname === '/.DS_Store' || pathname.startsWith('/generated/') || pathname.startsWith('/archive/')) return 'gone';
  if (/^\/storylines(?:\/(?:deals|companies|explore|compare|search|summary|terms|trust))?$/.test(pathname) ||
      /^\/storylines\/companies\/[a-zA-Z0-9:_-]+$/.test(pathname) || /^\/storylines\/(?:terms|deals)\/[a-f0-9]{64}$/.test(pathname)) return 'continue';
  if (/^\/api\/research\/review\/(?:d11|d13|d42|d52|d87|d130|d1025|d1045)$/.test(pathname)) return 'continue';
  if (pathname.startsWith('/api/') && ![
    '/api/auth/login','/api/auth/logout','/api/auth/session','/api/research/seed','/api/research/agreement',
    '/api/research/published-agreement','/api/research/storyline','/api/research/storyline-search','/api/research/deal-search','/api/cron/edgar-watch',
  ].includes(pathname)) return 'gone';
  return legacyPage.test(pathname) ? 'redirect' : 'continue';
}

module.exports = { siteRouteAction };
