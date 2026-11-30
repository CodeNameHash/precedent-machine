'use strict';

const index = require('./original-readings/index.json');
const { legacyPrecedent, legacyPrecedentRows } = require('./legacy-v1-precedent');

function selectedReading(deal) {
  const item = deal && index[deal.id];
  if (!item || item.target !== deal.target || item.buyer !== deal.buyer || item.announced !== deal.announced) return null;
  return { coverage:item.publishedCount ? 'published' : 'selected', ...(item.publishedCount ? {publishedCount:item.publishedCount} : {}), label:'Precedent Machine analysis', count:item.count, agreementDate:item.agreementDate, scope:item.scope };
}

function originalPrecedent(deal) {
  const selected = selectedReading(deal);
  const legacy = legacyPrecedent(deal);
  if (!selected) return legacy;
  return legacy ? {...selected, legacyCount:legacy.count} : selected;
}

const readings = {
  d13: () => require('./original-readings/d13.json'),
  d27: () => require('./original-readings/d27.json'),
  d42: () => require('./original-readings/d42.json'),
};

function originalPrecedentRows(deal, document) {
  const legacy = legacyPrecedentRows(deal);
  const match = selectedReading(deal);
  if (!match) return legacy;
  const { terms, url, source, canonicalSha } = readings[deal.id]();
  const local = document?.sec_url === url && document.canonical_sha256 === canonicalSha;
  return terms.map(({ group, label, value, location, quote, start }) => ({
    id:'precedent-' + deal.id + '-' + label.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    category:'Original Precedent Machine analysis', sourceId:'precedent', sourceName:source, legalGroup:group,
    dossierOnly:true, label, value, location, origin:match.scope, definition:'', status:'Original analysis',
    evidence:[{kind:'precedent', label:'Original agreement · ' + match.agreementDate,
      location, quote, value:'', note:source, ...(local ? {clauseOffset:start} : {}), url:url + '#:~:text=' + encodeURIComponent(quote)}],
  })).concat(legacy);
}

function originalRangeEnd(document, bytes, start) {
  if (!selectedReading(document)) return null;
  const source = readings[document.id]();
  if (source.canonicalSha !== document.canonical_sha256 || source.url !== document.sec_url) return null;
  const row = source.terms.find(item => item.start === start);
  if (!row) return null;
  const quote = Buffer.from(row.quote);
  return bytes.subarray(start, start + quote.length).equals(quote) ? start + quote.length : null;
}

module.exports = { originalPrecedent, originalPrecedentRows, originalRangeEnd };
