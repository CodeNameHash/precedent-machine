'use strict';
const React = require('react');
const Link = require('next/link').default || require('next/link');
const styles = require('../../../../../storylines/components/chrome/ProductNavigation.module.css');

function productNavigationItems({ pathname, jobId = null, dealId = null, storylineReleaseId = null,
  privateTools = false }) {
  const items = [{ href: '/research/storylines/deals', label: 'Deals', current: pathname === '/research/storylines/deals' }];
  if (privateTools) items.push({ href: '/research/storylines/companies', label: 'Companies', current: pathname.startsWith('/research/storylines/companies') },
    { href: '/research/storylines/explore', label: 'General search', current: pathname === '/research/storylines/explore' },
    { href: '/research/storylines/terms', label: 'Agreement wording', current: pathname.startsWith('/research/storylines/terms') },
    { href: '/research/compare', label: 'Compare biotech deals', current: false },
    { href: '/research/seed', label: 'Biotech research', current: false });
  if (dealId && jobId) items.push({ href: `/research/storylines/deals/${encodeURIComponent(dealId)}?job_id=${encodeURIComponent(jobId)}`
    + (storylineReleaseId ? `&storyline_release_id=${encodeURIComponent(storylineReleaseId)}` : ''),
    label: 'Current deal', current: pathname === '/research/storylines/deals/[dealId]' });
  return items;
}
function savedDealHref({ transaction_id: dealId, ordinary_analysis_job_id: jobId,
  storyline_release_id: releaseId = null }) {
  return `/research/storylines/deals/${encodeURIComponent(dealId)}?job_id=${encodeURIComponent(jobId)}`
    + (releaseId ? `&storyline_release_id=${encodeURIComponent(releaseId)}` : '');
}
function ProductNavigation({ jobId = null, dealId = null, storylineReleaseId = null,
  pathname = '', privateTools = false, reading = false }) {
  const h = React.createElement;
  return h('header', { className: `${styles.header} ${styles.reading}` }, h(Link, { href: '/research/storylines/deals', className: styles.brand }, 'Deal Storylines'),
    h('nav', { 'aria-label': 'Product navigation' }, productNavigationItems({ pathname, jobId,
      dealId, storylineReleaseId, privateTools }).map(item =>
      h(Link, { key: item.href, href: item.href, className: styles.link,
        'aria-current': item.current ? 'page' : undefined }, item.label))));
}
module.exports = ProductNavigation;
module.exports.default = ProductNavigation;
module.exports.productNavigationItems = productNavigationItems;
module.exports.savedDealHref = savedDealHref;
