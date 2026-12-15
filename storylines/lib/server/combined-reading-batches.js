'use strict';

const {contentId}=require('../storylines/phase0-analysis');
const {buildCombinedReadingGenerationRequest,LIMITS,ACCOUNT_BUDGET_POLICY}=require('./combined-reading-generation');
const bytes=value=>Buffer.byteLength(JSON.stringify(value));

function prepareCombinedReadingBatches(input,{max_events=12,max_request_bytes=300000,whole_account_budget=null,owned_proposal_card_policy=null}={}) {
  if(input.event_account?.pending_record_ids?.length)throw Error('COMBINED_READING_BATCH_GROUPING_INCOMPLETE');
  if(whole_account_budget!==null&&whole_account_budget!==ACCOUNT_BUDGET_POLICY)throw Error('COMBINED_READING_GENERATION_BUDGET_POLICY_INVALID');
  if(!Number.isSafeInteger(max_events)||max_events<1||max_events>LIMITS.events
    ||!Number.isSafeInteger(max_request_bytes)||max_request_bytes<1||max_request_bytes>LIMITS.request_bytes) {
    throw Error('COMBINED_READING_BATCH_LIMIT_INVALID');
  }
  const {account_id,...factBody}=input.fact_account||{};
  const {event_account_id,...eventBody}=input.event_account||{};
  if(account_id!==contentId('combined-fact-account',factBody)
    ||event_account_id!==contentId('combined-event-account',eventBody)
    ||eventBody.fact_account_id!==account_id
    ||contentId('ordinary-chronological-account',input.source_account)!==factBody.source_account_id) {
    throw Error('COMBINED_READING_BATCH_ACCOUNT_INVALID');
  }
  const events=input.event_account?.events;
  if(!Array.isArray(events)||!events.length||new Set(events.map(event=>event.event_id)).size!==events.length) {
    throw Error('COMBINED_READING_BATCH_EVENTS_INVALID');
  }
  const positions=new Map(input.fact_account.evidence_catalog.map(span=>[span.evidence_span_id,span.start_byte]));
  const joinedUnits=input.fact_account.source_binding.source_collection?new Map(require('./combined-source-collection')
    .selectedSourceIds(input.fact_account.source_binding).map((id,index)=>[id,index])):null;
  const sourcePositions=joinedUnits?new Map(input.fact_account.evidence_catalog.map(span=>[span.evidence_span_id,joinedUnits.get(span.source_unit_id)])):null;
  const ordered=events.map((event,index)=>{
    const offsets=event.anchor.evidence_span_ids.map(id=>positions.get(id));
    if(!offsets.length||offsets.some(value=>!Number.isSafeInteger(value)))throw Error('COMBINED_READING_BATCH_ANCHOR_INVALID');
    return {event,index,start:Math.min(...offsets),source_index:sourcePositions?Math.min(...event.anchor.evidence_span_ids.map(id=>sourcePositions.get(id))):0};
  }).sort((a,b)=>a.source_index-b.source_index||a.start-b.start||a.index-b.index).map(row=>row.event);
  const requests=[],blocked=[];
  const summaryBudget=event=>event.anchor.record_ref.concept_id==='meeting.occurrence'?LIMITS.board_summary_words:LIMITS.summary_words;
  let current=null;
  function attempt(ids) {
    try {
      const request=buildCombinedReadingGenerationRequest({...input,event_ids:ids,...(whole_account_budget===null?{}:{whole_account_budget}),owned_proposal_card_policy});
      return bytes(request)>max_request_bytes?{reason:'REQUEST_BYTE_LIMIT'}:{request};
    } catch(error) {
      if(error.message==='COMBINED_READING_GENERATION_REQUEST_TOO_LARGE')return {reason:'REQUEST_BYTE_LIMIT'};
      if(error.message==='COMBINED_READING_GENERATION_HELD_RECORD')return {reason:'HELD_RECORD'};
      throw error;
    }
  }
  for(const event of ordered) {
    if(event.presentation?.membership?.state==='HELD') {
      blocked.push({event_id:event.event_id,reason:'HELD_MEMBERSHIP'});continue;
    }
    if(current&&(current.event_ids.length===max_events
      ||current.events.reduce((sum,row)=>sum+summaryBudget(row),0)+summaryBudget(event)>LIMITS.batch_summary_words)) {
      requests.push(current);current=null;
    }
    const combined=attempt([...(current?.event_ids||[]),event.event_id]);
    if(combined.request){current=combined.request;continue;}
    if(current){requests.push(current);current=null;}
    const single=attempt([event.event_id]);
    if(single.request)current=single.request;
    else blocked.push({event_id:event.event_id,reason:single.reason});
  }
  if(current)requests.push(current);
  const assigned=requests.flatMap(request=>request.event_ids),accounted=[...assigned,...blocked.map(row=>row.event_id)];
  if(accounted.length!==events.length||new Set(accounted).size!==events.length)throw Error('COMBINED_READING_BATCH_COVERAGE_INVALID');
  const body={schema:'storylines-combined-reading-batches/1.0.0',fact_account_id:input.fact_account.account_id,
    event_account_id:input.event_account.event_account_id,source_account_id:input.fact_account.source_account_id,
    method:'SOURCE_ORDER_WHOLE_EVENTS',limits:{max_events,max_request_bytes,max_summary_words:LIMITS.batch_summary_words,
      ...(owned_proposal_card_policy?{owned_proposal_card_policy}:{})},
    event_order:ordered.map(event=>event.event_id),requests,blocked,
    ...(whole_account_budget===null?{}:{reading_budget:{policy:whole_account_budget,
      account:requests[0]?.reading_budget.account||null,
      batches:requests.map((request,index)=>({batch_index:index,request_id:request.request_id,event_ids:request.event_ids,...request.reading_budget.batch}))}}),
    coverage:{event_count:events.length,prepared_event_count:assigned.length,blocked_event_count:blocked.length,
      request_count:requests.length,total_request_bytes:requests.reduce((sum,request)=>sum+bytes(request),0),
      maximum_request_bytes:Math.max(0,...requests.map(bytes))},
    provider_calls:0,fact_acceptance:false,human_review_state:'NOT_REVIEWED'};
  return {...body,batch_plan_id:contentId('combined-reading-batches',body)};
}

module.exports={prepareCombinedReadingBatches};
