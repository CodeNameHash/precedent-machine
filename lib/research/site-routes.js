'use strict';

const legacyPage = /^\/(?:admin|analysed|compare|corrections-review|deals|demo|design|frankenstein|library|newhome|provisions|query|review(?:-v[12])?|storylines)(?:\/|$)/;

const RUN_ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const RUN_PAGE = new RegExp(`^/review/product/${RUN_ID}(?:/provisions)?$`);
const PRODUCT_API = new RegExp(`^/api/product/(?:intake|runs|feedback|reviewers|compare/market|analysis/${RUN_ID}(?:/(?:run|identity|preview))?|review/${RUN_ID}(?:/(?:source|status))?)$`);

// Historical bookmarks land on the current cohort. A programmatic request
// cannot use a retired search/export surface to query the archived corpus.
function siteRouteAction(pathname) {
  if (pathname === '/.DS_Store' || pathname.startsWith('/generated/') || pathname.startsWith('/archive/')) return 'gone';
  if (/^\/storylines(?:\/(?:deals|companies|explore|compare|search|summary|terms|trust))?$/.test(pathname) ||
      /^\/storylines\/companies\/[a-zA-Z0-9:_-]+$/.test(pathname) || /^\/storylines\/(?:terms|deals)\/[a-f0-9]{64}$/.test(pathname)) return 'continue';
  if (/^\/api\/research\/review\/(?:d11|d13|d42|d52|d87|d130|d1025|d1045)$/.test(pathname)) return 'continue';
  // Product intake and run review (Ben, 2026-12-16: expose intake on
  // production). Only the run surface: the intake page, one run's review and
  // provisions preview, and the APIs those pages call. Every product API
  // authenticates before data (tests/product-route-auth-before-data.test.js).
  if (pathname === '/review' || RUN_PAGE.test(pathname) || PRODUCT_API.test(pathname)) return 'continue';
  if (pathname.startsWith('/api/') && ![
    '/api/auth/login','/api/auth/logout','/api/auth/session','/api/research/seed','/api/research/agreement',
    '/api/research/published-agreement','/api/research/storyline','/api/research/storyline-search','/api/research/deal-search','/api/cron/edgar-watch',
  ].includes(pathname)) return 'gone';
  return legacyPage.test(pathname) ? 'redirect' : 'continue';
}

module.exports = { siteRouteAction };
