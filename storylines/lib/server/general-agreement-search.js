'use strict';

const { searchTerms, sourceContext } = require('../storylines/deal-terms-presentation');

function searchAgreementCollection({ registry, catalogue, filters, termsBase }) {
  if (!filters.q) return null;
  const selected = filters.deal ? catalogue.deals.find(deal => deal.key === filters.deal) : null;
  if (filters.deal && !selected) throw Error('QUERY_INVALID');
  const transactionId = selected?.selection?.transaction_id || selected?.transactionId;
  const deals = selected ? registry.deals.filter(deal => deal.transactionId === transactionId) : registry.deals;
  const unique = new Map();
  for (const row of searchTerms(deals, filters.q, { termsBase }) || []) {
    const key = JSON.stringify([row.transactionId, row.sourceHref, row.unit.node_occurrence_id]);
    const prior = unique.get(key);
    if (!prior) unique.set(key, { ...row, claims: [...row.claims] });
    else for (const claim of row.claims) {
      if (!prior.claims.some(item => item.claim_occurrence_id === claim.claim_occurrence_id)) prior.claims.push(claim);
    }
  }
  const rows = [...unique.values()];
  const page = Number(filters.agreementPage || 1), pageSize = 40, offset = (page - 1) * pageSize;
  if (page > 1 && offset >= rows.length) throw Error('QUERY_INVALID');
  return { rows: rows.slice(offset, offset + pageSize).map(row => {
    const document = deals.find(deal => deal.transactionId === row.transactionId)?.documents.find(item => item.deal_key === row.dealKey);
    const context = document ? sourceContext(document, row.unit) : row.unit;
    const unit = context.context_group_ids?.length ? { ...row.unit, context_spans: context.context_spans.filter(span => /FULL_SECTION/.test(span.kind)).slice(0, 1) } : row.unit;
    return { ...row, unit, claims: row.claims.map(claim => ({
    claim_occurrence_id: claim.claim_occurrence_id, family_key: claim.family_key,
    classification_levels: claim.classification_levels || [], state: claim.state,
    limitation: claim.limitation || null })) }; }), total: rows.length, page, pageSize,
    hasMore: offset + pageSize < rows.length, searchedCount: deals.length, unavailableCount: registry.unavailableCount };
}

module.exports = { searchAgreementCollection };
