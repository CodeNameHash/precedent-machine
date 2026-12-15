'use strict';

const { termText } = require('./negotiation-display');

function considerationSources(event, readingRevision) {
  const detail = event.preparedDetail;
  if (detail && (detail.schema !== 'combined-event-detail/1' || detail.event?.event_id !== event.id
    || !detail.binding?.reading_revision || readingRevision && detail.binding.reading_revision !== readingRevision)) return [];
  const origin = detail?.proposal?.origin;
  const references = origin?.status === 'STATED' && origin.is_bidder_proposal === true
    ? (origin.references || []).filter(ref => ref.owner_event_id === event.id && ref.record_ref?.concept_id === 'bid.proposal'
      && ref.source_indices?.length && ref.evidence_span_ids?.length) : [];
  if (detail && !references.length || !detail && readingRevision) return [];
  const records = new Set(references.map(ref => ref.record_ref.record_id));
  const sourceIndices = new Set(references.flatMap(ref => ref.source_indices || []));
  const field = detail?.proposal?.current?.consideration;
  if (field?.status === 'STATED' && typeof field.value === 'string') {
    const owned = (field.references || []).filter(ref => ref.owner_event_id === event.id
      && records.has(ref.record_ref?.record_id) && ref.record_ref?.concept_id === 'bid.proposal'
      && ref.source_indices?.length && ref.source_indices.every(index => sourceIndices.has(index)) && ref.evidence_span_ids?.length);
    if (owned.length) return [{ text: field.value, source_units: [...new Set(owned.flatMap(ref => ref.source_indices))] }];
  }
  return (event.card?.terms || []).filter(term => /^Consideration$/i.test(term.label || '')
    && term.record_ids?.length && term.source_units?.length
    && (!detail || term.record_ids.every(id => records.has(id)) && term.source_units.every(index => sourceIndices.has(index))))
    .map(term => ({ text: termText(term), source_units: [...term.source_units] }));
}

function acquisitionProposalScope(event, readingRevision) {
  const sources = considerationSources(event, readingRevision);
  const hasMoney = sources.some(source => /[$€£¥]\s*\d|\b(?:USD|EUR|GBP|CAD|CHF|JPY)\s*\d/i.test(source.text));
  for (const source of sources) {
    const minority=source.text.match(/\b(?:shares representing|equity interest of|stake of|ownership of)\s*(\d+(?:\.\d+)?)%/i);
    const wholeAcquisition=/\b(?:all (?:of )?(?:the )?(?:outstanding |issued and outstanding )?shares|entire company|whole company|100%)\b/i.test(source.text);
    if(!wholeAcquisition&&(/\b(?:co-develop|co-commerciali[sz]e|collaboration proposal|global partnership)\b/i.test(source.text)
      ||minority&&Number(minority[1])<50&&/\broyalt(?:y|ies)\b/i.test(source.text))) {
      return {kind:'COLLABORATION',...source};
    }
    const asset = source.text.match(/\b(?:acquir(?:e|ed|ing)|acquisition|purchas(?:e|ed|ing)|sale|sell|buy|transfer)\b([^.!?]{0,200}?)\b(?:assets?|product rights|licensing rights)\b/i);
    const pricedAssets = source.text.match(/\bfor\s+(?:certain|selected|specified)\b[^.!?]{0,80}\bassets\b/i);
    const assetPrice = pricedAssets && /^(?:(?:approximately|about|up to)\s+)?(?:[$€£¥]|USD|EUR|GBP|CAD|CHF|JPY)\s*\d[\d,.]*(?:\s*(?:million|billion|m|bn))?(?:\s+in\s+cash)?\s*$/i.test(source.text.slice(0, pricedAssets.index));
    const wholeCompany = /\b(?:shares?|stock|entire company|whole company)\b/i.test(source.text);
    const assetSubject = asset && !/[$€£¥]\s*\d|\b(?:USD|EUR|GBP|CAD|CHF|JPY)\s*\d|\b(?:CVRs?|contingent|earn[- ]?out|milestone|proceeds|upon|plus|sale|sell)\b/i.test(source.text.slice(0, asset.index) + asset[1]);
    if (!wholeCompany && (assetSubject || assetPrice)) {
      return { kind: 'ASSET_PURCHASE', ...source };
    }
    if (/%/.test(source.text) && /\b(?:ownership|equityholders?|merger of equals)\b/i.test(source.text)
      && !hasMoney) {
      return { kind: 'OWNERSHIP_ONLY', ...source };
    }
  }
  return { kind: 'UNCLASSIFIED', text: null, source_units: [] };
}

function isAssetProposal(event, readingRevision) {
  return acquisitionProposalScope(event, readingRevision).kind === 'ASSET_PURCHASE';
}
function isNonCompanyProposal(event,readingRevision){
  return ['ASSET_PURCHASE','COLLABORATION'].includes(acquisitionProposalScope(event,readingRevision).kind);
}

module.exports = { considerationSources, acquisitionProposalScope, isAssetProposal, isNonCompanyProposal };
