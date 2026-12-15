'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const clone=value=>structuredClone(value);
const fail=code=>{throw Error('COMBINED_SUMMARY_REVIEW_REBIND_'+code);};
const omit=(value,keys)=>Object.fromEntries(Object.entries(value).filter(([key])=>!keys.includes(key)));
const specs=[
  ['process_participant_reviews','combined-process-participants',input=>require('./combined-process-participants').validateProcessParticipants(input)],
  ['board_topic_reviews','combined-board-topic-review',input=>require('./combined-board-topic-review').validateReviewedBoardTopics(input)],
  ['adviser_work_reviews','combined-adviser-work-review',input=>require('./combined-adviser-work').validateReviewedAdviserWork(input)],
  ['document_history_reviews','combined-document-history-review',input=>require('./combined-reading-classifications').validateReviewedDocumentHistory(input)],
  ['calculation_association_reviews','combined-calculation-association-review',input=>require('./combined-calculation-associations').validateReviewedCalculationAssociations(input)],
  ['proposal_source_context_reviews','combined-proposal-source-context-review',input=>require('./combined-proposal-source-context').validateProposalSourceContext(input)]
];
function sealAccount(account){return contentId('combined-event-account',omit(account,['event_account_id']));}
function mapReviewSelections(layout,changes){
  const next=clone(layout),ids=new Map(changes.map(row=>[row.prior_review_id,row.review_id]));
  for(const row of next.views?.board_topics||[])if(ids.has(row.review_id))row.review_id=ids.get(row.review_id);
  for(const row of next.views?.advisers||[])for(const link of row.work_links||[])if(ids.has(link.review_id))link.review_id=ids.get(link.review_id);
  for(const row of next.views?.documents||[])for(const link of row.history_links||[])if(ids.has(link.review_id))link.review_id=ids.get(link.review_id);
  if(next.calculation_association_review_ids)next.calculation_association_review_ids=next.calculation_association_review_ids.map(id=>ids.get(id)||id);
  if(next.proposal_source_context_review_ids)next.proposal_source_context_review_ids=next.proposal_source_context_review_ids.map(id=>ids.get(id)||id);
  delete next.layout_id;next.layout_id=contentId('combined-lawyer-reading-layout',next);return next;
}
function rebindUnchangedSummaryReviews({parent_basis:parent,basis}){
  require('./combined-lawyer-reading-draft').createCombinedLawyerReadingDraft(parent);
  for(const key of ['source_account','fact_account','source_index','semantic_review'])if(!equal(parent[key],basis[key]))fail('SOURCE_OR_FACT_CHANGED');
  const before=parent.event_account,after=basis.event_account;
  if(sealAccount(before)!==before.event_account_id||sealAccount(after)!==after.event_account_id
    ||!equal(omit(before,['event_account_id','events']),omit(after,['event_account_id','events']))
    ||before.events.length!==after.events.length)fail('ACCOUNT_CHANGED');
  const added=[];
  before.events.forEach((event,index)=>{
    const next=after.events[index];
    if(!next||!equal(omit(event,['claims','presentation']),omit(next,['claims','presentation']))
      ||!equal(omit(event.presentation,['displayable_claim_ids']),omit(next.presentation,['displayable_claim_ids']))
      ||!equal(next.claims.slice(0,event.claims.length),event.claims))fail('ORIGINAL_EVENT_CHANGED');
    const oldIds=new Set(event.claims.map(row=>row.claim_id)),newClaims=next.claims.slice(event.claims.length);
    if(new Set(next.claims.map(row=>row.claim_id)).size!==next.claims.length
      ||new Set(next.presentation.displayable_claim_ids).size!==next.presentation.displayable_claim_ids.length
      ||!equal(next.presentation.displayable_claim_ids.filter(id=>oldIds.has(id)),event.presentation.displayable_claim_ids)
      ||next.presentation.displayable_claim_ids.some(id=>!oldIds.has(id)&&!newClaims.some(row=>row.claim_id===id&&row.presentation.state!=='HELD')))
      fail('CLAIM_VISIBILITY_CHANGED');
    added.push(...newClaims.map(row=>row.claim_id));
  });
  if(!equal(parent.layout.views,basis.layout.views)
    ||!equal(parent.layout.calculation_association_review_ids,basis.layout.calculation_association_review_ids)
    ||!equal(parent.layout.proposal_source_context_review_ids,basis.layout.proposal_source_context_review_ids))fail('VIEW_SELECTION_CHANGED');
  const next={...basis,layout:clone(basis.layout)},changes=[];
  for(const [field,kind,validate]of specs){
    if(!equal(parent[field],basis[field]))fail('REVIEW_CHANGED');
    if(!parent[field])continue;
    next[field]=parent[field].map(prior=>{
      validate({basis:parent,review:prior});
      const body=clone(omit(prior,['review_id']));
      if(field==='board_topic_reviews')body.binding.event_account_id=after.event_account_id;
      else body.event_account_id=after.event_account_id;
      const review={...body,review_id:contentId(kind,body)};
      changes.push({field,prior_review_id:prior.review_id,review_id:review.review_id,prior_review:clone(prior)});
      return review;
    });
  }
  next.layout=mapReviewSelections(next.layout,changes);
  for(const [field,,validate]of specs)for(const review of next[field]||[])
    validate({basis:next,review});
  require('./combined-lawyer-reading-draft').createCombinedLawyerReadingDraft(next);
  const body={schema:'combined-summary-review-rebind/1',parent_event_account_id:before.event_account_id,
    event_account_id:after.event_account_id,parent_layout_id:parent.layout.layout_id,layout_id:next.layout.layout_id,
    added_claim_ids:added,changes,method:'UNCHANGED_FACTS_OWNERSHIP_AND_ORIGINAL_CLAIMS',
    source_semantics:'EXISTING_REVIEW_REUSED_NOT_NEW_ACCEPTANCE',human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  return {basis:next,receipt:{...body,receipt_id:contentId('combined-summary-review-rebind',body)}};
}
module.exports={rebindUnchangedSummaryReviews,mapReviewSelections};
