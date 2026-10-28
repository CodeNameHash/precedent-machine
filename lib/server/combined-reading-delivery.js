'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
const {deriveCombinedReadingViews}=require('./combined-reading-views');
const {createCombinedSearchIndex}=require('./combined-search');
const fail=code=>{throw Error('COMBINED_READING_DELIVERY_'+code);};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&equal(Object.keys(value).sort(),[...keys].sort());
const normal=value=>value.toLowerCase().replace(/\s+/gu,' ').trim().replace(/[.,:;!?]/gu,' ');
const phrase=(text,value)=>typeof value==='string'&&value.trim().length>0
  &&(` ${normal(text)} `).includes(` ${normal(value)} `);

function validateHints(hints,reading,basis){
  if(!exact(hints,['draft_revision','events'])||hints.draft_revision!==reading.revision||!Array.isArray(hints.events))fail('HINT_REVISION_CHANGED');
  const seen=new Set();
  for(const hint of hints.events){
    if(!exact(hint,['event_id','party_record_id','title_text','suppress_repeated_party_row','suppress_repeated_status_claim_ids'])
      ||seen.has(hint.event_id)||typeof hint.suppress_repeated_party_row!=='boolean'
      ||!Array.isArray(hint.suppress_repeated_status_claim_ids)
      ||new Set(hint.suppress_repeated_status_claim_ids).size!==hint.suppress_repeated_status_claim_ids.length)fail('HINT_CONTENT_CHANGED');
    seen.add(hint.event_id);
    const selected=basis.layout.events.find(row=>row.event_id===hint.event_id),event=basis.event_account.events.find(row=>row.event_id===hint.event_id);
    const displayed=reading.draft.events.find(row=>row.id===hint.event_id);
    if(!selected||selected.kind!=='PROPOSAL'||!event||!displayed||displayed.card.kind!=='proposal'
      ||event.presentation.membership.state==='HELD'||hint.party_record_id!==event.anchor.record_ref.record_id
      ||hint.title_text!==displayed.card.title)fail('HINT_CONTENT_CHANGED');
    const identity=basis.fact_account.records.find(row=>equal(row.record_ref,event.anchor.record_ref));
    const party=identity?.record_ref.concept_id==='bid.proposal'?identity.record.value.bidder
      :identity?.record_ref.concept_id==='negotiation.event'?identity.record.value.position_owner:null;
    if(hint.suppress_repeated_party_row&&!phrase(hint.title_text,party))fail('HINT_SUPPRESSION_UNSUPPORTED');
    if(hint.suppress_repeated_status_claim_ids.length&&!selected.claims.some(row=>row.card_role==='PROPOSAL_TERM'&&row.term_label!=='STATUS'))fail('HINT_SUPPRESSION_UNSUPPORTED');
    for(const claimId of hint.suppress_repeated_status_claim_ids){
      const placement=selected.claims.find(row=>row.claim_id===claimId),claim=event.claims.find(row=>row.claim_id===claimId);
      if(!placement||placement.card_role!=='PROPOSAL_TERM'||placement.term_label!=='STATUS'||!claim
        ||!event.presentation.displayable_claim_ids.includes(claimId)||!phrase(hint.title_text,claim.text))fail('HINT_SUPPRESSION_UNSUPPORTED');
    }
  }
}

function connectCombinedReadingDelivery({reading,basis,background_source}={}){
  if(!reading||!basis||!background_source||!basis.semantic_review)fail('EXPLICIT_BASIS_REQUIRED');
  const rebuilt=createCombinedLawyerReadingDraft(basis);
  for(const key of Object.keys(rebuilt))if(!equal(reading[key],rebuilt[key]))fail('READING_BASIS_CHANGED');
  for(const key of ['event_account','source_index','layout'])if(Object.hasOwn(reading,key)&&!equal(reading[key],basis[key]))fail('EMBEDDED_BASIS_CHANGED');
  if(reading.presentation_hints)validateHints(reading.presentation_hints,reading,basis);
  const views=deriveCombinedReadingViews({basis});
  const nextBasis={...basis,layout:views.layout};
  const search_index=createCombinedSearchIndex({...nextBasis,background_source});
  if(search_index.fact_account_id!==views.reading.fact_account_id
    ||search_index.event_account_id!==views.reading.event_account_id
    ||search_index.source_account_id!==views.reading.source_account_id)fail('SEARCH_BASIS_CHANGED');
  const nextReading={...reading,...views.reading,event_account:nextBasis.event_account,source_index:nextBasis.source_index,layout:views.layout,
    ...(reading.presentation_hints?{presentation_hints:{...reading.presentation_hints,draft_revision:views.reading.revision}}:{})};
  const {layout,reading:derivedReading,...view_derivation}=views;
  return {reading:nextReading,basis:nextBasis,search_index,view_derivation,
    provider_calls:0,fact_acceptance:false,source_semantics:'NOT_NEWLY_CHECKED'};
}
module.exports={connectCombinedReadingDelivery,validateCombinedReadingPresentationHints:validateHints};
