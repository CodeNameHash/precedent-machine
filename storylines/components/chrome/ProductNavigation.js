'use strict';
const React = require('react');
const Link = require('next/link').default || require('next/link');
const styles = require('./ProductNavigation.module.css');

function productNavigationItems({ pathname, jobId = null, dealId = null, storylineReleaseId = null,
  privateTools = false }) {
  const items = [{ href: '/storylines/deals', label: 'Deals', current: pathname === '/storylines/deals' }];
  if (privateTools) items.push({ href: '/storylines/companies', label: 'Companies', current: pathname.startsWith('/storylines/companies') },
    { href: '/storylines/explore', label: 'General search', current: pathname === '/storylines/explore' },
    { href: '/storylines/terms', label: 'Agreement wording', current: pathname.startsWith('/storylines/terms') },
    { href: '/research/compare', label: 'Compare biotech deals', current: false },
    { href: '/research/seed', label: 'Biotech research', current: false });
  if (dealId && jobId) items.push({ href: `/storylines/deals/${encodeURIComponent(dealId)}?job_id=${encodeURIComponent(jobId)}`
    + (storylineReleaseId ? `&storyline_release_id=${encodeURIComponent(storylineReleaseId)}` : ''),
    label: 'Current deal', current: pathname === '/storylines/deals/[dealId]' });
  return items;
}
function savedDealHref({ transaction_id: dealId, ordinary_analysis_job_id: jobId,
  storyline_release_id: releaseId = null }) {
  return `/storylines/deals/${encodeURIComponent(dealId)}?job_id=${encodeURIComponent(jobId)}`
    + (releaseId ? `&storyline_release_id=${encodeURIComponent(releaseId)}` : '');
}
function ProductNavigation({ jobId = null, dealId = null, storylineReleaseId = null,
  pathname = '', privateTools = false, reading = false }) {
  const h = React.createElement;
  return h('header', { className: `${styles.header} ${styles.reading}` }, h(Link, { href: '/storylines/deals', className: styles.brand }, 'Deal Storylines'),
    h('nav', { 'aria-label': 'Product navigation' }, productNavigationItems({ pathname, jobId,
      dealId, storylineReleaseId, privateTools }).map(item =>
      h(Link, { key: item.href, href: item.href, className: styles.link,
        'aria-current': item.current ? 'page' : undefined }, item.label))));
}
module.exports = ProductNavigation;
module.exports.default = ProductNavigation;
module.exports.productNavigationItems = productNavigationItems;
module.exports.savedDealHref = savedDealHref;
