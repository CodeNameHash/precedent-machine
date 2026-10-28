'use strict';

const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
const {createCombinedEventDetailPreparation}=require('./combined-event-detail');
const clone=value=>structuredClone(value);
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&isDeepStrictEqual(Object.keys(value).sort(),[...keys].sort());
const fail=code=>{throw Error('COMBINED_READING_RELATIONSHIPS_'+code);};
const relations=new Set(['CHANGES','RESPONDS_TO','FOLLOWS','SAME_SUBJECT']);

function bindReviewedReadingRelationships({basis,review,reportedOccurrenceContext}={}) {
  const original=createCombinedLawyerReadingDraft(basis);
  if(!exact(review,['schema','parent_layout_id','links','reviewer_kind','human_review','fact_acceptance','review_id'])
    ||review.schema!=='combined-reading-relationship-review/1'
    ||review.parent_layout_id!==basis.layout.layout_id||review.reviewer_kind!=='AGENT_SOURCE_REVIEW'
    ||review.human_review!=='NOT_REVIEWED'||review.fact_acceptance!==false
    ||!Array.isArray(review.links)||!review.links.length)fail('REVIEW_INVALID');
  const {review_id,...body}=review;
  if(review_id!==contentId('combined-reading-relationship-review',body))fail('REVIEW_ID_CHANGED');
  const layout=clone(basis.layout),events=new Map(basis.event_account.events.map(event=>[event.event_id,event]));
  const selected=new Map(layout.events.map(event=>[event.event_id,event]));
  for(const link of review.links) {
    if(!exact(link,['from_event_id','to_event_id','relationship','claim_id','orders_events','state','rationale'])
      ||!relations.has(link.relationship)||typeof link.orders_events!=='boolean'||link.state!=='SUPPORTED'
      ||typeof link.rationale!=='string'||!link.rationale.trim()||link.rationale.length>4000
      ||link.from_event_id===link.to_event_id)fail('LINK_INVALID');
    const from=selected.get(link.from_event_id),to=selected.get(link.to_event_id);
    const event=events.get(link.from_event_id),target=events.get(link.to_event_id);
    if(!from||!to||!event||!target)fail('EVENT_NOT_SELECTED');
    if([event,target].some(row=>row.presentation.membership.state==='HELD'))fail('EVENT_HELD');
    const claim=event.claims.find(row=>row.claim_id===link.claim_id);
    if(!claim||!event.presentation.displayable_claim_ids.includes(link.claim_id)
      ||!from.claims.some(row=>row.claim_id===link.claim_id))fail('CLAIM_NOT_SELECTED');
    for(const endpoint of [event,target])if(!claim.references.some(reference=>endpoint.members
      .some(member=>isDeepStrictEqual(member.record_ref,reference.record_ref))))fail('BOTH_OWNERS_REQUIRED');
    if(from.relationships.some(row=>row.event_id===link.to_event_id&&row.relationship===link.relationship))fail('DUPLICATE_LINK');
    from.relationships.push({event_id:link.to_event_id,relationship:link.relationship,
      claim_id:link.claim_id,orders_events:link.orders_events});
  }
  delete layout.layout_id;
  layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
  const next={...basis,layout},reading=createCombinedLawyerReadingDraft(next);
  const occurrence=require('./registered-reported-occurrence-context');
  if(occurrence.needsReportedOccurrenceContext(next)&&reportedOccurrenceContext===undefined)fail('REPORTED_OCCURRENCE_CONTEXT_REQUIRED');
  const details=createCombinedEventDetailPreparation(next,reportedOccurrenceContext===undefined?{}:{reported_occurrence_source:
    occurrence.reportedOccurrenceSourceForBasis(reportedOccurrenceContext,next)});
  for(const link of review.links)if(link.relationship==='CHANGES'&&selected.get(link.from_event_id).kind==='PROPOSAL') {
    const detail=details.getEventDetail(link.from_event_id);
    if(!detail.proposal?.prior_offers.some(row=>row.event.event_id===link.to_event_id))fail('PRIOR_OFFER_INCOMPATIBLE');
  }
  return {reading,layout,review:clone(review),parent_revision:original.revision,
    changed_fact_records:0,changed_event_claims:0,applied_reference_corrections:0,
    source_semantics:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false};
}

module.exports={bindReviewedReadingRelationships};
