'use strict';

const EVENT='occurrence:dadbbec8a5650d0d463f1896f19c0dadc32708af8eb42dd9a80041e0bafa42e3';
const RECORD='candidate:ac9198945fd330f8693d0e3ec63c25d32f63dee5c6d37b384690bb5369f495e4';
const REVISION='revision:4f3c29c440caed3fcb86aa6cba815a02977813063be104ee6f110b59b5edabc0';
const EVIDENCE='evidence-span:6e807a04e4613695bc9ad099ca71f7aef65bcbf66eb370580508e9ef02335795';
const TITLE='Bidder A submits non-binding indication';
const DETAIL="On October 3, 2008, Cougar received Bidder A's preliminary indication of interest; the indication was non-binding.";
const source=values=>Array.isArray(values)&&values.length===1&&values[0]===12;
const reference=ref=>ref?.record_ref?.record_id===RECORD&&ref.record_ref.selected_revision_id===REVISION
  &&ref.record_ref.occurrence_id===EVENT&&ref.record_ref.concept_id==='bid.proposal'
  &&ref.evidence_span_ids?.length===1&&ref.evidence_span_ids[0]===EVIDENCE;

function permitsTitleOnlyProposal({event,title,placements,identity}){
  const value=identity?.record?.value;
  return event?.event_id===EVENT&&title===TITLE&&reference(event.anchor)
    &&event.members?.length===1&&reference(event.members[0])
    &&identity?.record_ref?.record_id===RECORD&&identity.record_ref.selected_revision_id===REVISION
    &&value?.consideration===null&&value.bidder==='Bidder A'&&value.target==='Cougar'
    &&value.proposal_date==='October 3, 2008'
    &&value.source_binding_characterisation==='preliminary non-binding indication of interest'
    &&Object.keys(value).sort().join(',')==='bidder,consideration,proposal_date,source_binding_characterisation,target'
    &&placements?.length===2&&placements.every(row=>row.card_role==='NONE'&&row.claim.references.length===1
      &&reference(row.claim.references[0])&&source(row.source_units))
    &&placements.some(row=>row.claim.text===TITLE)
    &&placements.some(row=>row.detail_section==='terms'&&row.detail_visibility!=='SUPPRESSED_BY_REVIEW'&&row.claim.text===DETAIL);
}
function isTitleOnlyProposalDraft(event){
  return event?.id===EVENT&&event.card?.kind==='proposal'&&event.card.title===TITLE&&event.card.party==='Bidder A'
    &&event.card.terms?.length===0&&source(event.card_sources?.title)&&source(event.card_sources?.party)
    &&event.detail?.terms?.length===1&&event.detail.terms[0].text===DETAIL&&source(event.detail.terms[0].source_units);
}
module.exports={permitsTitleOnlyProposal,isTitleOnlyProposalDraft};
