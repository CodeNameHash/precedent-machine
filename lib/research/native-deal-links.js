const storyKeys = Object.freeze({
  d42:'metsera', d64:'2seventy', d70:'intra-cellular', d95:'ambrx',
  d97:'rayzebio', d99:'karuna', d108:'mirati', d193:'momenta',
});
const reviewed = new Set(['d11','d42','d52','d87','d130','d1025','d1045']);

function nativeDealHref(deal, section) {
  if (section === 'legal-summary' || section === 'agreement') {
    if (deal === 'd13') return '/research/apogee';
    if (reviewed.has(deal)) return '/research/review/' + deal;
  }
  if (Object.hasOwn(storyKeys,deal) && section === 'process') {
    return '/research/storyline?' + new URLSearchParams({deal});
  }
  return null;
}

function primaryDealHref(row) {
  if (row.story) return nativeDealHref(row.id, 'process');
  return row.precedent ? nativeDealHref(row.id, 'legal-summary') : null;
}

const apogeeCashEvidenceHref = '/research/apogee?evidence=cash-per-share';

module.exports = {storyKeys, nativeDealHref, primaryDealHref, apogeeCashEvidenceHref};
