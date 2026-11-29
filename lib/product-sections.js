// The product's top-level sections, in masthead order: the one list every
// masthead renders (components/chrome/TopBar.jsx, components/chrome/PwBar.jsx
// and the index page's own masthead in pages/index.js).
//
// The product has two modules over one set of deals. Deal Terms is what the
// merger agreement provides: the Index and Compare sections. Sale Process is
// how the deal was negotiated, read from the proxy's Background section:
// everything under /storylines (the code lives in storylines/).
//
// `match` is the path prefix that makes a section the current one. Review is
// the owner's queue and is shown only to an admin session. Analysed is shown
// only by the navy bar (PwBar), which is the masthead of the analysed pages;
// the white mastheads never listed it.
'use strict';

const PRODUCT_SECTIONS = Object.freeze([
  Object.freeze({ key: 'index', href: '/', label: 'Index', match: '/' }),
  Object.freeze({ key: 'analysed', href: '/analysed', label: 'Analysed', match: '/analysed', analysedBarOnly: true }),
  Object.freeze({ key: 'compare', href: '/compare', label: 'Compare', match: '/compare' }),
  Object.freeze({ key: 'sale-process', href: '/storylines/deals', label: 'Sale Process', match: '/storylines' }),
  Object.freeze({ key: 'review', href: '/review', label: 'Review', match: '/review', adminOnly: true }),
]);

/** The sections a session may see. */
function productSections({ admin = false, analysed = false } = {}) {
  return PRODUCT_SECTIONS.filter(
    (section) => (admin || !section.adminOnly) && (analysed || !section.analysedBarOnly),
  );
}

/** True when `pathname` is inside `section`. The index matches only itself. */
function isSectionActive(section, pathname = '') {
  if (section.match === '/') return pathname === '/';
  return pathname === section.match || pathname.startsWith(`${section.match}/`);
}

module.exports = { PRODUCT_SECTIONS, productSections, isSectionActive };
