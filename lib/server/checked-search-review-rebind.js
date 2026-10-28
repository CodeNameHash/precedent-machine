'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {prepareCombinedMeaningAnswer}=require('./combined-search-answer');
const {prepareCheckedQuestion}=require('./checked-search-questions');
const fail=()=>{throw Error('CHECKED_SEARCH_REVIEW_REBIND_DEPENDENCIES_CHANGED');};
const clone=value=>structuredClone(value);
const omit=(value,keys)=>Object.fromEntries(Object.entries(value).filter(([key])=>!keys.includes(key)));
function bind(value,index,kind){const body={...clone(omit(value,['review_id'])),current_index_id:index.index_id};return {...body,review_id:contentId(kind,body)};}
function prepareCheckedSearchReviewReuse({parent_index,current_index,parent_preview,preview,answer_input,catalogue,supplement}){
  for(const index of [parent_index,current_index])if(index.index_id!==contentId('combined-search-index',omit(index,['index_id'])))fail();
  if(!equal(omit(parent_index,['index_id','event_account_id','events']),omit(current_index,['index_id','event_account_id','events']))
    ||parent_index.events.length!==current_index.events.length)fail();
  parent_index.events.forEach((event,i)=>{
    const next=current_index.events[i];
    if(!equal(omit(event,['claims','presentation']),omit(next,['claims','presentation']))
      ||!equal(next.claims.slice(0,event.claims.length),event.claims)
      ||!equal(omit(event.presentation,['displayable_claim_ids']),omit(next.presentation,['displayable_claim_ids'])))fail();
    const addedIds=new Set(next.claims.slice(event.claims.length).map(row=>row.claim_id));
    if(!equal(next.presentation.displayable_claim_ids.filter(id=>!addedIds.has(id)),event.presentation.displayable_claim_ids))fail();
  });
  if(catalogue.current_index_id!==parent_index.index_id||supplement.current_index_id!==parent_index.index_id)fail();
  const questions=bind(catalogue,current_index,'checked-search-questions');
  const supplements=bind(supplement,current_index,'checked-search-supplements');
  const prepare=(index,view,review)=>prepareCombinedMeaningAnswer({...answer_input,current_index:index,preview:view,
    allow_cited_context_additions:true,include_full_source_passages:true,checked_supplements:review,
    reuse:{original_index_id:answer_input.original_index.index_id,current_index_id:index.index_id,preview_revision:view.revision}});
  const previous=prepare(parent_index,parent_preview,supplement),current=prepare(current_index,preview,supplements);
  const link=event_id=>({event_id});
  const questionChecks=[];
  for(const question of catalogue.questions){
    const oldAnswer=prepareCheckedQuestion({catalogue,index:parent_index,id:question.id,
      selection:{reading_revision:parent_preview.revision},link,checkedAnswer:previous});
    const newAnswer=prepareCheckedQuestion({catalogue:questions,index:current_index,id:question.id,
      selection:{reading_revision:preview.revision},link,checkedAnswer:current});
    const normalise=answer=>({...omit(answer,['answer_id','lineage','delivery']),claim:omit(answer.claim,['claim_id'])});
    if(!equal(normalise(oldAnswer),normalise(newAnswer)))fail();
    questionChecks.push({question_id:question.id,outcome:newAnswer.outcome,unchanged_text_and_evidence:true});
  }
  const normaliseSupplements=answer=>answer.supplemental_findings.map(row=>({...row,claim:{...omit(row.claim,['claim_id']),
    owning_events:row.claim.owning_events.map(item=>({event_id:item.event_id})),
    ...(row.claim.context_events?{context_events:row.claim.context_events.map(item=>({event_id:item.event_id}))}:{})}}));
  if(!equal(normaliseSupplements(previous),normaliseSupplements(current)))fail();
  const body={schema:'checked-search-review-reuse/1',method:'UNCHANGED_SELECTED_FACTS_AND_COMPLETE_SOURCE_RECHECKED',
    parent_index_id:parent_index.index_id,current_index_id:current_index.index_id,parent_reading_revision:parent_preview.revision,
    reading_revision:preview.revision,prior_catalogue_id:catalogue.review_id,catalogue_id:questions.review_id,
    prior_supplement_id:supplement.review_id,supplement_id:supplements.review_id,question_checks:questionChecks,
    source_count:current_index.background_passages.length,selected_record_count:current_index.records.length,
    original_answer_output_id:current.lineage.output_id||supplement.original_output_id,
    human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  return {catalogue:questions,supplement:supplements,receipt:{...body,receipt_id:contentId('checked-search-review-reuse',body)}};
}
module.exports={prepareCheckedSearchReviewReuse};
