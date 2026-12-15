'use strict';
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {cardWords}=require('../storylines/lawyer-reading-draft');
const sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function createMeasuredConcisionPlan({request,prior_results=[],partitions,excluded_keep_event_ids=[]}={}){
 const api=require('./combined-reading-account-summary'),ids=request.events.map(e=>e.event_id),excluded=new Set(excluded_keep_event_ids);
 if(request.instruction_version!=='ACCOUNT_CLARITY_V1'||!Array.isArray(partitions)||!partitions.length
  ||!Array.isArray(excluded_keep_event_ids)||excluded.size!==excluded_keep_event_ids.length
  ||excluded_keep_event_ids.some(id=>!ids.includes(id))||!equal([...partitions.flat(),...excluded_keep_event_ids].sort(),[...ids].sort())
  ||new Set(partitions.flat()).size!==partitions.flat().length||!Array.isArray(prior_results))throw Error('CONCISION_PLAN_INPUT_INVALID');
 const editable=request.events.filter(e=>!excluded.has(e.event_id)),original=editable.reduce((n,e)=>n+cardWords(e.card),0),seen=new Set();let staged=original;
 for(const result of prior_results){
  if(result.scope.event_ids.some(id=>seen.has(id)||excluded.has(id)))throw Error('CONCISION_PRIOR_SCOPE_OVERLAP');
  const checked=api.validateCombinedReadingAccountSummaryScopeOutput(result.output,request,result.scope);
  if(checked.unresolved_material.length)throw Error('CONCISION_PRIOR_UNRESOLVED');
  result.scope.event_ids.forEach(id=>seen.add(id));staged+=checked.rendered_card_words-original;
 }
 let assigned=0;
 const scopes=partitions.map((event_ids,index)=>{
  const scope=api.createCombinedReadingAccountSummaryScope(request,event_ids);
  const current_words=request.events.filter(e=>event_ids.includes(e.event_id)).reduce((n,e)=>n+cardWords(e.card),0);
  const recommended_words=index===partitions.length-1?2400-assigned:Math.floor(2400*current_words/original);assigned+=recommended_words;
  return {event_ids:[...scope.event_ids],current_words,recommended_words};
 });
 const body={schema:'combined-summary-concision-plan/1',original_request_id:request.request_id,current_card_words:original,
  staged_proposal_card_words:staged,target_card_words:2400,required_reduction:Math.max(0,staged-2400),
  allocation_basis:'CURRENT_RENDERED_SUBSTANCE_WEIGHT_NOT_EQUAL_PER_CARD',allocation_status:'FLEXIBLE_RECOMMENDATIONS_GLOBAL_LIMIT_ONLY',
  excluded_keep_event_ids:[...excluded_keep_event_ids],prior_proposals:structuredClone(prior_results),
  prior_proposals_trust:'UNAPPLIED_SUGGESTIONS_NOT_ACCEPTED_FACTS',scopes};
 return {...body,plan_id:contentId('combined-summary-concision-plan',body)};
}
function validateMeasuredConcisionPlan(request,plan){
 const expected=createMeasuredConcisionPlan({request,prior_results:plan?.prior_proposals,partitions:plan?.scopes?.map(s=>s.event_ids),
  excluded_keep_event_ids:plan?.excluded_keep_event_ids});
 if(!equal(expected,plan))throw Error('CONCISION_PLAN_CHANGED');return expected;
}
function createSealedHiddenConcisionKeep({request,reading,event_ids}={}){
 const api=require('./combined-reading-account-summary');
 if(request?.instruction_version!=='ACCOUNT_CONCISION_V1'||!Array.isArray(event_ids)||!event_ids.length
  ||!equal(event_ids,request.concision_plan?.excluded_keep_event_ids))throw Error('CONCISION_HIDDEN_KEEP_INVALID');
 const byId=new Map(reading?.draft?.events?.map(event=>[event.id,event])||[]),scope=api.createCombinedReadingAccountSummaryScope(request,event_ids);
 const cards=event_ids.map(event_id=>{const event=byId.get(event_id),saved=request.events.find(row=>row.event_id===event_id);
  if(!event||event.timeline_visibility!=='DETAIL_ONLY'||!saved||!equal(event.card,saved.card))throw Error('CONCISION_HIDDEN_KEEP_INVALID');
  return {event_id,timeline_visibility:'DETAIL_ONLY',card:structuredClone(event.card),card_sha256:sha(event.card)};});
 const output={schema:api.SCOPED_OUTPUT_SCHEMA,request_id:request.request_id,scope_id:scope.scope_id,
  events:event_ids.map(event_id=>({event_id,outcome:'KEEP'}))};
 api.validateCombinedReadingAccountSummaryScopeOutput(output,request,scope);
 const body={schema:'combined-summary-concision-hidden-keep/1',request_id:request.request_id,reading_revision:reading.revision,
  event_ids:[...event_ids],scope,output,cards,fact_acceptance:false,human_review:'NOT_REVIEWED'};
 return {...body,keep_id:contentId('combined-summary-concision-hidden-keep',body)};
}
function validateSealedHiddenConcisionKeep({request,reading,sealed_keep}={}){
 const expected=createSealedHiddenConcisionKeep({request,reading,event_ids:sealed_keep?.event_ids});
 if(!equal(expected,sealed_keep))throw Error('CONCISION_HIDDEN_KEEP_CHANGED');return expected;
}
function combineVisibleConcisionWithSealedKeep({request,reading,visible_output,sealed_keep}={}){
 const api=require('./combined-reading-account-summary'),checked=validateSealedHiddenConcisionKeep({request,reading,sealed_keep}),
  visibleIds=request.concision_plan.scopes[0].event_ids,visibleScope=api.createCombinedReadingAccountSummaryScope(request,visibleIds);
 api.validateCombinedReadingAccountSummaryScopeOutput(visible_output,request,visibleScope);
 return api.combineCombinedReadingAccountSummaryScopes({request,results:[{scope:visibleScope,output:visible_output},{scope:checked.scope,output:checked.output}]});
}
module.exports={createMeasuredConcisionPlan,validateMeasuredConcisionPlan,createSealedHiddenConcisionKeep,
  validateSealedHiddenConcisionKeep,combineVisibleConcisionWithSealedKeep};
