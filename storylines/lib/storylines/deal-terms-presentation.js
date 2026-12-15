'use strict';

const { matchesWording } = require('./search-wording');
const HASH = /^[a-f0-9]{64}$/;
const DISPLAY_STATES = new Set(['NORMAL', 'APPROVED_LIMITED', 'NO_COMPARISON']);

// `base` lets the owner-only research release link to its own copy of the
// terms page (/research/storylines/terms) instead of the Sale Process one.
function termsHref(transactionId, claimId, base = '/storylines/terms') {
  if (typeof transactionId !== 'string' || !HASH.test(transactionId) || claimId && (typeof claimId !== 'string' || !HASH.test(claimId))) return null;
  return `${base}/${transactionId}${claimId ? `?claim=${claimId}#claim-${claimId}` : ''}`;
}

function sourceHref(document) {
  const { issuer_cik: cik, accession } = document.deal_identity || {};
  const name = document.provenance?.sec_document_name;
  if (!/^\d{10}$/.test(cik || '') || !/^\d{10}-\d{2}-\d{6}$/.test(accession || '')
    || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name || '')) return null;
  return `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, '')}/${name}`;
}

function displayClaim(claim) {
  return DISPLAY_STATES.has(claim?.state?.review_state)
    && (claim.state.review_state !== 'APPROVED_LIMITED' || !!claim.limitation?.text);
}

function fieldText(field) {
  if (field.fact_state === 'PRESENT') return field.rendered_value;
  return ({ ABSENT: 'Not stated in the examined provision', NOT_APPLICABLE: 'Not applicable',
    NOT_EXAMINED: 'Not examined', FAILED: 'Could not be resolved' })[field.fact_state] || 'State unavailable';
}

function claimTitle(claim) {
  return claim.classification_levels?.slice(1).map(level => level.value).join(' / ') || claim.family_key;
}

function claimUnits(document, claim) {
  const ids = new Set([...(claim.source?.node_occurrence_ids || []),
    ...(claim.source?.spans || []).map(span => span.node_occurrence_id),
    ...(claim.fields || []).flatMap(field => [field.examined_source_unit_id,
      ...(field.evidence_spans || []).map(span => span.source_unit_id)])]);
  return (document.source_units || []).filter(unit => ids.has(unit.node_occurrence_id))
    .sort((a, b) => a.document_order - b.document_order);
}

function sourceContext(document, unit) {
  if (!unit.context_group_ids?.length && !unit.context_span_ids?.length) return unit;
  const groupIds = new Set(unit.context_group_ids || []);
  const ids = new Set([...(unit.context_span_ids || []), ...(document.source_context_groups || [])
    .filter(group => groupIds.has(group.source_closure_id)).flatMap(group => group.context_span_ids)]);
  ids.delete(unit.node_occurrence_id);
  return { ...unit, context_spans: (document.source_context_units || []).filter(span => ids.has(span.node_occurrence_id)) };
}

function searchTerms(deals, query, { termsBase } = {}) {
  const q = typeof query === 'string' ? query.trim() : '';
  if (!q) return null;
  if (q.length > 300) throw Error('QUERY_INVALID');
  const results = [];
  for (const deal of deals) for (const document of deal.documents) {
    const groups = new Map();
    for (const claim of document.claims.filter(displayClaim)) {
      for (const unit of claimUnits(document, claim)) {
        if (!matchesWording(unit.text, q)) continue;
        let result = groups.get(unit.node_occurrence_id);
        if (!result) {
          result = { transactionId: deal.transactionId, label: deal.label, dealKey: document.deal_key,
            unit, claims: [], sourceHref: sourceHref(document), href: termsHref(deal.transactionId, claim.claim_occurrence_id, termsBase) };
          groups.set(unit.node_occurrence_id, result);
        }
        if (!result.claims.some(row => row.claim_occurrence_id === claim.claim_occurrence_id)) result.claims.push(claim);
      }
    }
    results.push(...groups.values());
  }
  return results.sort((a, b) => a.label.localeCompare(b.label) || a.dealKey.localeCompare(b.dealKey)
    || a.unit.document_order - b.unit.document_order);
}

module.exports = { termsHref, sourceHref, displayClaim, fieldText, claimTitle, claimUnits, searchTerms, sourceContext };
