'use strict';

// Group deals by company. Kept apart from completed-company-profiles so the
// research release can build its company index without the Sale Process
// catalogue and runtime; companiesBase sets where company links point.
const { companyHref } = require('../storylines/company-identity');

function buildCompanyProfiles(deals, { companiesBase } = {}) {
  const companies = new Map();
  function add(identity, deal, role) {
    if (!identity || identity.anonymous) return;
    if (!companies.has(identity.id)) companies.set(identity.id, { ...identity, href: companyHref(identity, companiesBase), deals: [] });
    const company = companies.get(identity.id);
    company.aliases = [...new Set([...company.aliases, ...identity.aliases])];
    let relation = company.deals.find(row => row.key === deal.key);
    if (!relation) { relation = { key: deal.key, roles: [], deal }; company.deals.push(relation); }
    if (!relation.roles.includes(role)) relation.roles.push(role);
  }
  for (const deal of deals) {
    add(deal.target, deal, 'target'); add(deal.buyer, deal, 'buyer');
    for (const bidder of deal.bidders) add(bidder.company, deal, 'bidder');
  }
  return [...companies.values()].map(company => {
    const rows = company.deals.flatMap(row => row.deal.bidders.filter(bidder => bidder.company.id === company.id));
    const ready = company.deals.filter(row => row.deal.state === 'ready');
    return { ...company, counts: { deals: company.deals.length, available: ready.length,
      unavailable: company.deals.length - ready.length,
      buyer: company.deals.filter(row => row.roles.includes('buyer')).length,
      target: company.deals.filter(row => row.roles.includes('target')).length,
      bidder: rows.length, bidEvents: rows.reduce((sum, row) => sum + row.bidCount, 0),
      increases: rows.reduce((sum, row) => sum + row.increaseCount, 0),
      upfrontIncreases: rows.reduce((sum, row) => sum + (row.upfront?.separate ? row.upfront.increaseCount : 0), 0),
      separateUpfrontHistories: rows.filter(row => row.upfront?.separate).length,
      unquantifiedIncreases: rows.reduce((sum, row) => sum + row.unquantifiedIncreaseCount, 0),
      rivalToppings: null } };
  }).sort((a, b) => b.counts.deals - a.counts.deals || a.name.localeCompare(b.name));
}

module.exports = { buildCompanyProfiles };
