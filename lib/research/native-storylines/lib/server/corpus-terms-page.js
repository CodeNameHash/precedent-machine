'use strict';

const { displayClaim, claimUnits } = require('../storylines/deal-terms-presentation');

function selectTermsPage(deal, query = {}) {
  const all = deal.documents.flatMap(document => document.claims.filter(displayClaim).map(claim => ({ document, claim })));
  const families = [...new Set(all.map(row => row.claim.family_key))].sort();
  let family = query.family || '', page = Number(query.page || 1);
  if (family && !families.includes(family)) return null;
  if (query.claim) {
    const target = all.find(row => row.claim.claim_occurrence_id === query.claim);
    if (!target) return null;
    family = target.claim.family_key;
    page = Math.floor(all.filter(row => row.claim.family_key === family).indexOf(target) / 24) + 1;
  }
  const filtered = family ? all.filter(row => row.claim.family_key === family) : all;
  const offset = (page - 1) * 24;
  if (page > 1 && offset >= filtered.length) return null;
  const selected = filtered.slice(offset, offset + 24);
  const documents = deal.documents.map(document => {
    const claims = selected.filter(row => row.document === document).map(row => row.claim);
    const ids = new Set(claims.flatMap(claim => claimUnits(document, claim).map(unit => unit.node_occurrence_id)));
    const units = document.source_units.filter(unit => ids.has(unit.node_occurrence_id));
    const groups = new Set(units.flatMap(unit => unit.context_group_ids || []));
    const contextGroups = (document.source_context_groups || []).filter(group => groups.has(group.source_closure_id));
    const contextIds = new Set([...units.flatMap(unit => unit.context_span_ids || []), ...contextGroups.flatMap(group => group.context_span_ids)]);
    const { producer_relationships, ...retained } = document;
    return { ...retained, claims, source_units: units,
      ...(document.source_context_groups ? { source_context_groups: contextGroups } : {}),
      ...(document.source_context_units ? { source_context_units: document.source_context_units.filter(unit => contextIds.has(unit.node_occurrence_id)) } : {}) };
  }).filter(document => document.claims.length);
  return { ...deal, documents, families, family, page, pageSize: 24, total: filtered.length, hasMore: offset + 24 < filtered.length };
}

module.exports = { selectTermsPage };
