'use strict';

const filings = require('./adviser-fee-filings.json');

function adviserFeeFacts(deal) {
  const filing = filings.find(entry => entry.dealId === deal.id && entry.target === deal.target &&
    entry.buyer === deal.buyer && entry.announced === deal.announced);
  if (!filing) return [];
  return filing.records.map(({ id, side, firm, value, quote, location }) => ({
    id, label: side + ' adviser fee · ' + firm, value, category: 'Advisers',
    adviserFee: { side, firm }, dossierOnly: true, status: 'supplemented',
    sourceId: 'independent', sourceName: filing.filing, location,
    origin: 'SEC filing', definition: 'Compensation disclosed for this financial adviser engagement.',
    evidence: [{ kind: 'independent', label: filing.filing, value, url: filing.url, location, quote, note: '' }],
  }));
}

module.exports = { adviserFeeFacts };
