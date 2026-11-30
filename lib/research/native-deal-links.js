const storyKeys = Object.freeze({
  d42:'metsera', d64:'2seventy', d70:'intra-cellular', d95:'ambrx',
  d97:'rayzebio', d99:'karuna', d108:'mirati', d193:'momenta',
});

function nativeDealHref(deal, section) {
  const sectionName = section === 'legal-summary' ? 'agreement' : section;
  return '/research/seed?' + new URLSearchParams({deal,section:sectionName});
}

function primaryDealHref(row) {
  return '/research/seed?' + new URLSearchParams({deal:row.id});
}

const apogeeCashEvidenceHref = nativeDealHref('d13','agreement') + '&evidence=cash-per-share';

module.exports = {storyKeys, nativeDealHref, primaryDealHref, apogeeCashEvidenceHref};
