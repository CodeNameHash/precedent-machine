'use strict';

function isStructuralProposalIntroduction(member, members) {
  const proposal = member.concept_id === 'bid.proposal' && member.reading?.compact?.proposal;
  if (!proposal || !proposal.bidder || proposal.per_share || proposal.aggregate || proposal.stated_terms
    || proposal.components?.length > 0) return false;
  return members.some(other => other !== member && other.concept_id === 'bid.proposal'
    && other.reading?.compact?.proposal?.bidder === proposal.bidder
    && (other.reading.compact.proposal.per_share || other.reading.compact.proposal.aggregate
      || other.reading.compact.proposal.stated_terms
      || other.reading.compact.proposal.components?.length > 0));
}

module.exports = { isStructuralProposalIntroduction };
