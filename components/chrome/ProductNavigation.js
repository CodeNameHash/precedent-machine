'use strict';
const React = require('react');
const Link = require('next/link').default || require('next/link');
const styles = require('./ProductNavigation.module.css');

function productNavigationItems({ pathname, jobId = null, dealId = null, storylineReleaseId = null,
  privateTools = false }) {
  const items = [{ href: '/storylines/deals', label: 'Deals', current: pathname === '/storylines/deals' },
    privateTools
      ? { href: '/storylines/search', label: 'Search', current: pathname === '/storylines/search' }
      : { href: '/storylines', label: 'Phrasebook', current: pathname === '/storylines' }];
  if (privateTools) items.push({ href: '/storylines/compare', label: 'Compare',
    current: pathname === '/storylines/compare' }, ...(!jobId ? [{ href: '/admin/storyline-analysis', label: 'Analyse',
    current: pathname === '/admin/storyline-analysis' }] : []),
  { href: '/admin/storyline-ingest', label: 'Intake', current: pathname === '/admin/storyline-ingest' },
  { href: '/admin/launch-plan', label: 'Launch checklist', current: pathname === '/admin/launch-plan' });
  if (dealId && jobId) items.push({ href: `/storylines/deals/${encodeURIComponent(dealId)}?job_id=${encodeURIComponent(jobId)}`
    + (storylineReleaseId ? `&storyline_release_id=${encodeURIComponent(storylineReleaseId)}` : ''),
    label: 'Current deal', current: pathname === '/storylines/deals/[dealId]' });
  if (jobId) items.push({ href: `/admin/storyline-analysis?job_id=${encodeURIComponent(jobId)}`
    + (storylineReleaseId ? `&storyline_release_id=${encodeURIComponent(storylineReleaseId)}` : ''),
    label: storylineReleaseId ? 'Reviewed analysis' : 'Saved analysis', current: pathname === '/admin/storyline-analysis' });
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
  return h('header', { className: `${styles.header} ${reading?styles.reading:''}` }, h(Link, { href: '/storylines/deals', className: styles.brand }, 'Deal Storylines'),
    h('nav', { 'aria-label': 'Product navigation' }, productNavigationItems({ pathname, jobId,
      dealId, storylineReleaseId, privateTools }).map(item =>
      h(Link, { key: item.href, href: item.href, className: styles.link,
        'aria-current': item.current ? 'page' : undefined }, item.label))));
}
module.exports = ProductNavigation;
module.exports.default = ProductNavigation;
module.exports.productNavigationItems = productNavigationItems;
module.exports.savedDealHref = savedDealHref;
