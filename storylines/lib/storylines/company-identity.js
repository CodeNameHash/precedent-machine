'use strict';

const { presentationPartyName, dealParties } = require('./presentation-party-name');

const NAMED_ALIASES = [
  { id: 'johnson-and-johnson', name: 'Johnson & Johnson', aliases: ['Johnson & Johnson', 'Johnson and Johnson', 'J&J'] },
  { id: 'bristol-myers-squibb', name: 'Bristol Myers Squibb', aliases: ['Bristol Myers Squibb', 'Bristol-Myers Squibb', 'BMS'] }
];
const normal = value => String(value || '').toLowerCase().replace(/[.,]/g, '').replace(/\s+/g, ' ').trim();
const slug = value => normal(value).replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function companyIdentity(value, { dealName = '', transactionId = '' } = {}) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const resolved = presentationPartyName(value, dealName).trim();
  const named = NAMED_ALIASES.find(row => row.aliases.some(alias => normal(alias) === normal(resolved)));
  if (named) return { ...named, anonymous: false };
  const generic = resolved.replace(/^the\s+/i, '');
  const anonymous = /^(?:(?:party|bidder|company|buyer|potential buyer|interested party)\s*(?:[A-Z]|\d+)|(?:an? |the )?(?:(?:first|second|third|other|another|unnamed|unidentified|potential|prospective|strategic|financial)\s+)+(?:party|bidder|buyer|company|acquirer)|investor group|parent|company|target)$/i.test(generic);
  const id = slug(resolved);
  if (!id || anonymous && !transactionId) return null;
  return { id: anonymous ? `deal-${slug(transactionId)}-${id}` : id,
    name: resolved, aliases: [resolved], anonymous };
}

// `base` lets the owner-only research release link to its own company pages
// (/research/companies) instead of the Sale Process ones.
function companyHref(company, base = '/storylines/companies') {
  return company && !company.anonymous ? `${base}/${encodeURIComponent(company.id)}` : null;
}

function dealCompanyLinks(deal, { companiesBase } = {}) {
  if (deal.state === 'terms_only' && (typeof deal.target !== 'string' || typeof deal.buyer !== 'string')) {
    return [{ name: deal.label, href: null }];
  }
  const { target, buyer } = typeof deal.target === 'string' && typeof deal.buyer === 'string'
    ? deal : dealParties(deal.label);
  const context = { dealName: deal.label, transactionId: deal.selection?.transaction_id || deal.key };
  return [target, buyer].filter(Boolean).map(name => ({ name, href: companyHref(companyIdentity(name, context), companiesBase) }));
}

module.exports = { NAMED_ALIASES, companyIdentity, companyHref, dealCompanyLinks };
